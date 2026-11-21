// data 파일 받기 (docs/spec/screens.md 데이터 받기). 받은 파일은 페이지가 열려 있는 동안 메모리에 둔다.

const TIMEOUT_MS = 10000;
const REFRESH_AFTER_MS = 5 * 60 * 1000;
const BUNDLE = ["index", "stocks", "adjust", "inactive"];

const cache = { bundle: null, holidays: undefined, fetchedAt: 0 };
const files = new Map(); // 이름 → promise (같은 파일을 동시에 두 번 받지 않는다)
const closes = new Map();

const last = (arr) => arr[arr.length - 1];

/** JSON 하나. 10초 제한, 받지 못하면 throw */
export async function fetchJson(path, noCache = false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      signal: ctrl.signal,
      cache: noCache ? "no-cache" : "default",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function getFile(name, noCache) {
  if (!noCache && files.has(name)) return files.get(name);
  const p = fetchJson(`/data/${name}.json`, noCache);
  files.set(name, p);
  p.catch(() => {
    if (files.get(name) === p) files.delete(name);
  });
  return p;
}

function fetchBundle(noCache) {
  return Promise.all(BUNDLE.map((n) => getFile(n, noCache))).then(
    ([index, stocks, adjust, inactive]) => ({ index, stocks, adjust, inactive }),
  );
}

/** 시점 묶음(index·stocks·adjust·inactive). 날짜가 어긋나면 no-cache로 한 번 더 받고, 그래도 안 되면 받은 그대로 쓴다. */
export async function loadBundle(noCache = false) {
  if (cache.bundle && !noCache) return cache.bundle;
  let b = await fetchBundle(noCache);
  const dates = b.index?.v === 1 && Array.isArray(b.index.dates) ? b.index.dates : null;
  if (!noCache && dates && b.stocks.date !== last(dates)) {
    try {
      b = await fetchBundle(true);
    } catch {
      // 처음 받은 묶음을 그대로 쓴다
    }
  }
  cache.bundle = b;
  cache.fetchedAt = Date.now();
  return b;
}

export function cachedBundle() {
  return cache.bundle;
}

/** 종목명만 필요할 때(체결 대기가 확실한 영수증). index.json을 기다리지 않는다. */
export function loadStocks() {
  return cache.bundle ? Promise.resolve(cache.bundle.stocks) : getFile("stocks", false);
}

/** holidays.json은 선택 파일. 받지 못하면 null(주말만 건너뛴다). */
export async function loadHolidays(noCache = false) {
  if (cache.holidays !== undefined && !noCache) return cache.holidays;
  try {
    cache.holidays = await fetchJson("/data/holidays.json", noCache);
  } catch {
    cache.holidays = null;
  }
  return cache.holidays;
}

export function cachedHolidays() {
  return cache.holidays;
}

export function loadClose(date, noCache = false) {
  if (!noCache && closes.has(date)) return closes.get(date);
  const p = fetchJson(`/data/close/${date}.json`, noCache);
  closes.set(date, p);
  p.catch(() => {
    if (closes.get(date) === p) closes.delete(date);
  });
  return p;
}

/** 탭이 다시 보일 때: 5분이 지났으면 index.json을 확인하고, 날짜가 바뀌었으면 true */
export async function refreshIfStale() {
  if (!cache.bundle || Date.now() - cache.fetchedAt < REFRESH_AFTER_MS) return false;
  try {
    const index = await fetchJson("/data/index.json", true);
    cache.fetchedAt = Date.now();
    if (String(index.dates) === String(cache.bundle.index.dates)) return false;
    await loadBundle(true);
    await loadHolidays(true);
    return true;
  } catch {
    return false;
  }
}

/** promise를 ms까지만 기다리고, 넘으면 fallback */
export function within(promise, ms, fallback = null) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}

/** 404면 null, 그 밖의 실패는 throw */
async function fetchJsonOrNull(path, noCache) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, { signal: ctrl.signal, cache: noCache ? "no-cache" : "default" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const historyFiles = new Map();

/** 과거 시세 파일(그때 샀다면). 백필 중 index와 adjust가 어긋나지 않게 늘 재검증(no-cache)한다. 없으면 null. */
export function loadHistoryFile(name) {
  if (historyFiles.has(name)) return historyFiles.get(name);
  const p = fetchJsonOrNull(`/data/history/${name}`, true);
  historyFiles.set(name, p);
  p.catch(() => historyFiles.delete(name));
  return p;
}

/** 경로로 종가 파일(정기·과거) */
export function loadClosePath(path, noCache = false) {
  const m = /^\/data\/close\/(\d{8})\.json$/.exec(path);
  if (m) return loadClose(m[1], noCache);
  return loadHistoryFile(path.replace("/data/history/", ""));
}

/** 매달 샀다면: 종목 하나의 월초 종가(data/monthly/<코드>.json). 없으면 null */
export function loadMonthly(code, noCache = false) {
  return fetchJsonOrNull(`/data/monthly/${code}.json`, noCache);
}
