// 체결 안내 문구 (docs/spec/screens.md 체결 안내, 영수증, 체결 완료).
import { guideDate } from "./format.js";
import { baseDate, CUTOFF_MINUTES, kstParts } from "./kst.js";
import { filledResultDay, receiptGuide } from "./resolve.js";
import { holidayReason, isExpectedTradingDay, nextExpectedTradingDay } from "./trading.js";

const LATE = "시세 자료가 늦어지고 있어요. 조금 뒤에 다시 열어 주세요.";

/** "오늘"·"내일"에는 조사 "에"를 붙이지 않는다 */
function when(ymd, today) {
  const d = guideDate(ymd, today);
  return d === "오늘" || d === "내일" ? d : `${d}에`;
}

/** 사는 화면의 체결 안내 → { text, base, e } */
export function buyGuide(now, holidays) {
  const { ymd: today, minutes } = kstParts(now);
  const base = baseDate(now);
  const e = nextExpectedTradingDay(base, holidays);
  const reasons = [];
  if (minutes >= CUTOFF_MINUTES && isExpectedTradingDay(today, holidays)) {
    reasons.push("15시 30분이 지났어요");
  }
  const h = holidayReason(today, e, holidays, today);
  if (h) reasons.push(h);
  const text = `${guideDate(e, today)} 종가로 체결돼요${reasons.length ? ` — ${reasons.join(", ")}` : ""}`;
  return { text, base, e };
}

/** 영수증(체결 대기) 안내 → { fillLine, whenLine } */
export function receiptLines(link, fillDate, holidays, today, cutoffChanged) {
  const { e, p1, p2 } = receiptGuide(link, fillDate, holidays);
  const reasons = [];
  if (cutoffChanged) reasons.push("15시 30분이 지나서 바뀌었어요");
  const h = holidayReason(link.date, e, holidays, today);
  if (h) reasons.push(h);
  const fillLine = `${guideDate(e, today)} 종가로 체결돼요${reasons.length ? ` — ${reasons.join(", ")}` : ""}`;
  const whenLine =
    p1 < today
      ? LATE
      : `체결가는 빠르면 ${when(p1, today)}, 결과는 빠르면 ${when(p2, today)} 나와요.`;
  return { fillLine, whenLine };
}

/** 체결 완료 안내 */
export function filledLine(fillDate, holidays, today) {
  const day = filledResultDay(fillDate, holidays);
  return day < today ? LATE : `결과는 빠르면 ${when(day, today)} 나와요.`;
}
