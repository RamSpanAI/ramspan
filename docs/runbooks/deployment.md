# Runbook: deployment

The hosted site runs in network mode (see `public-site.md`). This runbook is the network
deployment. Public deployment, production databases and GPU rentals each need separate authorization;
what follows is the procedure to read before asking for it.

## Components

| Component | Process | Notes |
|---|---|---|
| PostgreSQL | managed or self-hosted 17.x | authoritative; needs backups and PITR |
| API | `ramspan-api` (uvicorn) | stateless; needs the database URL and the artifact store |
| Controller | `ramspan-controller` | exactly one instance; advisory locks make extra instances safe but pointless |
| Workers | `ramspan-worker` on isolation hosts | one whole GPU each; never co-located with the controller |
| Web | `next start` or a static host with a server runtime | proxies to the API; no secrets in the bundle |

## Order of operations

1. Apply migrations: `uv run ramspan-ctl migrate` (run once; it is idempotent).
2. Publish the profile version and confirm its rule hash matches what you intend.
3. Start the API, then the controller, then workers.
4. Confirm `/v1/status`: chain observation fresh, workers safe-and-ready, no open incidents.
5. Start the web app and check the banner names the right environment and network.

## Configuration that must be set deliberately

- `RAMSPAN_ENV`: `demo`, `local` or `testnet`. `mainnet` is refused by this build.
- `RAMSPAN_DATABASE_URL`, `RAMSPAN_ARTIFACT_DIR` (or the S3-compatible equivalent when implemented).
- `RAMSPAN_SETTLE_S` — how long every finished evaluation settles before the controller makes it final from its
  stored score; a winner is then promoted automatically. 0 (the default) makes it final at once.
- `RAMSPAN_PUBLIC_ORIGIN` — the origin check and the sign-in challenge both use it, and the client portal's
  deployment steps link the champion's code under it (`/v1/champions/<version>/artifact`).
- Client portal: the API door's `location ^~ /v1/client/` (`infra/nginx/ramspan-api.conf`) needs the proxy key and
  stamps requests `X-RamSpan-Channel: client`; reload nginx after adding it (`nginx -t && systemctl reload nginx`).
- Client emails (Resend): `RAMSPAN_EMAIL_KEY_FILE` names a root-only file holding the API key on one line. Unset,
  email is off and a forgotten password waits for the team as a help request. Set but unreadable, the API does not
  start. The sender is `RamSpan <team@ramspan.com>` (code default; `RAMSPAN_EMAIL_FROM` changes it, but leave
  values with `<…>` out of env files that scripts source). `RAMSPAN_EMAIL_REPLY_TO` takes a plain address such as
  `hello@ramspan.com`; empty, replies go to the sender. `GET /v1/client/options` answers `email.on`.
- Worker: `RAMSPAN_WORKER_ID` and the provider variables. A local worker also signs with
  `RAMSPAN_WORKER_KEY_URI` (a development key). A remote GPU worker uses its door: the API reads
  `RAMSPAN_WORKER_DOOR_KEY_FILE`, and the worker door (`infra/nginx/ramspan-worker-door.conf`) adds the same
  secret and the worker's name to everything it forwards from that worker's tunnel.
- Engine runtime: a GPU worker runs every engine in gVisor (`runsc` with nvproxy) by default
  (`RAMSPAN_ENGINE_RUNTIME`, set by `infra/worker/start-worker-h100.sh`). Register it in Docker once and
  restart Docker; the default runtime stays `runc`:

  ```json
  "runtimes": {"runsc": {"path": "/workspace/ramspan/tools/gvisor/runsc",
                          "runtimeArgs": ["--nvproxy", "--nvproxy-docker", "--systemd-cgroup"]}}
  ```

  `--systemd-cgroup` matches Docker's systemd cgroup driver. The driver version must be one
  `runsc nvproxy list-supported-drivers` lists.

## Before switching intake on

No admissions of untrusted code until at least one worker reports `untrusted_code_isolation: true` from
real probes.

## Rollback of a deployment

Redeploy the previous image and run no down-migration unless the release notes say so. Schema changes are
additive where possible; a destructive change needs its own runbook entry and a tested restore first.
