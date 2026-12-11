"""A request matches a live profile when its GPU, model and engine are the profile's own, read from the profile
and its engine arguments file. Also the request's title, the form's checks and the deployment pieces."""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError
from ramspan_api.config import ROOT
from ramspan_api.services.clients import (
    Setup,
    engine_id_for,
    engine_image,
    flag_lines,
    gpu_base,
    hardware_label,
    profile_pins,
    request_title,
    setup_matches,
)
from ramspan_api.services.public import engine_args_for
from ramspan_protocol.rules import ProfileVersion


def setup(**over) -> dict:
    base = {
        "gpu": {"model": "h100_pcie", "count": 8},
        "model": {"name": "Qwen/Qwen3.8-27B-FP8", "quantization": "fp8"},
        "engine": {"name": "vllm", "version": "0.34.0"},
        "traffic": {"workloads": ["chat"], "prompt_tokens": 1500, "output_tokens": 300},
        "goals": {"priority": "more_requests"},
    }
    for key, value in over.items():
        base[key] = base[key] | value
    return Setup.model_validate(base).model_dump(mode="json")


@pytest.fixture
def pins(profile):
    return profile_pins(profile, engine_args_for(profile))


def test_pins_come_from_the_profile_and_its_engine_arguments(profile, pins):
    assert pins.profile_id == profile.profile_id
    assert pins.gpu == "h100_pcie" and pins.model == profile.model.repo and pins.engine == "vllm"


def test_an_earlier_profile_pins_its_own_gpu():
    sxm = ProfileVersion.model_validate(
        json.loads((ROOT / "config/profiles/ramspan-p1@1.0.0.json").read_text())
    )
    p = profile_pins(sxm, engine_args_for(sxm))
    assert p.gpu == "h100_sxm" and p.engine == "vllm"
    assert setup_matches(setup(gpu={"model": "h100_sxm"}), p)
    assert not setup_matches(setup(), p)


@pytest.mark.parametrize(
    "name", ["Qwen/Qwen3.8-27B-FP8", "qwen/qwen3.8-27b-fp8", "Qwen3.8-27B-FP8", "  qwen3.8-27b-fp8 "]
)
def test_the_model_matches_by_repository_id_or_its_last_part(pins, name):
    assert setup_matches(setup(model={"name": name}), pins)


@pytest.mark.parametrize(
    "over",
    [
        {"gpu": {"model": "h100_sxm"}},
        {"gpu": {"model": "a100_80"}},
        {"engine": {"name": "sglang"}},
        {"engine": {"name": "other", "other": "vllm"}},
        {"model": {"name": "Qwen/Qwen3.8-27B"}},
        {"model": {"name": "other-org/Qwen3.8-27B-FP8"}},
    ],
)
def test_another_gpu_model_or_engine_is_a_new_setup(pins, over):
    assert not setup_matches(setup(**over), pins)


def test_gpu_count_engine_version_and_traffic_may_differ(pins):
    s = setup(
        gpu={"count": 1},
        engine={"version": "0.30.1"},
        traffic={"workloads": ["batch"], "prompt_tokens": 90_000},
    )
    assert setup_matches(s, pins)


def test_a_gpu_written_in_by_name_matches(pins):
    assert setup_matches(setup(gpu={"model": "other", "other": "NVIDIA H100 PCIe"}), pins)
    assert not setup_matches(setup(gpu={"model": "other", "other": "H100 NVL"}), pins)
    assert not setup_matches(setup(gpu={"model": "other"}), pins)


def test_gpu_names_compare_without_vendor_memory_or_notes():
    assert (
        gpu_base("NVIDIA H100 PCIe 80GB (whole device, no MIG)") == gpu_base("H100 PCIe 80GB") == "h100pcie"
    )
    assert gpu_base("RTX 6000 Ada 48GB") == "rtx6000ada"


def test_engine_repositories_map_to_the_forms_engines():
    assert engine_id_for("vllm-project/vllm") == "vllm"
    assert engine_id_for("sgl-project/sglang") == "sglang"
    assert engine_id_for("NVIDIA/TensorRT-LLM") == "tensorrt_llm"
    assert engine_id_for("huggingface/text-generation-inference") == "tgi"
    assert engine_id_for("someone/else") is None


def test_titles():
    assert (
        request_title(setup(gpu={"model": "h100_sxm"})) == "8 × H100 SXM · Qwen/Qwen3.8-27B-FP8 · vLLM 0.34.0"
    )
    assert request_title(setup(gpu={"model": "gb200", "count": 72}, engine={"version": None})).startswith(
        "72 × GB200 · "
    )
    other = setup(gpu={"model": "other", "other": "MI300X"}, engine={"name": "other", "other": "In-house"})
    assert request_title(other) == "8 × MI300X · Qwen/Qwen3.8-27B-FP8 · In-house 0.34.0"
    assert request_title(setup(gpu={"model": "other"}, engine={"name": "tgi", "version": ""})) == (
        "8 × Other GPU · Qwen/Qwen3.8-27B-FP8 · TGI"
    )


def test_the_form_keeps_each_workload_once_and_fills_defaults():
    s = setup(traffic={"workloads": ["chat", "rag", "chat"]})
    assert s["traffic"]["workloads"] == ["chat", "rag"]
    assert s["traffic"]["multi_turn"] is False and s["goals"]["priority"] == "more_requests"
    assert s["goals"]["target_gain_pct"] is None
    assert setup(goals={"target_gain_pct": 25})["goals"]["target_gain_pct"] == 25


@pytest.mark.parametrize(
    "over",
    [
        {"gpu": {"count": 0}},
        {"gpu": {"count": 100_001}},
        {"gpu": {"model": "tpu"}},
        {"model": {"name": "Q"}},
        {"model": {"quantization": "fp4"}},
        {"engine": {"name": "llama.cpp"}},
        {"traffic": {"workloads": []}},
        {"traffic": {"workloads": ["chat", "rag", "agents", "code", "batch", "other", "chat"]}},
        {"traffic": {"workloads": ["video"]}},
        {"traffic": {"prompt_tokens": 1_000_001}},
        {"traffic": {"output_tokens": 0}},
        {"traffic": {"peak_rps": 0}},
        {"goals": {"priority": "cheapest"}},
        {"goals": {"ttft_ms": 0}},
        {"goals": {"target_gain_pct": 4}},
        {"goals": {"target_gain_pct": 301}},
        {"goals": {"target_gain_pct": 12.5}},
    ],
)
def test_the_form_refuses_values_out_of_range(over):
    with pytest.raises(ValidationError):
        setup(**over)


def test_deployment_pieces_come_from_the_profile(profile):
    args = engine_args_for(profile)
    assert engine_image(profile, args) == f"vllm/vllm-openai:{profile.engine.tag}"
    assert engine_image(profile, None) == f"vllm/vllm-openai:{profile.engine.tag}"
    assert hardware_label(profile, args) == "NVIDIA H100 PCIe 80GB"
    flags = flag_lines(args["args"])
    assert "--max-model-len 32768" in flags and "--enable-prefix-caching" in flags
    assert flag_lines({"a": True, "b": False, "c": None, "d": 0.9}) == ["--a", "--d 0.9"]
