// Unit tests for the savings estimate. Run with `npm test` (node --test; Node reads the .ts module directly).
import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_INPUT,
  HOURS_24_7,
  currencySign,
  differences,
  estimate,
  estimateHref,
  fromQuery,
  gpuBase,
  hasSetup,
  hoursFor,
  matchSetup,
  measuredGain,
  modelMatches,
  money,
  numbers,
  parseAmount,
  parseWhole,
  percent,
  problems,
  quantity,
  requestHref,
  savedShare,
  toQuery,
  unitPrice,
} from "./estimate.ts";

// The live profile as the client API's /options returns it.
const PROFILE = {
  profile_id: "ramspan-p1-h100pcie-qwen38-27b-fp8",
  version: "1.4.1",
  title: "H100 PCIe 80 GB · Qwen3.8-27B-FP8 · vLLM v0.34.0",
  hardware: "NVIDIA H100 PCIe 80GB",
  model: "Qwen/Qwen3.8-27B-FP8",
  engine: "vLLM v0.34.0",
  baseline_rps: 0.394,
  champion_rps: 0.43,
  gain_pct: 9.1,
  champion_version: 1,
  champion_since: "2026-12-08T00:26:24.498Z",
  submissions_total: 8,
  updated_at: "2026-12-10T18:12:49.846Z",
  match: { gpu: "h100_pcie", model: "Qwen/Qwen3.8-27B-FP8", engine: "vllm" },
};

const SETUP = { ...EMPTY_INPUT, gpu: "h100_pcie", count: "8", model: "Qwen/Qwen3.8-27B-FP8", engine: "vllm" };
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

/* ── arithmetic ── */

test("the worked example: 8 GPUs at $3 an hour, 24/7, with a +9.1% gain", () => {
  const e = estimate({ gain: 0.091, gpus: 8, hours: HOURS_24_7, price: 3 });
  assert.equal(e.gpuHours, 5840);
  assert.equal(e.costMonth, 17_520);
  close(e.share, 1 - 1 / 1.091);
  close(e.savingMonth, 17_520 * (1 - 1 / 1.091));
  close(e.savingYear, e.savingMonth * 12);
  assert.equal(money(e.costMonth, "USD"), "$17,520");
  assert.equal(money(e.savingMonth, "USD"), "$1,461");
  assert.equal(money(e.savingYear, "USD"), "$17,536");
  assert.equal(percent(e.share), "8.3%");
  assert.equal(quantity(e.gpusNeeded, 2), "7.33");
  assert.equal(quantity(e.extraGpus, 2), "0.73");
  assert.equal(quantity(e.gpuHoursSaved), "487");
});

test("without a price the estimate keeps the GPU time and leaves money empty", () => {
  const e = estimate({ gain: 0.091, gpus: 2, hours: 730, price: null });
  assert.equal(e.costMonth, null);
  assert.equal(e.savingMonth, null);
  assert.equal(e.savingYear, null);
  close(e.gpuHoursSaved, 1460 * (1 - 1 / 1.091));
  assert.equal(money(e.savingMonth, "USD"), "—");
});

test("the saved share is 1 − 1/(1 + gain), and nothing for no gain", () => {
  close(savedShare(1), 0.5);
  close(savedShare(0.25), 0.2);
  assert.equal(savedShare(0), 0);
  assert.equal(savedShare(-0.03), 0);
  assert.equal(savedShare(Number.NaN), 0);
  assert.equal(savedShare(Number.POSITIVE_INFINITY), 0);
});

test("hours for a daily schedule", () => {
  assert.equal(hoursFor(24), 730);
  assert.equal(hoursFor(16), 487);
  assert.equal(hoursFor(8), 243);
});

/* ── reading what was typed ── */

