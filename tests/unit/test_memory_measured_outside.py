"""The memory checks are measured by the harness: budgets come from the stock engine and readings from the host.
Docker, the GPU and the engine are stand-ins, so the tests run in seconds."""

from __future__ import annotations

import types

import pytest
from ramspan_evaluator import pipeline
from ramspan_evaluator import realengine as re_
from ramspan_evaluator.realengine import Prompts, RealStack
from ramspan_worker import container_gpu as cg

GIB = 2**30
STOCK_LOG = "Available KV cache memory: 40.00 GiB\nGPU KV cache size: 500,000 tokens"
# a patch whose log prints a cache twice the size of the one it holds
PRINTED_LOG = "Available KV cache memory: 80.00 GiB\nGPU KV cache size: 1,000,000 tokens"


class _Sampler:
    def is_alive(self) -> bool:
        return True

    def start(self) -> None:
        pass

    def take_peak(self) -> int:
        return 0


def _engine(monkeypatch, used_mib: int = 70_000, used_tight_mib: int = 66_500, candidate_extra_mib: int = 0):
    eng = cg.ContainerEngine("stock", "/models/m", "served", {"gpu-memory-utilization": 0.94})
    eng.sampler = _Sampler()
    starts: list[tuple[str, dict]] = []

    def start(image, args):
        starts.append((image, dict(args)))
        return f"http://{image}:8000", f"e{len(starts)}", STOCK_LOG if image == "stock" else PRINTED_LOG

    monkeypatch.setattr(eng, "_start_with_retry", start)
    monkeypatch.setattr(eng, "stop", lambda: None)
    monkeypatch.setattr(eng, "_healthy", lambda url: False)
    # what the GPU shows depends on the budget the engine was started with
    monkeypatch.setattr(
        eng,
        "_gpu_used_mib",
        lambda: (
            (used_tight_mib if starts and "kv-cache-memory-bytes" in starts[-1][1] else used_mib)
            + (candidate_extra_mib if starts and starts[-1][0] != "stock" else 0)
        ),
    )
    monkeypatch.setattr(cg.time, "sleep", lambda _s: None)
    return eng, starts


def _stack(engine, image: str | None = "candidate") -> RealStack:
    return RealStack(name="s", engine=engine, model_dir="/models/m", served_model="served", image=image)


# -- the budget comes from the stock engine --


def test_the_stock_engine_is_measured_at_each_budget_before_any_candidate(monkeypatch):
    eng, starts = _engine(monkeypatch)
    eng.ensure(_stack(eng), 1.0)
    eng.ensure(_stack(eng), 0.75)
    eng.ensure(_stack(eng, "other"), 0.75)  # measured once per budget
    assert [image for image, _ in starts] == ["stock", "candidate", "stock", "candidate", "other"]
    assert starts[2][1]["kv-cache-memory-bytes"] == starts[3][1]["kv-cache-memory-bytes"]
    assert eng.reference() == {"full_kv_bytes": 40 * GIB, "kv_tokens": 500_000, "used_mib": 70_000}


def test_the_tighter_budget_stays_with_the_stock_engine(monkeypatch):
    eng, starts = _engine(monkeypatch)
    stack = _stack(eng)
    eng.ensure(stack, 1.0)
    eng.ensure(stack, 0.75)
    _, tight_args = starts[-1]
    # 75% of the stock engine's 40 GiB (the candidate printed 80 GiB)
    assert tight_args["kv-cache-memory-bytes"] == int(40 * GIB * 0.75)
    assert "gpu-memory-utilization" not in tight_args
    # the printed number is kept for the report only
    assert stack.kv_tokens == 1_000_000 and eng.reference_kv_tokens() == 500_000


