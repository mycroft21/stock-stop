// docs/spec/what-if.md 테스트 벡터와 계산 벡터를 그대로 쓴다. 고치지 않고 추가만 한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pctText } from "../../site/assets/js/lib/format.js";
import { parseLocation, whatIfPath } from "../../site/assets/js/lib/link.js";
import { whatIfTags, whatIfTitle } from "../../site/assets/js/lib/preview.js";
import {
  aboutAgo,
  mergedView,
  resolveWhatIf,
  selectableRange,
  WHATIF_VERDICT,
  yearsAgo,
} from "../../site/assets/js/lib/whatif.js";

const ok = (code, date, amount) => ({ kind: "whatif", link: { code, date, amount } });
const invalid = { kind: "invalid" };

const LINK_VECTORS = [
  ["/w/005930.20161031.1000000.1", "", ok("005930", "20161031", 1000000)],
  ["/w/00781K.19900101.1.1", "", ok("00781K", "19900101", 1)],
  ["/w/005930.20991231.999999999999.1", "", ok("005930", "20991231", 999999999999)],
  [
    "/w/005930.20161031.1000000.1",
    "#b=00781K.20261008.500000.0.1",
    ok("005930", "20161031", 1000000),
  ],
  ["/w/005930.20161031.1000000.2", "", invalid],
  ["/w/005930.20161031.1000000", "", invalid],
  ["/w/005930.20161031.1000000.0.1", "", invalid],
  ["/w/", "", invalid],
  ["/w/005930.20161031.1000000.1/x", "", invalid],
  ["/w/005930.20161031.1000000.1/", "", invalid],
  ["/w/005930%2E20161031.1000000.1", "", invalid],
  ["/w/00593k.20161031.1000000.1", "", invalid],
  ["/w/05930.20161031.1000000.1", "", invalid],
  ["/w/005930.19891231.1000000.1", "", invalid],
  ["/w/005930.20160230.1000000.1", "", invalid],
  ["/w/005930.20161031.01000.1", "", invalid],
  ["/w/005930.20161031.0.1", "", invalid],
  ["/w/005930.20161031.1000000000000.1", "", invalid],
  ["/W/005930.20161031.1000000.1", "", { kind: "buy" }],
];

for (const [path, hash, expected] of LINK_VECTORS) {
  test(`/w/ 벡터 ${path} ${hash}`, () => assert.deepEqual(parseLocation(path, hash), expected));
}

test("/w/ 링크 만들기", () => {
  const link = { code: "005930", date: "20161031", amount: 1000000 };
  assert.equal(whatIfPath(link), "/w/005930.20161031.1000000.1");
  assert.equal(whatIfPath(link, "20261029"), "/w/005930.20161031.1000000.1?d=20261029");
  assert.deepEqual(parseLocation(whatIfPath(link), ""), { kind: "whatif", link });
});

test("N년 전: 2월 29일", () => {
  assert.equal(yearsAgo("20280229", 1), "20270228");
  assert.equal(yearsAgo("20280229", 4), "20240229");
  assert.equal(yearsAgo("20261030", 10), "20161030");
});

test("약 N년 전", () => {
  assert.equal(aboutAgo("20261001", "20261030"), null); // 29일
  assert.equal(aboutAgo("20260930", "20261030"), "약 1개월 전"); // 30일
  assert.equal(aboutAgo("20251101", "20261031"), "약 11개월 전"); // 364일
  assert.equal(aboutAgo("20251031", "20261031"), "약 1년 전"); // 365일
  assert.equal(aboutAgo("20161031", "20261029"), "약 10년 전"); // 3650일
});

// 계산 벡터: 경계 live_first = 20261005, 기준 날짜 20261029, 금액 1,000,000
const HISTORY_DATES = ["20260901", "20260915", "20261002"];
function ctx({ fill, fillPrice, past = [], recent = [], current }) {
  const live = {
    index: { v: 1, dates: ["20261005", "20261020", "20261029"] },
    stocks: { date: "20261029", items: [["000001", "테스트", "KOSPI", current, 0]] },
    adjust: recent.length ? { "000001": recent } : {},
    inactive: {},
  };
  const history = {
    index: { v: 1, dates: HISTORY_DATES, live_first: "20261005" },
    adjust: past.length ? { "000001": past } : {},
  };
  return { today: "20261030", live, history, close: { "000001": fillPrice }, fill };
}