test("prices as people type them", () => {
  const cases = [
    ["3", 3],
    ["3.50", 3.5],
    ["3,50", 3.5],
    [" 2.4 ", 2.4],
    [".75", 0.75],
    ["3.", 3],
    ["$3.00", 3],
    ["3 €/h", 3],
    ["USD 2.10", 2.1],
    ["$3.00/GPU-hour", 3],
    ["1,234.56", 1234.56],
    ["1.234,56", 1234.56],
    ["1 234,56", 1234.56],
    ["1'234.50", 1234.5],
    ["1,234,567", 1_234_567],
    ["0,500", 0.5],
    ["0", 0],
  ];
  for (const [text, want] of cases) assert.equal(parseAmount(text), want, text);
});

test("a lone separator before three digits follows the browser's decimal mark", () => {
  assert.equal(parseAmount("1,500", "."), 1500);
  assert.equal(parseAmount("1,500", ","), 1.5);
  assert.equal(parseAmount("1.500", "."), 1.5);
  assert.equal(parseAmount("1.500", ","), 1500);
  assert.equal(parseAmount("2,50", "."), 2.5);
});

test("empty prices are null, nonsense and negatives are NaN", () => {
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("   "), null);
  for (const bad of ["abc", "-3", "−3", "3e5", "1.2.3,4,5", "1,23,4", "$", "1,2.3,4"]) {
    assert.ok(Number.isNaN(parseAmount(bad)), bad);
  }
});

test("whole numbers", () => {
  assert.equal(parseWhole("8"), 8);
  assert.equal(parseWhole("1,000"), 1000);
  assert.equal(parseWhole(""), null);
  assert.ok(Number.isNaN(parseWhole("8x")));
});

test("problems name what to fix; an empty price is fine", () => {
  assert.deepEqual(problems(SETUP), {});
  assert.deepEqual(problems({ ...SETUP, price: "" }), {});
  assert.match(problems({ ...SETUP, count: "" }).count, /how many GPUs/);
  assert.match(problems({ ...SETUP, count: "0" }).count, /1 to 100,000/);
  assert.match(problems({ ...SETUP, count: "100001" }).count, /1 to 100,000/);
  assert.match(problems({ ...SETUP, price: "abc" }).price, /as a number/);
  assert.match(problems({ ...SETUP, price: "0" }).price, /above 0/);
  assert.match(problems({ ...SETUP, price: "-2" }).price, /as a number/);
  assert.match(problems({ ...SETUP, price: "2000000" }).price, /up to 1,000,000/);
  assert.match(problems({ ...SETUP, hours: "" }).hours, /24\/7/);
  assert.match(problems({ ...SETUP, hours: "745" }).hours, /1 to 744/);
  assert.match(problems({ ...SETUP, model: "x".repeat(201) }).model, /200 characters/);
});

test("numbers are ready only without problems", () => {
  assert.deepEqual(numbers({ ...SETUP, price: "3,50" }, ","), { gpus: 8, hours: 730, price: 3.5 });
  assert.deepEqual(numbers({ ...SETUP, price: "" }), { gpus: 8, hours: 730, price: null });
  assert.equal(numbers({ ...SETUP, count: "0" }), null);
  assert.equal(numbers({ ...SETUP, price: "x" }), null);
});

/* ── matching ── */

test("GPU names reduce to their base, as the API reduces them", () => {
  assert.equal(gpuBase("NVIDIA H100 PCIe 80GB (whole device, no MIG)"), "h100pcie");
  assert.equal(gpuBase("H100 PCIe 80GB"), "h100pcie");
  assert.equal(gpuBase("h100 pcie"), "h100pcie");
  assert.equal(gpuBase("RTX 4090 24 GB"), "rtx4090");
});

test("models match by repository id or its last part, case aside", () => {
  assert.ok(modelMatches("Qwen/Qwen3.8-27B-FP8", "Qwen/Qwen3.8-27B-FP8"));
  assert.ok(modelMatches("  qwen/qwen3.8-27b-fp8 ", "Qwen/Qwen3.8-27B-FP8"));
  assert.ok(modelMatches("Qwen3.8-27B-FP8", "Qwen/Qwen3.8-27B-FP8"));
  assert.ok(!modelMatches("Qwen/Qwen3.8-27B", "Qwen/Qwen3.8-27B-FP8"));
  assert.ok(!modelMatches("my-org/Qwen3.8-27B-FP8", "Qwen/Qwen3.8-27B-FP8"));
  assert.ok(!modelMatches("", "Qwen/Qwen3.8-27B-FP8"));
});

