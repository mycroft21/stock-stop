// 한국 시간(KST, UTC+9, 서머타임 없음) 날짜 계산. 기기 시간대와 무관하게 이 파일만 시간대를 다룬다.
// 날짜는 "YYYYMMDD" 문자열로 다룬다.

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad(n, width = 2) {
  return String(n).padStart(width, "0");
}

/** Date(또는 ms) → { ymd: "YYYYMMDD", minutes: 0~1439 } (KST) */
export function kstParts(now) {
  const ms = typeof now === "number" ? now : now.getTime();
  const k = new Date(ms + KST_OFFSET_MS);
  const ymd = `${k.getUTCFullYear()}${pad(k.getUTCMonth() + 1)}${pad(k.getUTCDate())}`;
  return { ymd, minutes: k.getUTCHours() * 60 + k.getUTCMinutes() };
}

export function kstToday(now) {
  return kstParts(now).ymd;
}

function toUtcMs(ymd) {
  return Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
}

function fromUtcMs(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

/** 실제로 있는 날짜인지 */
export function isRealDate(ymd) {
  if (!/^\d{8}$/.test(ymd)) return false;
  return fromUtcMs(toUtcMs(ymd)) === ymd;
}

export function addDays(ymd, n) {
  return fromUtcMs(toUtcMs(ymd) + n * DAY_MS);
}

/** b − a (일) */
export function daysBetween(a, b) {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

/** 0=일 … 6=토 */
export function weekday(ymd) {
  return new Date(toUtcMs(ymd)).getUTCDay();
}

/** 15:30(KST) 전이면 오늘, 이후면 내일 (result-link.md 기준일 규칙) */
export const CUTOFF_MINUTES = 15 * 60 + 30;

export function baseDate(now) {
  const { ymd, minutes } = kstParts(now);
  return minutes < CUTOFF_MINUTES ? ymd : addDays(ymd, 1);
}

/** 다음 KST 15:30 또는 00:00까지 남은 ms (안내 문구 다시 계산용) */
export function msUntilNextBoundary(now) {
  const t = typeof now === "number" ? now : now.getTime();
  const { minutes } = kstParts(t);
  const msIntoMinute = (t + KST_OFFSET_MS) % 60000;
  const target = minutes < CUTOFF_MINUTES ? CUTOFF_MINUTES : 24 * 60;
  return (target - minutes) * 60000 - msIntoMinute;
}
