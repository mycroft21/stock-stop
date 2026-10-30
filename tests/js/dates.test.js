import assert from "node:assert/strict";
import { test } from "node:test";
import { changeText, guideDate, wonKorean } from "../../site/assets/js/lib/format.js";
import { buyGuide } from "../../site/assets/js/lib/guide.js";
import { baseDate, kstParts, msUntilNextBoundary } from "../../site/assets/js/lib/kst.js";
import { holidayReason } from "../../site/assets/js/lib/trading.js";

// 실제 holidays.json의 일부
const HOLIDAYS = {
  20260924: "추석",
  20260925: "추석",
  20261005: "대체공휴일(개천절)",
  20261009: "한글날",
  20261231: "연말 휴장일",
  20270101: "1월1일",
  20270208: "설날",
  20270209: "대체공휴일(설날)",
};

const kst = (iso) => new Date(`${iso}+09:00`);

test("기준일: 기기 시간대와 무관하게 KST 15:30 전이면 그날", () => {
  assert.equal(baseDate(kst("2026-10-08T15:29:59")), "20261008");
  assert.equal(baseDate(kst("2026-10-08T15:30:00")), "20261009");
  assert.equal(baseDate(kst("2026-10-10T11:00:00")), "20261010");
  assert.equal(kstParts(new Date("2026-10-08T15:00:00Z")).ymd, "20261009");
});

const BUY_VECTORS = [
  ["2026-10-28T10:00:00", "오늘 종가로 체결돼요"],
  ["2026-10-28T16:00:00", "내일 종가로 체결돼요 — 15시 30분이 지났어요"],
  [
    "2026-10-08T15:30:00",
    "10월 12일(월) 종가로 체결돼요 — 15시 30분이 지났어요, 휴장 10월 9일 한글날",
  ],
  ["2026-10-09T16:00:00", "10월 12일(월) 종가로 체결돼요 — 휴장 10월 9일 한글날"],
  ["2026-10-10T11:00:00", "10월 12일(월) 종가로 체결돼요"],
  ["2026-10-10T16:00:00", "10월 12일(월) 종가로 체결돼요"],
];

for (const [iso, text] of BUY_VECTORS) {
  test(`체결 안내 ${iso}`, () => {
    assert.equal(buyGuide(kst(iso), HOLIDAYS).text, text);
  });
}

test("휴장 사유: 합치기와 이름 정규화", () => {
  assert.equal(
    holidayReason("20260924", "20260928", HOLIDAYS, "20260920"),
    "휴장 9월 24~25일 추석",
  );
  assert.equal(
    holidayReason("20261231", "20270104", HOLIDAYS, "20261230"),
    "휴장 12월 31일 연말 휴장일, 2027년 1월 1일",
  );
  assert.equal(
    holidayReason("20270208", "20270210", HOLIDAYS, "20270205"),
    "휴장 2월 8일 설날, 2월 9일 대체공휴일(설날)",
  );
  assert.equal(holidayReason("20261010", "20261012", HOLIDAYS, "20261010"), "");
  assert.equal(holidayReason("20261009", "20261012", null, "20261009"), "");
});

test("안내 날짜와 금액 표시", () => {
  assert.equal(guideDate("20261012", "20261008"), "10월 12일(월)");
  assert.equal(guideDate("20270104", "20261230"), "2027년 1월 4일(월)");
  assert.equal(wonKorean(1000000), "100만원");
  assert.equal(wonKorean(12345678), "1,234만 5,678원");
  assert.equal(wonKorean(100000000), "1억원");
  assert.equal(changeText(-1.23), "−1.23%, 내렸어요");
  assert.equal(changeText(0), "0.00%, 그대로예요");
  assert.equal(changeText(1.2), "+1.20%, 올랐어요");
});

test("다음 경계(15:30, 00:00)까지 남은 시간", () => {
  assert.equal(msUntilNextBoundary(kst("2026-10-08T15:29:00")), 60000);
  assert.equal(msUntilNextBoundary(kst("2026-10-08T23:59:30")), 30000);
});
