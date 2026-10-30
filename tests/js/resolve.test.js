import assert from "node:assert/strict";
import { test } from "node:test";
import { previewTags, validD } from "../../site/assets/js/lib/preview.js";
import { resolve } from "../../site/assets/js/lib/resolve.js";
import { buildIndex, search } from "../../site/assets/js/lib/search.js";

const index = { v: 1, dates: ["20261001", "20261002", "20261005", "20261006", "20261007"] };
const stocks = {
  date: "20261007",
  items: [
    ["000020", "동화약품", "KOSPI", 5200, 1.56],
    ["005930", "삼성전자", "KOSPI", 46481, -1.23],
    ["005935", "삼성전자우", "KOSPI", 40000, 0],
    ["035720", "카카오", "KOSPI", 120500, 7.59],
  ],
};
const adjust = { "035720": [["20261005", 111600, 558000]] };
const inactive = { 123450: ["사라진회사", "KOSDAQ", "20261005", 4000] };
const link = (code, date) => ({ code, date, amount: 1000000, reason: 2 });
const ctx = (extra) => ({ today: "20261008", index, stocks, adjust, inactive, ...extra });

test("결과: 체결일 종가와 최근 종가", () => {
  const r = resolve(link("005930", "20261002"), ctx({ close: { "005930": 53000 } }));
  assert.equal(r.state, "result");
  assert.equal(r.fillDate, "20261002");
  assert.equal(r.verdict, "good");
  assert.equal(r.named.name, "삼성전자");
});

test("결과: 분할 반영", () => {
  const r = resolve(link("035720", "20261001"), ctx({ close: { "035720": 558000 } }));
  assert.equal(r.factor, 0.2);
  assert.equal(r.pctHundredths, 797);
});

test("상태 순서", () => {
  assert.equal(resolve(link("005930", "20261010"), ctx({})).state, "future");
  assert.equal(resolve(link("005930", "20261009"), ctx({})).state, "pending");
  assert.equal(resolve(link("005930", "20261008"), ctx({})).state, "pending");
  assert.equal(resolve(link("005930", "20260930"), ctx({})).state, "nodata");
  assert.equal(
    resolve(link("005930", "20261003"), ctx({ index: { v: 2, dates: [] } })).state,
    "version",
  );
  assert.equal(resolve(link("999999", "20261002"), ctx({ close: {} })).state, "nofill");
  assert.equal(resolve(link("999999", "20261002"), ctx({ close: { 999999: 1 } })).state, "nostock");
  assert.equal(
    resolve(link("005930", "20261007"), ctx({ close: { "005930": 46481 } })).state,
    "filled",
  );
  const stale = { ...stocks, date: "20261006" };
  assert.equal(resolve(link("005930", "20261007"), ctx({ stocks: stale })).state, "pending");
});

test("거래가 끊긴 종목은 마지막 종가로, 마지막 날짜가 체결일이어도 결과", () => {
  const r = resolve(link("123450", "20261005"), ctx({ close: { 123450: 5000 } }));
  assert.equal(r.state, "result");
  assert.equal(r.current.inactive, true);
  assert.equal(r.pctHundredths, -2000);
});

test("검색: 맞는 방식으로만 정렬", () => {
  const idx = buildIndex(stocks.items);
  assert.deepEqual(
    search(idx, "삼성").results.map((s) => s.code),
    ["005930", "005935"],
  );
  assert.deepEqual(
    search(idx, "삼성 전자우").results.map((s) => s.code),
    ["005935"],
  );
  assert.deepEqual(
    search(idx, "0059").results.map((s) => s.code),
    ["005930", "005935"],
  );
  assert.deepEqual(search(idx, "  ").results, []);
  assert.equal(search(idx, "약품").results[0].code, "000020");
});

test("미리보기 태그", () => {
  const l = link("005930", "20261002");
  const r = resolve(l, ctx({ close: { "005930": 53000 } }));
  const t = previewTags({
    link: l,
    body: "005930.20261002.1000000.2.1",
    d: "20261007",
    resolved: r,
    today: "20261008",
  });
  assert.equal(t.title, "[가짜 매수] 삼성전자 참았더니 −12.30%, 참길 잘했어요");
  assert.match(t.description, /^가짜 매수 장난감 · 10월 7일 종가 기준/);
  assert.equal(t.url, "https://stock-stop.duckdns.org/r/005930.20261002.1000000.2.1?d=20261007");
  assert.match(t.image, /result-good\.png$/);
  const fail = previewTags({ link: null, body: "x", d: null, resolved: null, today: "20261008" });
  assert.match(fail.title, /^\[가짜 매수\]/);
  assert.equal(validD("?d=20261027"), "20261027");
  assert.equal(validD("?d=20261027&d=20261028"), null);
  assert.equal(validD("?d=20260230"), null);
});
