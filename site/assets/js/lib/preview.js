// 공유 미리보기 태그 값 (docs/spec/share-preview.md 상태별 미리보기, 미리보기 태그). 서버가 쓴다.
import { VERDICT_TEXT } from "./calc.js";
import { dateText, pctText, wonKorean } from "./format.js";
import { isRealDate } from "./kst.js";
import { ORIGIN, SERVICE_NAME } from "./link.js";
import { aboutAgo } from "./whatif.js";

export const OG_IMAGE_DIR = "/assets/og/img2";

const IMAGES = { good: "result-good.png", even: "result-even.png", missed: "result-missed.png" };

export const DEFAULT_TAGS = {
  title: SERVICE_NAME,
  description: "사고 싶었던 주식을 가짜로 사 두고, 나중에 실제 종가로 확인해요 · 투자 권유 아님",
  image: `${ORIGIN}${OG_IMAGE_DIR}/default.png`,
};

/** 쿼리 문자열에서 d가 하나이고 실제 날짜인 YYYYMMDD이면 그 값 */
export function validD(search) {
  const all = new URLSearchParams(search).getAll("d");
  return all.length === 1 && isRealDate(all[0]) ? all[0] : null;
}

/**
 * @param link 해석한 링크 또는 null(해석 실패)
 * @param body 요청 경로의 본문(해석 실패여도 og:url에 넣는다), d 검증된 d 또는 null
 * @param resolved resolve() 결과 또는 null
 */
export function previewTags({ link, body, d, resolved, today }) {
  const url = `${ORIGIN}/r/${body}${d ? `?d=${d}` : ""}`;
  if (!link || !resolved) return { ...DEFAULT_TAGS, url };
  const name = resolved.named?.name ?? link.code;
  if (resolved.state === "result") {
    const verdict = VERDICT_TEXT[resolved.verdict];
    return {
      title: `${name} 참았더니 ${pctText(resolved.pctHundredths)}, ${verdict}`,
      description: `${dateText(resolved.current.date, today)} 종가 기준 · 투자 권유 아님`,
      image: `${ORIGIN}${OG_IMAGE_DIR}/${IMAGES[resolved.verdict]}`,
      url,
    };
  }
  if (resolved.state === "pending" || resolved.state === "filled") {
    return {
      title: `${name} 가짜로 샀어요. 참길 잘했을까요?`,
      description: "결과가 나오면 이 링크에서 볼 수 있어요 · 투자 권유 아님",
      image: `${ORIGIN}${OG_IMAGE_DIR}/pending.png`,
      url,
    };
  }
  return { ...DEFAULT_TAGS, url };
}

const WHATIF_IMAGES = { good: "whatif-down.png", even: "whatif-even.png", missed: "whatif-up.png" };

/** 그때 샀다면(/w/) 미리보기 (docs/spec/what-if.md 공유와 미리보기) */
export function whatIfTags({ link, body, d, resolved, today }) {
  const url = `${ORIGIN}/w/${body}${d ? `?d=${d}` : ""}`;
  if (!link || resolved?.state !== "result") return { ...DEFAULT_TAGS, url };
  return {
    title: whatIfTitle(link, resolved, today),
    description: `${dateText(resolved.current.date, today)} 종가 기준 · 가정 계산 · 투자 권유 아님`,
    image: `${ORIGIN}${OG_IMAGE_DIR}/${WHATIF_IMAGES[resolved.verdict]}`,
    url,
  };
}

/** 공유 문구와 미리보기 제목: "삼성전자 10년 전에 샀으면 +312.50%… 부자 될 뻔" */
export function whatIfTitle(link, resolved, today) {
  const name = resolved.named?.name ?? link.code;
  const ago = aboutAgo(link.date, today);
  const when = ago ? ago.replace(/^약 /, "") : dateText(link.date, today);
  const pct = pctText(resolved.pctHundredths);
  if (resolved.verdict === "even") return `${name} ${when}에 샀어도 ${pct}… 그대로였을 뻔`;
  const tail = resolved.verdict === "missed" ? "부자 될 뻔" : "거지 될 뻔";
  return `${name} ${when}에 샀으면 ${pct}… ${tail}`;
}

/** 매달 샀다면 달 표시: "2020년 1월" (올해면 "3월") */
export function monthText(month, today) {
  const m = `${Number(month.slice(4, 6))}월`;
  return month.slice(0, 4) === today.slice(0, 4) ? m : `${Number(month.slice(0, 4))}년 ${m}`;
}

/** 공유 문구와 미리보기 제목: "삼성전자 2020년 1월부터 매달 30만원 샀으면 +45.20%… 부자 될 뻔" */
export function monthlyTitle(link, resolved, today) {
  const name = resolved.named?.name ?? link.code;
  const head = `${name} ${monthText(link.month, today)}부터 매달 ${wonKorean(link.amount)}`;
  const pct = pctText(resolved.pctHundredths);
  if (resolved.verdict === "even") return `${head} 샀어도 ${pct}… 그대로였을 뻔`;
  const tail = resolved.verdict === "missed" ? "부자 될 뻔" : "거지 될 뻔";
  return `${head} 샀으면 ${pct}… ${tail}`;
}

/** 매달 샀다면(/m/) 미리보기 (docs/spec/monthly.md 공유와 미리보기) */
export function monthlyTags({ link, body, d, resolved, today }) {
  const url = `${ORIGIN}/m/${body}${d ? `?d=${d}` : ""}`;
  if (!link || resolved?.state !== "result") return { ...DEFAULT_TAGS, url };
  return {
    title: monthlyTitle(link, resolved, today),
    description: `${dateText(resolved.current.date, today)} 종가 기준 · 가정 계산 · 투자 권유 아님`,
    image: `${ORIGIN}${OG_IMAGE_DIR}/${WHATIF_IMAGES[resolved.verdict]}`,
    url,
  };
}
