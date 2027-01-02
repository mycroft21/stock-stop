// 결과 공개 연출 고르기 (docs/spec/screens.md 결과 공개 연출). 화면 그리기는 assets/js/reveal.js.

/** 두 결과에 다 쓰는 연출 + 결과마다 하나씩(/r/ 그림일기, /w/ 타임머신) */
const COMMON = ["scratch", "peel", "gacha"];
const OWN = { result: "diary", whatif: "timemachine", monthly: "timemachine" };
export const REVEAL_STYLES = [...COMMON, ...new Set(Object.values(OWN))];

export function revealPool(kind) {
  return [...COMMON, OWN[kind]];
}

/** ?reveal=<연출>|none 이면 그것, 아니면 이 결과의 후보 중 무작위 */
export function pickRevealStyle(search, kind, random = Math.random) {
  const forced = new URLSearchParams(search).get("reveal");
  if (forced === "none" || REVEAL_STYLES.includes(forced)) return forced;
  const pool = revealPool(kind);
  return pool[Math.floor(random() * pool.length)];
}

/**
 * 뽑기 등급: 보는 사람에게 좋은 결과가 ssr, 아쉬운 결과가 miss(꽝).
 * /r/(참음)은 내려야 좋고(good), /w/·/m/(샀다면)는 올라야 좋다(missed = 부자 될 뻔).
 */
export function revealTier(kind, verdict) {
  if (verdict === "even") return "normal";
  const lucky = kind === "result" ? verdict === "good" : verdict === "missed";
  return lucky ? "ssr" : "miss";
}

export const TIER_LABEL = { ssr: "★★★ SSR", normal: "★ 일반", miss: "꽝" };

/** 타임머신 연도 숫자판: from년에서 to년까지 steps칸으로 나눈 값(처음·끝 포함) */
export function yearTicks(fromYear, toYear, steps) {
  if (steps < 2 || fromYear === toYear) return [toYear];
  return Array.from({ length: steps }, (_, i) =>
    Math.round(fromYear + ((toYear - fromYear) * i) / (steps - 1)),
  );
}
