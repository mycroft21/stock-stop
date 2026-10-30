// 그때 샀다면(/w/) 해석·계산 (docs/spec/what-if.md). 브라우저와 서버가 같이 쓴다. DOM·fetch 없음.
import { computeResult } from "./calc.js";
import { daysBetween } from "./kst.js";
import { stockOf } from "./resolve.js";

export const WHATIF_VERDICT = {
  good: "거지 될 뻔", // 내렸다(사지 않은 쪽이 나았다)
  even: "샀어도 그대로였을 뻔",
  missed: "부자 될 뻔", // 올랐다
};

/** 오늘(KST 날짜)에서 n년 전 같은 월·일. 그해에 2월 29일이 없으면 2월 28일 */
export function yearsAgo(today, n) {
  const y = Number(today.slice(0, 4)) - n;
  let md = today.slice(4);
  if (md === "0229") {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    if (!leap) md = "0228";
  }
  return `${y}${md}`;
}

/** "약 10년 전" / "약 3개월 전" / null (고른 날 기준, KST 날짜 차이) */
export function aboutAgo(date, today) {
  const days = daysBetween(date, today);
  if (days >= 365) return `약 ${Math.floor(days / 365)}년 전`;
  if (days >= 30) return `약 ${Math.min(Math.floor(days / 30), 11)}개월 전`;
  return null;
}

/** 첫 날짜가 든 달의 1일 */
export function startOfMonth(ymd) {
  return `${ymd.slice(0, 6)}01`;
}

/**
 * 과거 시세(history)와 정기 수집(live)을 합친 보기.
 * @param live { index, stocks, adjust, inactive }
 * @param history { index, adjust } | null — adjust는 그 종목 첫 글자 조각
 */
export function mergedView(live, history) {
  const liveDates = live.index.dates;
  const hIndex = history?.index;
  const liveFirst = hIndex?.live_first ?? liveDates[0];
  const hDates = hIndex ? hIndex.dates.filter((d) => d < liveFirst) : [];
  const dates = [...hDates, ...liveDates];
  const trusted = new Set([...hDates, liveFirst]);
  return {
    dates,
    liveFirst,
    start: dates.length ? startOfMonth(dates[0]) : null,
    stopReason: hIndex?.stop_reason ?? null,
    eventsOf(code) {
      const past = (history?.adjust?.[code] ?? []).filter(
        (e) => trusted.has(e[0]) && e[0] <= liveFirst,
      );
      const recent = (live.adjust?.[code] ?? []).filter((e) => e[0] > liveFirst);
      return [...past, ...recent];
    },
    /** 종가 파일 경로 */
    closePath(date) {
      return date < liveFirst ? `/data/history/close/${date}.json` : `/data/close/${date}.json`;
    },
  };
}

/** 고른 날이 정기 수집 첫 날보다 이르면 과거 시세가 필요하다 */
export function needsHistory(link, liveIndex) {
  return link.date < liveIndex.dates[0];
}

/** 거래일 중 고른 날 이상인 첫 날 */
export function whatIfFillDate(view, date) {
  return view.dates.find((d) => d >= date) ?? null;
}

/**
 * @param ctx { today, live, history, close } — close는 체결일 종가 파일(필요할 때)
 * @returns { state, ... } state: future | version | before | notyet | noprice | nostock | sameday | result
 */
export function resolveWhatIf(link, ctx) {
  const { today, live, history, close } = ctx;
  if (link.date >= today) return { state: "future" };
  if (live.index.v !== 1 || (history?.index && history.index.v !== 1)) return { state: "version" };
  const view = mergedView(live, history);
  const named = nameFor(link.code, live);
  if (!view.dates.length) return { state: "notyet", named };
  if (link.date < view.start) {
    return { state: "before", start: view.start, reason: view.stopReason, named };
  }
  const fillDate = whatIfFillDate(view, link.date);
  if (!fillDate || !live.stocks || live.stocks.date < fillDate) return { state: "notyet", named };
  const fillPrice = close?.[link.code];
  if (fillPrice === undefined) return { state: "noprice", fillDate, named };
  const s = stockOf(live.stocks, link.code);
  let current;
  if (s) current = { price: s.price, date: live.stocks.date, inactive: false };
  else if (live.inactive?.[link.code]) {
    const [, , lastDate, lastClose] = live.inactive[link.code];
    current = { price: lastClose, date: lastDate, inactive: true };
  } else return { state: "nostock", fillDate, named };
  if (!current.inactive && current.date === fillDate) {
    return { state: "sameday", fillDate, fillPrice, named };
  }
  const result = computeResult({
    amount: link.amount,
    fillPrice,
    events: view.eventsOf(link.code),
    fillDate,
    refDate: current.date,
    current: current.price,
  });
  return { state: "result", fillDate, fillPrice, current, named, ...result };
}

function nameFor(code, live) {
  const s = stockOf(live.stocks, code);
  if (s) return { name: s.name, market: s.market };
  const i = live.inactive?.[code];
  return i ? { name: i[0], market: i[1] } : null;
}

/** 사는 화면: 고를 수 있는 범위 [start, end] */
export function selectableRange(liveIndex, historyIndex, stocksDate) {
  const first = historyIndex?.dates?.[0] ?? liveIndex?.dates?.[0] ?? stocksDate;
  return { start: first ? startOfMonth(first) : null, end: stocksDate };
}