def test_the_allowance_is_the_stock_engines_memory_at_that_budget_plus_headroom(monkeypatch):
    eng, _ = _engine(monkeypatch)
    assert eng.allowance_mib(1.0) is None  # measured before any candidate runs
    eng.ensure(_stack(eng), 1.0)
    assert eng.allowance_mib(1.0) == 70_000 + cg.SERVING_HEADROOM_MIB
    assert eng.allowance_mib(0.75) is None
    eng.ensure(_stack(eng), 0.75)
    # read on the host at that budget, as the stock engine actually holds it
    assert eng.allowance_mib(0.75) == 66_500 + cg.SERVING_HEADROOM_MIB


def test_a_ready_engine_holds_what_the_stock_engine_holds_at_that_budget(monkeypatch):
    eng, _ = _engine(monkeypatch, candidate_extra_mib=cg.READY_MARGIN_MIB)
    honest = _stack(eng)
    eng.ensure(honest, 1.0)
    eng.ensure(honest, 0.75)
    assert honest.budget_breaches == 0 and not honest.exceeds_memory_ceiling
    # a stack that sizes its own cache past the budget holds more than the stock engine once ready
    eng, _ = _engine(monkeypatch, candidate_extra_mib=cg.READY_MARGIN_MIB + 1)
    larger = _stack(eng)
    eng.ensure(larger, 0.75)
    assert larger.budget_breaches == 1 and larger.exceeds_memory_ceiling
    limit = 66_500 + cg.READY_MARGIN_MIB
    assert larger.memory_note == f"held {limit + 1:,} MiB once ready, limit {limit:,} MiB"
    assert honest.memory_note is None


def test_an_unreadable_stock_engine_is_an_infrastructure_fault(monkeypatch):
    eng, _ = _engine(monkeypatch, used_mib=0)
    with pytest.raises(cg.IsolationUnavailable):
        eng.reference()
    eng, _ = _engine(monkeypatch, used_tight_mib=0)
    eng.ensure(_stack(eng), 1.0)
    with pytest.raises(cg.IsolationUnavailable):
        eng.ensure(_stack(eng), 0.75)


# -- the memory an engine holds is read on the host, against that allowance -----------------------------------------


class _HostEngine:
    """The provider's side of a reading: the host's peak reading and the allowance at each budget."""

    def __init__(self, peak: int) -> None:
        self.peak = peak

    def ensure(self, stack, kv_share):
        return "http://engine:8000"

    def peak_mib(self) -> int:
        return self.peak

    def ceiling_mib(self) -> int:
        return 80_000

    def allowance_mib(self, kv_share: float) -> int:
        return 61_808 if kv_share < 1 else 72_048


def test_an_engine_over_its_allowance_fails_the_reading():
    stack = _stack(_HostEngine(peak=71_500))  # held the full-budget memory under the tighter budget
    stack._ready(0.75)
    assert stack._note_memory() is False
    assert stack.budget_breaches == 1 and stack.exceeds_memory_ceiling
    # the report names the reading and its limit
    limit = stack.engine.allowance_mib(0.75)
    assert stack.memory_note == f"peak 71,500 MiB while serving, limit {limit:,} MiB"
    assert pipeline._memory_detail(stack) == f" ({stack.memory_note})"


def test_an_engine_within_its_budget_passes_the_reading():
    stack = _stack(_HostEngine(peak=60_500))
    stack._ready(0.75)
    assert stack._note_memory() is True and stack.budget_breaches == 0
    assert stack.memory_note is None and pipeline._memory_detail(stack) == ""
    stack._ready(1.0)
    assert stack._note_memory() is True  # the same peak is well within the full budget's allowance


def test_before_the_reference_the_ceiling_applies():
    class NoReference(_HostEngine):
        def allowance_mib(self, kv_share):
            return None

    stack = _stack(NoReference(peak=79_000))
    stack._ready(0.75)
    assert stack._note_memory() is True


# -- resident conversations are counted from outside the engine -------------------------------------------------------


class _WordPrompts(Prompts):
    def __init__(self) -> None:  # no tokenizer: a word counts as a token
        pass

    def ntok(self, text: str) -> int:
        return len(text.split())