test("the measured setup matches, with the profile's gain", () => {
  const m = matchSetup(SETUP, [PROFILE]);
  assert.equal(m.kind, "measured");
  assert.equal(m.profile.profile_id, PROFILE.profile_id);
  close(m.gain, 0.091);
  assert.equal(matchSetup({ ...SETUP, model: "qwen3.8-27b-fp8" }, [PROFILE]).kind, "measured");
  assert.equal(matchSetup({ ...SETUP, gpu: "other", gpuOther: "NVIDIA H100 PCIe" }, [PROFILE]).kind, "measured");
});

test("any other GPU, model or engine is a setup still to measure", () => {
  assert.equal(matchSetup({ ...SETUP, gpu: "h100_sxm" }, [PROFILE]).kind, "unmeasured");
  assert.equal(matchSetup({ ...SETUP, model: "Qwen/Qwen3.8-27B" }, [PROFILE]).kind, "unmeasured");
  assert.equal(matchSetup({ ...SETUP, engine: "sglang" }, [PROFILE]).kind, "unmeasured");
  assert.equal(matchSetup({ ...SETUP, engine: "other", engineOther: "vLLM" }, [PROFILE]).kind, "unmeasured");
  assert.equal(matchSetup({ ...SETUP, gpu: "other", gpuOther: "H100 SXM" }, [PROFILE]).kind, "unmeasured");
  assert.equal(matchSetup(SETUP, []).kind, "unmeasured");
  assert.equal(matchSetup(SETUP, null).kind, "unmeasured");
});

test("a profile without its form ids never carries an estimate", () => {
  const { match: _drop, ...bare } = PROFILE;
  assert.equal(matchSetup(SETUP, [bare]).kind, "unmeasured");
});

test("a pinned setup without a measured gain shows no number", () => {
  for (const p of [
    { ...PROFILE, gain_pct: null },
    { ...PROFILE, gain_pct: 0 },
    { ...PROFILE, gain_pct: -2.4 },
    { ...PROFILE, baseline_rps: null },
  ]) {
    assert.equal(matchSetup(SETUP, [p]).kind, "competing");
    assert.equal(measuredGain(p), null);
  }
});

test("an unfinished setup is incomplete", () => {
  assert.equal(matchSetup(EMPTY_INPUT, [PROFILE]).kind, "incomplete");
  assert.equal(matchSetup({ ...SETUP, model: " " }, [PROFILE]).kind, "incomplete");
  assert.equal(matchSetup({ ...SETUP, engine: "" }, [PROFILE]).kind, "incomplete");
  assert.equal(matchSetup({ ...SETUP, gpu: "other", gpuOther: "" }, [PROFILE]).kind, "incomplete");
  assert.equal(matchSetup({ ...SETUP, engine: "other", engineOther: "x" }, [PROFILE]).kind, "incomplete");
});

test("differences name what sets a setup apart from a profile", () => {
  assert.deepEqual(differences(SETUP, PROFILE), []);
  assert.deepEqual(differences({ ...SETUP, engine: "sglang" }, PROFILE), ["engine"]);
  assert.deepEqual(differences({ ...SETUP, gpu: "a100_80", model: "Qwen/Qwen3.8-27B" }, PROFILE), ["gpu", "model"]);
});

/* ── showing numbers ── */

test("money for headlines", () => {
  assert.equal(money(1461.41, "USD"), "$1,461");
  assert.equal(money(83.4249, "USD"), "$83.42");
  assert.equal(money(0.004, "USD"), "< $0.01");
  assert.equal(money(0, "USD"), "$0");
  assert.equal(money(12_345_678, "USD"), "$12.3M");
  assert.equal(money(74_400_000_000_000, "USD"), "$74.4T");
  assert.equal(money(1461.41, "EUR"), "€1,461");
  assert.equal(money(1461.41, "GBP"), "£1,461");
  assert.equal(money(52.6, "JPY"), "¥53");
  assert.equal(money(0.4, "JPY"), "< ¥1");
  assert.equal(money(Number.NaN, "USD"), "—");
  assert.equal(money(null, "USD"), "—");
  assert.equal(money(1461.41, "EUR", "de-DE").replace(/\s/g, " "), "1.461 €");
});

