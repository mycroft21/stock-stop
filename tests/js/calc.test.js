// docs/spec/result-link.md 계산 벡터를 그대로 쓴다. 벡터는 고치지 않고 추가만 한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { computeResult, roundAway } from "../../site/assets/js/lib/calc.js";
import { pctText } from "../../site/assets/js/lib/format.js";

const FILL = "20261001";
const REF = "20261008";

const VECTORS = [
  ["상승 경계 안", 1000000, 10000, [], 10050, "+0.50%", 5000, "even"],
  ["상승 경계 밖", 1000000, 10000, [], 10051, "+0.51%", 5100, "missed"],
  ["하락 경계 안", 1000000, 10000, [], 9950, "−0.50%", -5000, "even"],
  ["하락 경계 밖", 1000000, 10000, [], 9949, "−0.51%", -5100, "good"],
  ["분할 1회", 1000000, 558000, [["20261005", 111600, 558000]], 120500, "+7.97%", 79749, "missed"],
  [
    "분할 2회 + 범위 밖 이벤트",
    1000000,
    30000,
    [
      ["20261001", 1000, 2000],
      ["20261002", 15000, 30000],
      ["20261006", 5100, 10200],
      ["20261009", 1000, 2000],
    ],
    7200,
    "−4.00%",
    -40000,
    "good",
  ],
];

for (const [name, amount, fillPrice, events, current, pct, diff, verdict] of VECTORS) {
  test(`계산 벡터: ${name}`, () => {
    const r = computeResult({ amount, fillPrice, events, fillDate: FILL, refDate: REF, current });
    assert.equal(pctText(r.pctHundredths), pct);
    assert.equal(r.diff, diff);
    assert.equal(r.verdict, verdict);
  });
}

test("카카오 계산 예: 조정 체결가 112,000, +7.59%, 75,893원", () => {
  const r = computeResult({
    amount: 1000000,
    fillPrice: 558000,
    events: [["20210415", 112000, 558000]],
    fillDate: "20210409",
    refDate: "20210415",
    current: 120500,
  });
  assert.equal(roundAway(r.adjustedFill), 112000);
  assert.equal(pctText(r.pctHundredths), "+7.59%");
  assert.equal(r.diff, 75893);
});

test("목록에서 빠진 종목: 5,000 → 4,000은 −20.00%", () => {
  const r = computeResult({
    amount: 1000000,
    fillPrice: 5000,
    events: [],
    fillDate: FILL,
    refDate: REF,
    current: 4000,
  });
  assert.equal(pctText(r.pctHundredths), "−20.00%");
});

test("반올림은 0에서 먼 쪽", () => {
  assert.equal(roundAway(-2.5), -3);
  assert.equal(roundAway(2.5), 3);
  assert.equal(roundAway(-2.4), -2);
  assert.equal(Object.is(roundAway(0), 0), true);
});
