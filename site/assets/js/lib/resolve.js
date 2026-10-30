// 결과 링크 → 화면 상태 (docs/spec/result-link.md 결과 해석, docs/spec/screens.md 결과 화면 상태).
// 브라우저와 서버(미리보기)가 같이 쓴다. DOM·fetch를 쓰지 않는다.
import { computeResult } from "./calc.js";
import { addDays } from "./kst.js";
import { nextExpectedTradingDay } from "./trading.js";

/** index.json의 거래일 중 기준일 이상인 첫 날짜, 없으면 null */
export function fillDateOf(index, baseYmd) {
  return index.dates.find((d) => d >= baseYmd) ?? null;
}

/** 링크만으로 체결 대기가 확실한가(기준일 ≥ 오늘). 그날 시세는 다음 영업일에야 공개된다. */
export function isCertainlyPending(link, today) {
  return link.date >= today;
}

/** stocks.json 항목 → { name, market, price, rate } */
function findStock(stocks, code) {
  const items = stocks?.items ?? [];
  let lo = 0;
  let hi = items.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = items[mid][0];
    if (c === code) {
      const [, name, market, price, rate] = items[mid];
      return { name, market, price, rate };
    }
    if (c < code) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

export function stockOf(stocks, code) {
  return findStock(stocks, code);
}

/** 종목명·시장: stocks.json, 없으면 inactive.json */
export function nameOf(code, stocks, inactive) {
  const s = findStock(stocks, code);
  if (s) return { name: s.name, market: s.market };
  const i = inactive?.[code];
  if (i) return { name: i[0], market: i[1] };
  return null;
}

/**
 * @param link 해석한 링크
 * @param ctx { today, index, stocks, adjust, inactive, close } — close는 체결일 파일(필요할 때만)
 * @returns { state, ... } state: future | pending | version | nodata | nofill | nostock | filled | result
 */
export function resolve(link, ctx) {
  const { today, index, stocks, adjust, inactive, close } = ctx;
  const named = nameOf(link.code, stocks, inactive);
  if (link.date > addDays(today, 1)) return { state: "future" };
  if (isCertainlyPending(link, today)) return { state: "pending", fillDate: null, named };
  if (index.v !== 1) return { state: "version" };
  if (!index.dates.length || link.date < index.dates[0]) return { state: "nodata" };
  const fillDate = fillDateOf(index, link.date);
  if (!fillDate) return { state: "pending", fillDate: null, named };
  if (!stocks || stocks.date < fillDate) return { state: "pending", fillDate, named };
  const fillPrice = close?.[link.code];
  if (fillPrice === undefined) return { state: "nofill", fillDate, named };

  const live = findStock(stocks, link.code);
  let current;
  if (live) current = { price: live.price, date: stocks.date, inactive: false };
  else if (inactive?.[link.code]) {
    const [, , lastDate, lastClose] = inactive[link.code];
    current = { price: lastClose, date: lastDate, inactive: true };
  } else return { state: "nostock", fillDate, named };

  if (!current.inactive && current.date === fillDate) {
    return { state: "filled", fillDate, fillPrice, named };
  }
  const result = computeResult({
    amount: link.amount,
    fillPrice,
    events: adjust?.[link.code],
    fillDate,
    refDate: current.date,
    current: current.price,
  });
  return { state: "result", fillDate, fillPrice, current, named, ...result };
}

/**
 * 영수증·체결 완료 안내 날짜.
 * receipt: E(체결일 또는 예상 체결일), 휴장 사유, P1(체결가 공개), P2(첫 결과)
 */
export function receiptGuide(link, fillDate, holidays) {
  const e = fillDate ?? nextExpectedTradingDay(link.date, holidays);
  const p1 = nextExpectedTradingDay(e, holidays, false);
  const p2 = nextExpectedTradingDay(p1, holidays, false);
  return { e, p1, p2 };
}

/** 체결 완료: 결과가 나오는 날 = 체결일 다음 예상 거래일의 다음 예상 거래일 */
export function filledResultDay(fillDate, holidays) {
  const next = nextExpectedTradingDay(fillDate, holidays, false);
  return nextExpectedTradingDay(next, holidays, false);
}
