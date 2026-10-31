// 매달 샀다면(/m/) 해석·계산 (docs/spec/monthly.md). 브라우저와 서버가 같이 쓴다. DOM·fetch 없음.
// 시작 달부터 매달 첫 거래일 종가로 같은 금액을 소수점 단위로 샀다고 치고, 최근 종가로 평가한다.
import { adjustFactor, roundAway } from "./calc.js";
import { stockOf } from "./resolve.js";
import { mergedView } from "./whatif.js";

/** 거래일 목록에서 달마다 첫 거래일 */
export function firstTradingDays(dates) {
  const out = [];
  let month = "";
  for (const d of dates) {
    if (d.slice(0, 6) !== month) {
      month = d.slice(0, 6);
      out.push(d);
    }
  }
  return out;
}

/** today(YYYYMMDD)에서 n년 전 달(YYYYMM) */
export function monthsAgo(today, years) {
  return `${Number(today.slice(0, 4)) - years}${today.slice(4, 6)}`;
}

/**
 * @param buys [[date, price], ...] 산 날과 그날 종가
 * @returns { count, invested, value, rate, pctHundredths, diff, verdict, adjusted }
 *   value = invested + diff(원, 0에서 먼 쪽 반올림)
 */
export function computeMonthly({ amount, buys, events, refDate, current }) {
  let shares = 0; // 원주 기준이 아니라 "지금 주식 수"(조정 후)로 센다
  let adjusted = false;
  for (const [date, price] of buys) {
    const factor = adjustFactor(events, date, refDate);
    if (factor !== 1) adjusted = true;
    shares += amount / (price * factor);
  }
  const invested = amount * buys.length;
  const rate = (shares * current) / invested - 1;
  const pctHundredths = roundAway(rate * 10000);
  const diff = roundAway(invested * rate);
  let verdict = "even";
  if (pctHundredths < -50) verdict = "good";
  else if (pctHundredths > 50) verdict = "missed";
  return {
    count: buys.length,
    invested,
    value: invested + diff,
    rate,
    pctHundredths,
    diff,
    verdict,
    adjusted,
  };
}

/** 이 링크의 데이터가 과거 시세까지 필요한지 */
export function monthlyNeedsHistory(link, liveIndex) {
  return `${link.month}01` < liveIndex.dates[0];
}

/**
 * @param ctx { today, live, history, monthly } — monthly는 data/monthly/<코드>.json({ v, m: [[date, close]] }) 또는 null
 * @returns { state, ... } state: future | version | before | notyet | nostock | noprice | sameday | result
 */
export function resolveMonthly(link, ctx) {
  const { today, live, history, monthly } = ctx;
  if (link.month > today.slice(0, 6)) return { state: "future" };
  if (
    live.index.v !== 1 ||
    (history?.index && history.index.v !== 1) ||
    (monthly && monthly.v !== 1)
  ) {
    return { state: "version" };
  }
  const view = mergedView(live, history);
  const named = nameFor(link.code, live);
  if (!view.dates.length || !live.stocks) return { state: "notyet", named };
  if (link.month < view.start.slice(0, 6)) {
    return { state: "before", start: view.start, reason: view.stopReason, named };
  }
  const s = stockOf(live.stocks, link.code);
  let current;
  if (s) current = { price: s.price, date: live.stocks.date, inactive: false };
  else if (live.inactive?.[link.code]) {
    const [, , lastDate, lastClose] = live.inactive[link.code];
    current = { price: lastClose, date: lastDate, inactive: true };
  } else return { state: "nostock", named };
  if (!monthly) return { state: "notyet", named };
  const months = firstTradingDays(view.dates).filter(
    (d) => d.slice(0, 6) >= link.month && d <= current.date,
  );
  if (!months.length) return { state: "notyet", named };
  const wanted = new Set(months);
  const buys = monthly.m.filter(([d]) => wanted.has(d));
  if (!buys.length) return { state: "noprice", named };
  const skipped = months.length - buys.length;
  if (buys.length === 1 && !current.inactive && buys[0][0] === current.date) {
    return { state: "sameday", named, first: buys[0][0] };
  }
  const result = computeMonthly({
    amount: link.amount,
    buys,
    events: view.eventsOf(link.code),
    refDate: current.date,
    current: current.price,
  });
  return {
    state: "result",
    named,
    current,
    first: buys[0][0],
    last: buys[buys.length - 1][0],
    skipped,
    ...result,
  };
}

function nameFor(code, live) {
  const s = stockOf(live.stocks, code);
  if (s) return { name: s.name, market: s.market };
  const i = live.inactive?.[code];
  return i ? { name: i[0], market: i[1] } : null;
}