const CALC = [
  [
    "history 체결, 경계 날 분할",
    "20261002",
    50000,
    [["20261005", 10000, 50000]],
    [],
    11000,
    "+10.00%",
    "missed",
  ],
  [
    "history 체결, 양쪽 분할",
    "20260901",
    40000,
    [
      ["20260915", 20000, 40000],
      ["20261005", 10000, 20000],
    ],
    [["20261020", 5000, 10000]],
    4500,
    "−10.00%",
    "good",
  ],
  ["경계 날 체결", "20261005", 10000, [["20261005", 10000, 50000]], [], 10040, "+0.40%", "even"],
  [
    "끊긴 이벤트 무시",
    "20261002",
    50000,
    [
      ["20261003", 1, 2],
      ["20261005", 10000, 50000],
    ],
    [],
    9000,
    "−10.00%",
    "good",
  ],
];

for (const [name, fill, fillPrice, past, recent, current, pct, verdict] of CALC) {
  test(`계산 벡터: ${name}`, () => {
    const c = ctx({ fill, fillPrice, past, recent, current });
    const r = resolveWhatIf({ code: "000001", date: fill, amount: 1000000 }, c);
    assert.equal(r.state, "result");
    assert.equal(r.fillDate, fill);
    assert.equal(pctText(r.pctHundredths), pct);
    assert.equal(r.verdict, verdict);
  });
}

test("판정 문구", () => {
  assert.equal(WHATIF_VERDICT.missed, "부자 될 뻔");
  assert.equal(WHATIF_VERDICT.good, "거지 될 뻔");
  assert.equal(WHATIF_VERDICT.even, "샀어도 그대로였을 뻔");
});

test("상태: 미래, 시작 전(멈춤 사유), 아직 없음, 시세 없음, 종목 없음, 같은 날", () => {
  const base = ctx({ fill: "20261002", fillPrice: 50000, current: 11000 });
  const link = (date, code = "000001") => ({ code, date, amount: 1 });
  assert.equal(resolveWhatIf(link("20261030"), base).state, "future");
  const before = resolveWhatIf(link("20260831"), base);
  assert.deepEqual([before.state, before.start, before.reason], ["before", "20260901", null]);
  const stopped = {
    ...base,
    history: { ...base.history, index: { ...base.history.index, stop_reason: "no_data" } },
  };
  assert.equal(resolveWhatIf(link("20260801"), stopped).reason, "no_data");
  // 9월 1일 이전 같은 달 안은 시작(9월 1일)보다 이르지 않다 → 9월 1일 체결
  assert.equal(resolveWhatIf(link("20260901"), base).fillDate, "20260901");
  assert.equal(
    resolveWhatIf(link("20261029"), { ...base, close: { "000001": 11000 } }).state,
    "sameday",
  );
  assert.equal(resolveWhatIf(link("20261002"), { ...base, close: {} }).state, "noprice");
  assert.equal(
    resolveWhatIf(link("20261002", "999999"), { ...base, close: { 999999: 1 } }).state,
    "nostock",
  );
  const stale = {
    ...base,
    live: { ...base.live, stocks: { ...base.live.stocks, date: "20261020" } },
  };
  assert.equal(resolveWhatIf(link("20261029"), stale).state, "notyet");
});

test("과거 시세가 없으면 정기 수집 첫 날이 경계다", () => {
  const c = ctx({ fill: "20261005", fillPrice: 10000, current: 11000 });
  const v = mergedView(c.live, null);
  assert.equal(v.liveFirst, "20261005");
  assert.equal(v.start, "20261001");
  assert.equal(v.closePath("20261005"), "/data/close/20261005.json");
  const h = mergedView(c.live, c.history);
  assert.equal(h.closePath("20261002"), "/data/history/close/20261002.json");
});

test("고를 수 있는 범위", () => {
  assert.deepEqual(selectableRange({ dates: ["20261005"] }, { dates: ["20110103"] }, "20261029"), {
    start: "20110101",
    end: "20261029",
  });
  assert.deepEqual(selectableRange({ dates: ["20261005"] }, null, "20261029"), {
    start: "20261001",
    end: "20261029",
  });
});

test("미리보기·공유 문구: 밈 톤, 말머리 없음", () => {
  const c = ctx({
    fill: "20261002",
    fillPrice: 50000,
    past: [["20261005", 10000, 50000]],
    current: 11000,
  });
  const link = { code: "000001", date: "20161031", amount: 1000000 };
  const r = resolveWhatIf({ ...link, date: "20261002" }, c);
  assert.equal(whatIfTitle(link, r, "20261030"), "테스트 10년 전에 샀으면 +10.00%… 부자 될 뻔");
  const t = whatIfTags({
    link,
    body: "000001.20161031.1000000.1",
    d: "20261029",
    resolved: r,
    today: "20261030",
  });
  assert.match(t.description, /가정 계산 · 지난 결과는 앞으로를 뜻하지 않아요 · 투자 권유 아님$/);
  assert.match(t.image, /whatif-up\.png$/);
  assert.equal(t.url, "https://stock-stop.duckdns.org/w/000001.20161031.1000000.1?d=20261029");
});
