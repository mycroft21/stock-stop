// 예상 거래일과 휴장 사유 (docs/spec/screens.md). 안내에만 쓰고 체결일 판정에는 쓰지 않는다.
import { addDays, weekday } from "./kst.js";

/** 주말과 holidays.json의 날짜를 뺀 날 */
export function isExpectedTradingDay(ymd, holidays) {
  const w = weekday(ymd);
  return w !== 0 && w !== 6 && !(holidays && ymd in holidays);
}

/** from 이상(inclusive) 또는 초과인 첫 예상 거래일 */
export function nextExpectedTradingDay(from, holidays, inclusive = true) {
  let d = inclusive ? from : addDays(from, 1);
  for (let i = 0; i < 60 && !isExpectedTradingDay(d, holidays); i++) d = addDays(d, 1);
  return d;
}

function monthDay(ymd) {
  return `${Number(ymd.slice(4, 6))}월 ${Number(ymd.slice(6, 8))}일`;
}

function withYear(ymd, todayYmd, text) {
  return ymd.slice(0, 4) === todayYmd.slice(0, 4) ? text : `${Number(ymd.slice(0, 4))}년 ${text}`;
}

function rangeText(start, end, todayYmd) {
  if (start === end) return withYear(start, todayYmd, monthDay(start));
  const sameMonth = start.slice(0, 6) === end.slice(0, 6);
  const tail = sameMonth ? `${Number(end.slice(6, 8))}일` : monthDay(end);
  const head = sameMonth ? monthDay(start).replace(/일$/, "") : monthDay(start);
  return withYear(start, todayYmd, `${head}~${tail}`);
}

/** from ≤ d < toExclusive인 holidays.json 날짜 → "휴장 10월 9일 한글날, …" 또는 "" */
export function holidayReason(from, toExclusive, holidays, todayYmd) {
  if (!holidays) return "";
  const days = Object.keys(holidays)
    .filter((d) => d >= from && d < toExclusive)
    .sort();
  const groups = [];
  for (const d of days) {
    const name = /^\d+월\s?\d+일$/.test(holidays[d]) ? "" : holidays[d];
    const last = groups[groups.length - 1];
    if (last && last.name === name && addDays(last.end, 1) === d) last.end = d;
    else groups.push({ start: d, end: d, name });
  }
  if (!groups.length) return "";
  const parts = groups.map((g) => {
    const when = rangeText(g.start, g.end, todayYmd);
    return g.name ? `${when} ${g.name}` : when;
  });
  return `휴장 ${parts.join(", ")}`;
}
