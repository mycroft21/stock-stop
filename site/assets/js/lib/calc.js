// 결과 계산과 판정 (docs/spec/result-link.md 결과 해석 5~7단계). 계산 벡터와 같아야 한다.

/** 0에서 먼 쪽으로 반올림 (−2.5 → −3). Math.round는 음수 .5를 0 쪽으로 보내므로 그대로 쓰지 않는다. */
export function roundAway(x) {
  return Math.sign(x) * Math.round(Math.abs(x));
}

/** 체결일 < 날짜 ≤ 기준 날짜인 이벤트의 조정 기준가 ÷ 직전 종가를 모두 곱한다. */
export function adjustFactor(events, fillDate, refDate) {
  let factor = 1;
  for (const [date, base, prev] of events ?? []) {
    if (date > fillDate && date <= refDate) factor *= base / prev;
  }
  return factor;
}

/**
 * @returns {{factor:number, adjustedFill:number, rate:number, pctHundredths:number, diff:number,
 *            verdict:"good"|"even"|"missed"}}
 *   pctHundredths: 표시 수익률 × 100 (예: +7.97% → 797), diff: 금액 차이 d(원)
 */
export function computeResult({ amount, fillPrice, events, fillDate, refDate, current }) {
  const factor = adjustFactor(events, fillDate, refDate);
  const adjustedFill = fillPrice * factor;
  const rate = current / adjustedFill - 1;
  const pctHundredths = roundAway(rate * 10000);
  const diff = roundAway(amount * rate);
  let verdict = "even";
  if (pctHundredths < -50) verdict = "good";
  else if (pctHundredths > 50) verdict = "missed";
  return { factor, adjustedFill, rate, pctHundredths, diff, verdict };
}

export const VERDICT_TEXT = { good: "참길 잘했어요", even: "본전", missed: "아깝다, 놓쳤어요" };
