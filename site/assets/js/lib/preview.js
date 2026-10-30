// 공유 미리보기 태그 값 (docs/spec/share-preview.md 상태별 미리보기, 미리보기 태그). 서버가 쓴다.
import { VERDICT_TEXT } from "./calc.js";
import { dateText, pctText } from "./format.js";
import { isRealDate } from "./kst.js";
import { ORIGIN, SERVICE_NAME } from "./link.js";

export const OG_IMAGE_DIR = "/assets/og/img1";

const IMAGES = { good: "result-good.png", even: "result-even.png", missed: "result-missed.png" };

export const DEFAULT_TAGS = {
  title: `[가짜 매수] ${SERVICE_NAME}`,
  description:
    "가짜 매수 장난감 · 사고 싶었던 주식을 가짜로 사 두고 나중에 참길 잘했는지 확인해요 · 투자 권유 아님",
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
      title: `[가짜 매수] ${name} 참았더니 ${pctText(resolved.pctHundredths)}, ${verdict}`,
      description: `가짜 매수 장난감 · ${dateText(resolved.current.date, today)} 종가 기준 · 투자 권유 아님`,
      image: `${ORIGIN}${OG_IMAGE_DIR}/${IMAGES[resolved.verdict]}`,
      url,
    };
  }
  if (resolved.state === "pending" || resolved.state === "filled") {
    return {
      title: `[가짜 매수] ${name} 가짜로 샀어요. 참길 잘했을까요?`,
      description: "가짜 매수 장난감 · 결과가 나오면 이 링크에서 볼 수 있어요 · 투자 권유 아님",
      image: `${ORIGIN}${OG_IMAGE_DIR}/pending.png`,
      url,
    };
  }
  return { ...DEFAULT_TAGS, url };
}
