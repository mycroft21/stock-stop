// 표시 규칙 (docs/spec/result-link.md 표시 규칙, docs/spec/screens.md 표시 규칙). 음수 부호는 U+2212.
import { roundAway } from "./calc.js";
import { addDays, daysBetween, weekday } from "./kst.js";

const MINUS = "−";
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export function comma(n) {
  return String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 1000000 → "1,000,000원" */
export function won(n) {
  return `${n < 0 ? MINUS : ""}${comma(n)}원`;
}

/** 12345678 → "1,234만 5,678원", 100000000 → "1억원" */
export function wonKorean(n) {
  const units = ["", "만", "억", "조"];
  const parts = [];
  let rest = Math.abs(n);
  for (let i = 0; rest > 0; i++) {
    const chunk = rest % 10000;
    if (chunk) parts.unshift(`${comma(chunk)}${units[i]}`);
    rest = Math.floor(rest / 10000);
  }
  return `${parts.join(" ") || "0"}원`;
}

/** 표시 수익률(×100 정수) → "+7.97%" / "−3.10%" / "0.00%" */
export function pctText(hundredths) {
  const a = Math.abs(hundredths);
  const body = `${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}%`;
  if (hundredths > 0) return `+${body}`;
  if (hundredths < 0) return `${MINUS}${body}`;
  return body;
}

/** 등락률(%) → "−1.23%, 내렸어요" */
export function changeText(ratePercent) {
  const h = roundAway(ratePercent * 100);
  const word = h > 0 ? "올랐어요" : h < 0 ? "내렸어요" : "그대로예요";
  return `${pctText(h)}, ${word}`;
}

/** "10월 8일", 올해가 아니면 "2025년 10월 8일" */
export function dateText(ymd, todayYmd) {
  const md = `${Number(ymd.slice(4, 6))}월 ${Number(ymd.slice(6, 8))}일`;
  return ymd.slice(0, 4) === todayYmd.slice(0, 4) ? md : `${Number(ymd.slice(0, 4))}년 ${md}`;
}

/** 안내 날짜: "오늘", "내일", "10월 12일(월)" */
export function guideDate(ymd, todayYmd) {
  if (ymd === todayYmd) return "오늘";
  if (ymd === addDays(todayYmd, 1)) return "내일";
  return `${dateText(ymd, todayYmd)}(${WEEKDAYS[weekday(ymd)]})`;
}

/** 경과일(R3): 오늘 − 기준일 ≤ 0이면 "오늘 참음" */
export function elapsedText(baseYmd, todayYmd) {
  const n = daysBetween(baseYmd, todayYmd);
  return n <= 0 ? "오늘 참음" : `${n}일 전에 참음`;
}

const BATCHIM_TAIL = /[013678LMN]$/i;

/** 받침에 맞춰 조사를 붙인다: ("삼성전자", "을", "를") → "삼성전자를". 한글이 아니면 숫자·영문 끝소리로 정한다 */
export function withJosa(word, withBatchim, without) {
  const c = word.charCodeAt(word.length - 1);
  const hangul = c >= 0xac00 && c <= 0xd7a3;
  const batchim = hangul ? (c - 0xac00) % 28 !== 0 : BATCHIM_TAIL.test(word);
  return `${word}${batchim ? withBatchim : without}`;
}