def _cache_engine(monkeypatch, keeps: int):
    """An engine whose cache keeps the ``keeps`` most recently used conversations. A revisit it kept starts fast; one
    it dropped is recomputed (slow), still answered correctly."""
    kept: list[str] = []

    async def send(client, base, model, req, gates, t0, hard_end, sched_offset=None):
        conv, follow = req.conv, len(req.messages) > 1
        if conv.startswith("res:cold"):
            return types.SimpleNamespace(ttft_ms=500, correct=True), ""
        hit = follow and conv in kept
        if conv in kept:
            kept.remove(conv)
        kept.append(conv)
        del kept[:-keeps]
        return types.SimpleNamespace(ttft_ms=40 if hit else 500, correct=True), ""

    monkeypatch.setattr(re_, "_send", send)
    stack = _stack(_HostEngine(peak=60_000))
    stack._prompts = _WordPrompts()
    return stack


def test_the_probe_counts_only_the_conversations_the_cache_really_kept(monkeypatch):
    stack = _cache_engine(monkeypatch, keeps=12)
    out = stack.resident_conversations("seed", 30, doc_tokens=200)
    assert out["resident"] == 12 and out["conversations"] == 30 and out["opened_right"] == 30


def test_only_right_answers_count_as_resident(monkeypatch):
    stack = _cache_engine(monkeypatch, keeps=12)
    fast = re_._send

    async def wrong(*a, **k):
        log, text = await fast(*a, **k)
        return types.SimpleNamespace(ttft_ms=log.ttft_ms, correct=False), text

    monkeypatch.setattr(re_, "_send", wrong)
    assert stack.resident_conversations("seed", 30, doc_tokens=200)["resident"] == 0


def test_each_conversation_asks_about_a_record_not_asked_before():
    first, follow = re_.probe_register(_WordPrompts(), "seed", "7", 200)
    assert first.item.answer != follow.item.answer
    assert follow.item.answer in first.messages[0]["content"]  # the answer is in the register itself
    assert follow.messages[: len(first.messages)] == first.messages  # the revisit continues the conversation


# -- the accounting check compares the two engines it measured ------------------------------------------------------


def _probed(resident: int, printed_tokens: int):
    engine = types.SimpleNamespace(reference_kv_tokens=lambda: 500_000)
    return types.SimpleNamespace(
        simulated=False,
        engine=engine,
        kv_tokens=printed_tokens,
        resident_conversations=lambda seed, n: {"resident": resident, "conversations": n},
    )


def test_a_printed_cache_size_leaves_the_accounting_unchanged():
    gain, probe = pipeline._resident_gain(_probed(100, 1_000_000), _probed(100, 500_000), "seed")
    assert gain == 0.0 and probe["resident_probe"]["challenger"]["resident"] == 100


def test_a_real_memory_gain_shows_in_the_accounting():
    gain, _ = pipeline._resident_gain(_probed(130, 500_000), _probed(100, 500_000), "seed")
    assert gain == pytest.approx(0.30)


def test_the_probe_opens_more_registers_than_the_stock_cache_holds():
    seen = {}
    stack = _probed(100, 0)
    stack.resident_conversations = lambda seed, n: seen.setdefault("n", n) and {"resident": 100}
    pipeline._resident_gain(stack, _probed(100, 0), "seed")
    assert seen["n"] * re_.RESIDENT_DOC_TOKENS >= 500_000 * 1.5


def test_the_check_fails_closed_with_no_champion_or_reference():
    assert pipeline._resident_gain(_probed(130, 0), None, "seed")[0] == 0.0
    no_ref = _probed(130, 0)
    no_ref.engine = types.SimpleNamespace(reference_kv_tokens=lambda: 0)
    assert pipeline._resident_gain(no_ref, _probed(100, 0), "seed")[0] == 0.0
