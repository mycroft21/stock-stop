// docs/spec/monthly.md 테스트 벡터와 계산 벡터를 그대로 쓴다. 고치지 않고 추가만 한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pctText } from "../../site/assets/js/lib/format.js";
import { monthlyPath, parseLocation } from "../../site/assets/js/lib/link.js";
import {
  computeMonthly,
  firstTradingDays,
  monthsAgo,
  resolveMonthly,
} from "../../site/assets/js/lib/monthly.js";

const ok = (code, month, amount) => ({ kind: "monthly", link: { code, month, amount } });
const invalid = { kind: "invalid" };

const LINK_VECTORS = [
  ["/m/005930.202001.300000.1", ok("005930", "202001", 300000)],
  ["/m/00781K.199001.1.1", ok("00781K", "199001", 1)],
  ["/m/005930.209912.999999999999.1", ok("005930", "209912", 999999999999)],
  ["/m/005930.202013.300000.1", invalid],
  ["/m/005930.202000.300000.1", invalid],
  ["/m/005930.198912.300000.1", invalid],
  ["/m/005930.20200101.300000.1", invalid],
  ["/m/005930.202001.300000.2", invalid],
  ["/m/005930.202001.0.1", invalid],
  ["/m/005930.202001.0300000.1", invalid],
  ["/m/005930.202001.300000.1/", invalid],
  ["/m/", invalid],
  ["/M/005930.202001.300000.1", { kind: "buy" }],
];

for (const [path, expected] of LINK_VECTORS) {
  test(`/m/ 벡터 ${path}`, () => assert.deepEqual(parseLocation(path, ""), expected));
}

test("/m/ 링크 만들기", () => {
  const link = { code: "005930", month: "202001", amount: 300000 };
  assert.equal(monthlyPath(link), "/m/005930.202001.300000.1");
  assert.equal(monthlyPath(link, "20261029"), "/m/005930.202001.300000.1?d=20261029");
  assert.deepEqual(parseLocation(monthlyPath(link), ""), { kind: "monthly", link });
});

test("달마다 첫 거래일, N년 전 달", () => {
  assert.deepEqual(firstTradingDays(["20260105", "20260106", "20260202", "20260302", "20260303"]), [
    "20260105",
    "20260202",
    "20260302",
  ]);
  assert.equal(monthsAgo("20261031", 3), "202310");
});

// 계산 벡터: 월 금액 100,000
const CALC = [
  [
    "조정 없음",
    [
      ["20260105", 10000],
      ["20260202", 12500],
      ["20260302", 8000],
    ],
    [],
    10000,
    "+1.67%",
    5000,
    "missed",
  ],
  [
    "5:1 분할 뒤",
    [
      ["20260105", 50000],
      ["20260202", 10000],
    ],
    [["20260120", 10000, 50000]],
    11000,
    "+10.00%",
    20000,
    "missed",
  ],
  ["본전", [["20260105", 10000]], [], 10040, "+0.40%", 400, "even"],
  [
    "내림",
    [
      ["20260105", 10000],
      ["20260202", 10000],
    ],
    [],
    9000,
    "−10.00%",
    -20000,
    "good",
  ],
];

for (const [name, buys, events, current, pct, diff, verdict] of CALC) {
  test(`계산 벡터: ${name}`, () => {
    const r = computeMonthly({ amount: 100000, buys, events, refDate: "20260310", current });
    assert.equal(pctText(r.pctHundredths), pct);
    assert.equal(r.diff, diff);
    assert.equal(r.value, r.invested + diff);
    assert.equal(r.verdict, verdict);
    assert.equal(r.count, buys.length);
  });
}

function ctx({ monthly, current = 10000, history = null, today = "20260311" }) {
  return {
    today,
    live: {
      index: { v: 1, dates: ["20260105", "20260106", "20260202", "20260302", "20260310"] },
      stocks: { date: "20260310", items: [["000001", "테스트", "KOSPI", current, 0]] },
      adjust: {},
      inactive: {},
    },
    history,
    monthly,
  };
}

test("상태와 건너뛴 달", () => {
  const link = (month, code = "000001") => ({ code, month, amount: 100000 });
  const m = {
    v: 1,
    m: [
      ["20260105", 10000],
      ["20260302", 8000],
    ],
  };
  assert.equal(resolveMonthly(link("202604"), ctx({ monthly: m })).state, "future");
  assert.equal(resolveMonthly(link("202512"), ctx({ monthly: m })).state, "before");
  assert.equal(resolveMonthly(link("202601", "999999"), ctx({ monthly: m })).state, "nostock");
  assert.equal(resolveMonthly(link("202601"), ctx({ monthly: null })).state, "notyet");
  assert.equal(resolveMonthly(link("202601"), ctx({ monthly: { v: 2, m: [] } })).state, "version");
  const r = resolveMonthly(link("202601"), ctx({ monthly: m }));
  assert.deepEqual(
    [r.state, r.count, r.skipped, r.first, r.last],
    ["result", 2, 1, "20260105", "20260302"],
  );
  assert.equal(
    resolveMonthly(link("202602"), ctx({ monthly: { v: 1, m: [["20260105", 1]] } })).state,
    "noprice",
  );
  const same = ctx({ monthly: { v: 1, m: [["20260302", 8000]] }, today: "20260303" });
  same.live.stocks.date = "20260302";
  same.live.index.dates = ["20260302"];
  assert.equal(resolveMonthly(link("202603"), same).state, "sameday");
});
