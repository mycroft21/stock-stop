import assert from "node:assert/strict";
import { test } from "node:test";
import { withJosa } from "../../site/assets/js/lib/format.js";
import {
  pickRevealStyle,
  revealPool,
  revealTier,
  yearTicks,
} from "../../site/assets/js/lib/reveal.js";

test("조사", () => {
  assert.equal(withJosa("삼성전자", "을", "를"), "삼성전자를");
  assert.equal(withJosa("카카오뱅크", "을", "를"), "카카오뱅크를");
  assert.equal(withJosa("현대차", "을", "를"), "현대차를");
  assert.equal(withJosa("셀트리온", "을", "를"), "셀트리온을");
  assert.equal(withJosa("어떤 주식", "을", "를"), "어떤 주식을");
  assert.equal(withJosa("NAVER", "을", "를"), "NAVER를");
  assert.equal(withJosa("KT&G", "을", "를"), "KT&G를");
  assert.equal(withJosa("S-Oil", "을", "를"), "S-Oil을");
  assert.equal(withJosa("005930", "을", "를"), "005930을");
});

test("연출 고르기: 고정과 무작위, 결과마다 자기 연출", () => {
  assert.equal(pickRevealStyle("?reveal=gacha", "result"), "gacha");
  assert.equal(pickRevealStyle("?reveal=none", "whatif"), "none");
  assert.equal(pickRevealStyle("?reveal=timemachine", "result"), "timemachine");
  assert.equal(
    pickRevealStyle("?reveal=x", "result", () => 0),
    "scratch",
  );
  assert.equal(
    pickRevealStyle("", "result", () => 0.99),
    "diary",
  );
  assert.equal(
    pickRevealStyle("", "whatif", () => 0.99),
    "timemachine",
  );
  assert.deepEqual(revealPool("result"), ["scratch", "peel", "gacha", "diary"]);
  assert.deepEqual(revealPool("whatif"), ["scratch", "peel", "gacha", "timemachine"]);
});

test("타임머신 연도 숫자판", () => {
  assert.deepEqual(yearTicks(2020, 2026, 4), [2020, 2022, 2024, 2026]);
  assert.deepEqual(yearTicks(2026, 2026, 8), [2026]);
});

test("뽑기 등급은 보는 사람에게 좋은지로", () => {
  assert.equal(revealTier("result", "good"), "ssr");
  assert.equal(revealTier("result", "missed"), "miss");
  assert.equal(revealTier("whatif", "missed"), "ssr");
  assert.equal(revealTier("whatif", "good"), "miss");
  assert.equal(revealTier("whatif", "even"), "normal");
  assert.equal(revealTier("monthly", "missed"), "ssr");
});
