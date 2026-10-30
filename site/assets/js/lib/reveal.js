// 결과 공개 연출 고르기 (docs/spec/screens.md 결과 공개 연출). 화면 그리기는 assets/js/reveal.js.

export const REVEAL_STYLES = ["scratch", "peel", "gacha"];

/** ?reveal=scratch|peel|gacha|none 이면 그것, 아니면 무작위 */
export function pickRevealStyle(search, random = Math.random) {
  const forced = new URLSearchParams(search).get("reveal");
  if (forced === "none" || REVEAL_STYLES.includes(forced)) return forced;
  return REVEAL_STYLES[Math.floor(random() * REVEAL_STYLES.length)];
}

/**
 * 뽑기 등급: 보는 사람에게 좋은 결과가 ssr, 아쉬운 결과가 miss(꽝).
 * /r/(참음)은 내려야 좋고(good), /w/(그때 샀다면)는 올라야 좋다(missed = 부자 될 뻔).
 */
export function revealTier(kind, verdict) {
  if (verdict === "even") return "normal";
  const lucky = kind === "whatif" ? verdict === "missed" : verdict === "good";
  return lucky ? "ssr" : "miss";
}

export const TIER_LABEL = { ssr: "★★★ SSR", normal: "★ 일반", miss: "꽝" };
