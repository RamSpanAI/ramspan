// Unit tests for the Savings page's arithmetic and link. Run with `npm test` (node --test; Node reads the .ts module directly).
import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_INPUT,
  HOURS_24_7,
  currencySign,
  estimate,
  estimateHref,
  fromQuery,
  hasSetup,
  hoursFor,
  lessTime,
  money,
  numbers,
  parseAmount,
  parseWhole,
  problems,
  quantity,
  requestHref,
  savedShare,
  sharePct,
  targetOf,
  toQuery,
  unitPrice,
} from "./estimate.ts";

const SETUP = { ...EMPTY_INPUT, gpu: "h100_pcie", count: "8", model: "Qwen/Qwen3.8-27B-FP8", engine: "vllm", target: "25" };
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

/* ── arithmetic ── */

test("the worked example: 8 GPUs at $3 an hour, 24/7, at a +25% target", () => {
  const e = estimate({ gain: 0.25, gpus: 8, hours: HOURS_24_7, price: 3 });
  assert.equal(e.gpuHours, 5840);
  assert.equal(e.costMonth, 17_520);
  close(e.share, 0.2);
  close(e.savingMonth, 3504);
  close(e.savingYear, 42_048);
  assert.equal(money(e.costMonth, "USD"), "$17,520");
  assert.equal(money(e.savingMonth, "USD"), "$3,504");
  assert.equal(money(e.savingYear, "USD"), "$42,048");
  assert.equal(sharePct(e.share), "20%");
  assert.equal(quantity(e.gpusNeeded, 2), "6.40");
  assert.equal(quantity(e.gpuHoursSaved), "1,168");
});

test("from the inputs: the target is the gain", () => {
  const n = numbers({ ...SETUP, price: "3" });
  assert.deepEqual(n, { gain: 0.25, gpus: 8, hours: 730, price: 3 });
  close(estimate(n).savingMonth, 3504);
});

test("less GPU time for a target, as a sentence shows it", () => {
  assert.equal(lessTime(25), "20%");
  assert.equal(lessTime(10), "9.1%");
  assert.equal(lessTime(50), "33.3%");
  assert.equal(lessTime(100), "50%");
  assert.equal(lessTime(300), "75%");
});

test("without a price the estimate keeps the GPU time and leaves money empty", () => {
  const e = estimate({ gain: 0.25, gpus: 2, hours: 730, price: null });
  assert.equal(e.costMonth, null);
  assert.equal(e.savingMonth, null);
  assert.equal(e.savingYear, null);
  close(e.gpuHoursSaved, 292);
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

test("problems name what to fix; an empty price or target is fine", () => {
  assert.deepEqual(problems(SETUP), {});
  assert.deepEqual(problems({ ...SETUP, price: "" }), {});
  assert.deepEqual(problems({ ...SETUP, target: "" }), {});
  assert.match(problems({ ...SETUP, target: "4" }).target, /5 to 300/);
  assert.match(problems({ ...SETUP, target: "301" }).target, /5 to 300/);
  assert.match(problems({ ...SETUP, target: "2x" }).target, /5 to 300/);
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

test("numbers are ready only with a target and without problems", () => {
  assert.deepEqual(numbers({ ...SETUP, price: "3,50" }, ","), { gain: 0.25, gpus: 8, hours: 730, price: 3.5 });
  assert.deepEqual(numbers({ ...SETUP, price: "" }), { gain: 0.25, gpus: 8, hours: 730, price: null });
  assert.equal(numbers({ ...SETUP, count: "0" }), null);
  assert.equal(numbers({ ...SETUP, price: "x" }), null);
  assert.equal(numbers({ ...SETUP, target: "" }), null);
  assert.equal(numbers({ ...SETUP, target: "400" }), null);
  // the setup itself is not needed for the numbers
  assert.deepEqual(numbers({ ...EMPTY_INPUT, count: "8", target: "25" }), { gain: 0.25, gpus: 8, hours: 730, price: null });
});

test("the target reads as a whole percent from 5 to 300", () => {
  assert.equal(targetOf({ ...EMPTY_INPUT, target: "25" }), 25);
  assert.equal(targetOf({ ...EMPTY_INPUT, target: "5" }), 5);
  assert.equal(targetOf({ ...EMPTY_INPUT, target: "300" }), 300);
  assert.equal(targetOf({ ...EMPTY_INPUT, target: "" }), null);
  assert.equal(targetOf({ ...EMPTY_INPUT, target: "4" }), null);
  assert.equal(targetOf({ ...EMPTY_INPUT, target: "301" }), null);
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
  assert.equal(sharePct(0.0834), "8.3%");
  assert.equal(sharePct(0.8), "80%");
  assert.equal(sharePct(1 / 1.1), "90.9%");
  assert.equal(currencySign("USD"), "$");
  assert.equal(currencySign("EUR"), "€");
});

/* ── the link ── */

test("the inputs survive the address, the target included", () => {
  const input = { ...SETUP, price: "3,5", currency: "EUR", hours: "487" };
  const query = toQuery(input, ",");
  assert.equal(
    query,
    "?gpu=h100_pcie&gpus=8&model=Qwen%2FQwen3.8-27B-FP8&engine=vllm&price=3.5&currency=EUR&hours=487&target=25",
  );
  assert.deepEqual(fromQuery(new URLSearchParams(query)), {
    gpu: "h100_pcie",
    count: "8",
    model: "Qwen/Qwen3.8-27B-FP8",
    engine: "vllm",
    price: "3.5",
    currency: "EUR",
    hours: "487",
    target: "25",
  });
});

test("the address leaves out defaults, names only when chosen and prices that do not read", () => {
  assert.equal(toQuery(EMPTY_INPUT), "");
  assert.equal(toQuery({ ...EMPTY_INPUT, gpuOther: "RTX 4090", price: "abc" }), "");
  assert.equal(toQuery({ ...EMPTY_INPUT, gpu: "other", gpuOther: "RTX 4090" }), "?gpu=other&gpu_name=RTX+4090");
});

test("the address keeps only sane values", () => {
  assert.deepEqual(
    fromQuery({
      gpu: "<script>",
      gpus: "-3",
      price: "-1",
      currency: "XYZ",
      hours: "lots",
      target: "25%",
      model: ["a/b", "c/d"],
    }),
    { model: "a/b" },
  );
  assert.equal(fromQuery({ model: "m".repeat(500) }).model.length, 200);
  assert.ok(hasSetup({ model: "x" }));
  assert.ok(!hasSetup({ price: "3" }));
});

test("a request's setup and target link to the Savings page", () => {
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
  assert.equal(
    estimateHref(setup, "req_7k2m9q", 25),
    "/portal/estimate?gpu=h100_pcie&gpus=8&model=Qwen%2FQwen3.8-27B-FP8&engine=vllm&target=25&request=req_7k2m9q",
  );
});

test("the request form opens with GPUs, model, engine and target, never the price", () => {
  assert.equal(
    requestHref({ ...SETUP, gpu: "l40s", count: "24", engine: "sglang", price: "1.80", currency: "EUR", hours: "487" }),
    "/portal/requests/new?gpu=l40s&gpus=24&model=Qwen%2FQwen3.8-27B-FP8&engine=sglang&target=25&from=estimate",
  );
  assert.equal(
    requestHref({ ...EMPTY_INPUT, gpu: "other", gpuOther: "RTX 4090", engine: "other", engineOther: "LMDeploy" }),
    "/portal/requests/new?gpu=other&gpu_name=RTX+4090&engine=other&engine_name=LMDeploy&from=estimate",
  );
});