test("unit prices, quantities and percentages", () => {
  assert.equal(unitPrice(3, "USD"), "$3.00");
  assert.equal(unitPrice(0.125, "USD"), "$0.125");
  assert.equal(unitPrice(450, "JPY"), "¥450");
  assert.equal(quantity(487.06), "487");
  assert.equal(quantity(7.3327, 2), "7.33");
  assert.equal(quantity(123_456.7, 2), "123,457");
  assert.equal(quantity(45_000_000), "45M");
  assert.equal(percent(0.0834), "8.3%");
  assert.equal(percent(Number.NaN), "—");
  assert.equal(currencySign("USD"), "$");
  assert.equal(currencySign("EUR"), "€");
});

/* ── the link ── */

test("an estimate survives the address", () => {
  const input = { ...SETUP, price: "3,5", currency: "EUR", hours: "487" };
  const query = toQuery(input, ",");
  assert.equal(query, "?gpu=h100_pcie&gpus=8&model=Qwen%2FQwen3.8-27B-FP8&engine=vllm&price=3.5&currency=EUR&hours=487");
  assert.deepEqual(fromQuery(new URLSearchParams(query)), {
    gpu: "h100_pcie",
    count: "8",
    model: "Qwen/Qwen3.8-27B-FP8",
    engine: "vllm",
    price: "3.5",
    currency: "EUR",
    hours: "487",
  });
});

test("the address leaves out defaults, names only when chosen and prices that do not read", () => {
  assert.equal(toQuery(EMPTY_INPUT), "");
  assert.equal(toQuery({ ...EMPTY_INPUT, gpuOther: "RTX 4090", price: "abc" }), "");
  assert.equal(toQuery({ ...EMPTY_INPUT, gpu: "other", gpuOther: "RTX 4090" }), "?gpu=other&gpu_name=RTX+4090");
});

test("the address keeps only sane values", () => {
  assert.deepEqual(
    fromQuery({ gpu: "<script>", gpus: "-3", price: "-1", currency: "XYZ", hours: "lots", model: ["a/b", "c/d"] }),
    { model: "a/b" },
  );
  assert.equal(fromQuery({ model: "m".repeat(500) }).model.length, 200);
  assert.ok(hasSetup({ model: "x" }));
  assert.ok(!hasSetup({ price: "3" }));
});

test("a request's setup links to its estimate", () => {
  const setup = {
    gpu: { model: "h100_pcie", count: 8 },
    model: { name: "Qwen/Qwen3.8-27B-FP8" },
    engine: { name: "vllm", version: "0.34.0" },
  };
  assert.equal(
    estimateHref(setup, "req_7k2m9q"),
    "/portal/estimate?gpu=h100_pcie&gpus=8&model=Qwen%2FQwen3.8-27B-FP8&engine=vllm&request=req_7k2m9q",
  );
  assert.equal(estimateHref({ ...setup, gpu: { model: "l4", count: 1 } }), "/portal/estimate?gpu=l4&model=Qwen%2FQwen3.8-27B-FP8&engine=vllm");
});

test("a setup to measure opens the request form with GPUs, model and engine, never the price", () => {
  assert.equal(
    requestHref({ ...SETUP, gpu: "l40s", count: "24", engine: "sglang", price: "1.80", currency: "EUR", hours: "487" }),
    "/portal/requests/new?gpu=l40s&gpus=24&model=Qwen%2FQwen3.8-27B-FP8&engine=sglang&from=estimate",
  );
  assert.equal(
    requestHref({ ...EMPTY_INPUT, gpu: "other", gpuOther: "RTX 4090", engine: "other", engineOther: "LMDeploy" }),
    "/portal/requests/new?gpu=other&gpu_name=RTX+4090&engine=other&engine_name=LMDeploy&from=estimate",
  );
});
