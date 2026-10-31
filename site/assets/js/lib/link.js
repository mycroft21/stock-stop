// 결과 링크 해석·생성 (docs/spec/result-link.md). 링크는 이 파일에서만 다룬다.
import { isRealDate } from "./kst.js";

export const ORIGIN = "https://stock-stop.duckdns.org";
export const SERVICE_NAME = "가짜 매수"; // 서비스 이름 미정(CLAUDE.md "아직 정하지 않은 것")

/** 이유 번호 → 문구. 순서·뜻을 바꾸지 않는다(추가만). */
export const REASONS = [
  "",
  "많이 올라서",
  "뉴스 보고",
  "남들이 사서",
  "떨어져서 싸 보여서",
  "그냥 끌려서",
];

const BODY_RE = /^([0-9A-Z]{6})\.(\d{8})\.([1-9][0-9]{0,11})\.([0-5])\.(1)$/;

/** 본문 "<코드>.<기준일>.<금액>.<이유>.<v>" → 링크 또는 null */
export function parseBody(body) {
  const m = BODY_RE.exec(body);
  if (!m) return null;
  const [, code, date, amount, reason] = m;
  if (!isRealDate(date) || date < "20200101" || date > "20991231") return null;
  return { code, date, amount: Number(amount), reason: Number(reason) };
}

const WHATIF_RE = /^([0-9A-Z]{6})\.(\d{8})\.([1-9][0-9]{0,11})\.(1)$/;

/** 그때 샀다면 본문 "<코드>.<날짜>.<금액>.<v>" → 링크 또는 null (docs/spec/what-if.md) */
export function parseWhatIfBody(body) {
  const m = WHATIF_RE.exec(body);
  if (!m) return null;
  const [, code, date, amount] = m;
  if (!isRealDate(date) || date < "19900101" || date > "20991231") return null;
  return { code, date, amount: Number(amount) };
}

export function whatIfPath(link, d) {
  return `/w/${link.code}.${link.date}.${link.amount}.1${d ? `?d=${d}` : ""}`;
}

export function whatIfUrl(link, d) {
  return ORIGIN + whatIfPath(link, d);
}

const MONTHLY_RE = /^([0-9A-Z]{6})\.(\d{4})(\d{2})\.([1-9][0-9]{0,11})\.(1)$/;

/** 매달 샀다면 본문 "<코드>.<시작 달 YYYYMM>.<월 금액>.<v>" → 링크 또는 null (docs/spec/monthly.md) */
export function parseMonthlyBody(body) {
  const m = MONTHLY_RE.exec(body);
  if (!m) return null;
  const [, code, y, mm, amount] = m;
  if (y < "1990" || y > "2099" || mm < "01" || mm > "12") return null;
  return { code, month: `${y}${mm}`, amount: Number(amount) };
}

export function monthlyPath(link, d) {
  return `/m/${link.code}.${link.month}.${link.amount}.1${d ? `?d=${d}` : ""}`;
}

export function monthlyUrl(link, d) {
  return ORIGIN + monthlyPath(link, d);
}

/**
 * 주소 → { kind: "buy" } | { kind: "result" | "whatif" | "monthly", link } | { kind: "invalid" }
 * pathname은 디코딩하지 않은 값, 쿼리는 넘기지 않는다. 경로 형식이 해시보다 우선이다.
 */
export function parseLocation(pathname, hash) {
  if (pathname.startsWith("/m/")) {
    const link = parseMonthlyBody(pathname.slice(3));
    return link ? { kind: "monthly", link } : { kind: "invalid" };
  }
  if (pathname.startsWith("/w/")) {
    const link = parseWhatIfBody(pathname.slice(3));
    return link ? { kind: "whatif", link } : { kind: "invalid" };
  }
  if (pathname.startsWith("/r/")) {
    const link = parseBody(pathname.slice(3));
    return link ? { kind: "result", link } : { kind: "invalid" };
  }
  if (hash.startsWith("#b=")) {
    const link = parseBody(hash.slice(3));
    return link ? { kind: "result", link } : { kind: "invalid" };
  }
  return { kind: "buy" };
}

export function bodyOf(link) {
  return `${link.code}.${link.date}.${link.amount}.${link.reason}.1`;
}

/** 경로 형식 링크. d(기준 날짜)를 주면 ?d=를 붙인다(공유 미리보기 캐시 회피). */
export function linkPath(link, d) {
  return `/r/${bodyOf(link)}${d ? `?d=${d}` : ""}`;
}

export function linkUrl(link, d) {
  return ORIGIN + linkPath(link, d);
}
