// data 파일 받기 (docs/spec/screens.md 데이터 받기). 받은 파일은 페이지가 열려 있는 동안 메모리에 둔다.

const TIMEOUT_MS = 10000;
const REFRESH_AFTER_MS = 5 * 60 * 1000;

const cache = { bundle: null, holidays: undefined, close: new Map(), fetchedAt: 0 };
let bundlePromise = null;

/** JSON 하나. 10초 제한, 받지 못하면 throw */
export async function fetchJson(path, noCache = false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, { signal: ctrl.signal, cache: noCache ? "no-cache" : "default" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBundle(noCache) {
  const [index, stocks, adjust, inactive] = await Promise.all(
    ["index", "stocks", "adjust", "inactive"].map((n) => fetchJson(`/data/${n}.json`, noCache)),
  );
  return { index, stocks, adjust, inactive };
}

/** 시점 묶음(index·stocks·adjust·inactive). 날짜가 어긋나면 no-cache로 한 번 더 받는다. */
export function loadBundle(noCache = false) {
  if (cache.bundle && !noCache) return Promise.resolve(cache.bundle);
  if (bundlePromise && !noCache) return bundlePromise;
  bundlePromise = (async () => {
    let b = await fetchBundle(noCache);
    if (b.stocks.date !== b.index.dates.at(-1) && !noCache) b = await fetchBundle(true);
    cache.bundle = b;
    cache.fetchedAt = Date.now();
    return b;
  })();
  bundlePromise.catch(() => {
    bundlePromise = null;
  });
  return bundlePromise;
}

export function cachedBundle() {
  return cache.bundle;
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

export function loadClose(date, noCache = false) {
  if (!noCache && cache.close.has(date)) return cache.close.get(date);
  const p = fetchJson(`/data/close/${date}.json`, noCache);
  cache.close.set(date, p);
  p.catch(() => cache.close.delete(date));
  return p;
}

/** 탭이 다시 보일 때: 5분이 지났으면 index.json을 확인하고, 날짜가 바뀌었으면 true */
export async function refreshIfStale() {
  if (!cache.bundle || Date.now() - cache.fetchedAt < REFRESH_AFTER_MS) return false;
  try {
    const index = await fetchJson("/data/index.json", true);
    cache.fetchedAt = Date.now();
    if (index.dates.join() === cache.bundle.index.dates.join()) return false;
    await loadBundle(true);
    await loadHolidays(true);
    return true;
  } catch {
    return false;
  }
}
