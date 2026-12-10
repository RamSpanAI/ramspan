"""Runtime configuration. Execution modes are explicit and fail closed.

- ``demo``: deterministic dev chain, dev beacon, simulated worker, demo identities and seed scenarios.
- ``local``: same simulated chain but no demo sign-in or seed endpoints.
- ``testnet``: reads the Bittensor test network (``RAMSPAN_NETUID`` and ``RAMSPAN_SIGNER_KEY_FILE`` required); chain
  writes stay disabled.
- ``mainnet`` is refused by this build.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from .mail import EmailConfigError, check_address, check_sender

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_EMAIL_FROM = "RamSpan <team@ramspan.com>"


class ConfigError(RuntimeError):
    pass


@dataclass(frozen=True)
class Settings:
    env: str
    database_url: str
    public_origin: str
    api_origin: str
    artifact_dir: Path
    network: str
    demo_features: bool
    chain_writes_enabled: bool
    netuid: int
    # Origins allowed to send state-changing requests. The web app's proxy sets the origin from its own
    # configuration, so this lists the RamSpan web deployments, never arbitrary sites.
    allowed_origins: tuple[str, ...] = ()
    # Public demo only: approve a technically passing submission after this many seconds, as a labelled
    # stand-in for the human reviewer. 0 keeps every review with a person.
    demo_auto_review_s: int = 0
    # How long a finished result that did not win is held before it is final (a winner is always held for
    # review). 0: final at once.
    result_hold_s: int = 0
    # The operator platform's secret for the question banks. Each period's seed is derived from it, so it must
    # never reach a repository or a worker; workers receive only the current period's seed.
    bank_secret: bytes | None = None
    # Network mode: the node the API reads (its genesis is checked against the pinned network identity) and
    # the operator's signing key for admissions, reports and weight results.
    chain_endpoint: str = ""
    signer_key_file: Path | None = None
    # The secret the operator's worker door adds to every request it forwards from a remote GPU worker's private
    # tunnel. A request that carries it is identified by the worker name the door adds; the worker needs only its
    # one-job passes. None: every worker signs its requests with its registered key.
    worker_door_key_file: Path | None = None
    # Each hotkey submits once: after one of its submissions joins the queue (or the waiting list), that hotkey
    # cannot submit again, so every submission costs a registration. None: on for the Bittensor networks, off on
    # the development chain, whose published demo keys resubmit.
    single_use_hotkeys: bool | None = None
    # Client emails through Resend (password reset links, call invites): the file holding the API key, read once at
    # start. None: email is off, a forgotten password goes to the team as a help request, as before.
    email_key_file: Path | None = None
    email_from: str = DEFAULT_EMAIL_FROM
    # A plain address replies reach; None: replies go to the sender.
    email_reply_to: str | None = None

    def worker_door_key(self) -> str | None:
        """The worker door's secret, read from its file; None when no door is configured or the file is empty."""
        return _read_secret(self.worker_door_key_file) if self.worker_door_key_file else None

    @property
    def simulated_chain(self) -> bool:
        return self.network == "ramspan-devchain"

    @property
    def hotkeys_single_use(self) -> bool:
        return (not self.simulated_chain) if self.single_use_hotkeys is None else self.single_use_hotkeys


def load_settings() -> Settings:
    env = os.environ.get("RAMSPAN_ENV", "demo")
    if env == "mainnet":
        raise ConfigError("mainnet mode is not available in this build (chain writes are disabled)")
    if env not in {"demo", "local", "testnet", "test"}:
        raise ConfigError(f"unknown RAMSPAN_ENV {env!r}")
    network = "test" if env == "testnet" else "ramspan-devchain"
    netuid = int(os.environ.get("RAMSPAN_NETUID", "0"))
    if network != "ramspan-devchain" and netuid <= 0:
        raise ConfigError("network mode needs RAMSPAN_NETUID: the subnet's netuid on that network")
    key_file = os.environ.get("RAMSPAN_SIGNER_KEY_FILE", "").strip()
    return Settings(
        env=env,
        database_url=os.environ.get(
            "RAMSPAN_DATABASE_URL",
            "postgresql+psycopg://ramspan:ramspan-local-dev-only@127.0.0.1:54329/ramspan",
        ),
        public_origin=os.environ.get("RAMSPAN_PUBLIC_ORIGIN", "http://localhost:3787"),
        api_origin=os.environ.get("RAMSPAN_API_ORIGIN", "http://localhost:8787"),
        artifact_dir=Path(os.environ.get("RAMSPAN_ARTIFACT_DIR", str(ROOT / "var/artifacts"))),
        network=network,
        demo_features=env in {"demo", "test"},
        chain_writes_enabled=False,
        netuid=netuid,
        allowed_origins=tuple(
            o.strip()
            for o in os.environ.get(
                "RAMSPAN_ALLOWED_ORIGINS", os.environ.get("RAMSPAN_PUBLIC_ORIGIN", "http://localhost:3787")
            ).split(",")
            if o.strip()
        ),
        demo_auto_review_s=int(os.environ.get("RAMSPAN_DEMO_AUTO_REVIEW_S", "0")),
        result_hold_s=max(0, int(os.environ.get("RAMSPAN_RESULT_HOLD_S", "0"))),
        bank_secret=_bank_secret(env),
        chain_endpoint=os.environ.get("RAMSPAN_CHAIN_ENDPOINT", "").strip()
        or DEFAULT_ENDPOINTS.get(network, ""),
        signer_key_file=Path(key_file) if key_file else None,
        worker_door_key_file=Path(door)
        if (door := os.environ.get("RAMSPAN_WORKER_DOOR_KEY_FILE", "").strip())
        else None,
        single_use_hotkeys=_optional_flag("RAMSPAN_SINGLE_USE_HOTKEYS"),
        email_key_file=Path(mail_key)
        if (mail_key := os.environ.get("RAMSPAN_EMAIL_KEY_FILE", "").strip())
        else None,
        email_from=_email_setting("RAMSPAN_EMAIL_FROM", check_sender) or DEFAULT_EMAIL_FROM,
        email_reply_to=_email_setting("RAMSPAN_EMAIL_REPLY_TO", check_address),
    )


def _email_setting(name: str, check) -> str | None:
    value = os.environ.get(name, "").strip()
    if not value:
        return None
    try:
        return check(value, name)
    except EmailConfigError as e:
        raise ConfigError(str(e)) from e


@lru_cache(maxsize=4)
def _read_secret(path: Path) -> str | None:
    try:
        return path.read_text().strip() or None
    except OSError:
        return None


def _optional_flag(name: str) -> bool | None:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return None
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{name} must be 1 or 0, not {raw!r}")


# Public endpoints by network name. The endpoint is never trusted: the reader checks its genesis hash against
# the network identity pinned in ramspan_chain.network before any read.
DEFAULT_ENDPOINTS = {"test": "wss://test.finney.opentensor.ai:443"}


# Demo, test and local runs have no operator secret to protect; they use this labelled stand-in. Any other
# environment must set RAMSPAN_BANK_SECRET, or no question bank is issued and no evaluation starts.
DEMO_BANK_SECRET = b"ramspan demo question-bank secret: simulated, never for a real network"


def _bank_secret(env: str) -> bytes | None:
    value = os.environ.get("RAMSPAN_BANK_SECRET", "").strip()
    if value:
        return value.encode()
    return DEMO_BANK_SECRET if env in {"demo", "test", "local"} else None
