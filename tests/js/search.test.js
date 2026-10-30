import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex, MAX_RESULTS, search } from "../../site/assets/js/lib/search.js";

const items = [
  ["000100", "가나다라", "KOSPI", 1, 0],
  ["000200", "가나", "KOSPI", 1, 0],
  ["000300", "다가나", "KOSPI", 1, 0],
  ["0001AB", "가나다", "KOSDAQ", 1, 0],
  ["0001AC", "가나다", "KOSDAQ", 1, 0],
];

test("정렬: 같음 → 이름 시작 → 코드 시작 → 포함, 같은 묶음은 이름 길이·코드 순", () => {
  const idx = buildIndex(items);
  assert.deepEqual(
    search(idx, "가나").results.map((s) => s.code),
    ["000200", "0001AB", "0001AC", "000100", "000300"],
  );
  assert.equal(search(idx, "0001ab").results[0].code, "0001AB");
  assert.deepEqual(
    search(idx, "0001").results.map((s) => s.code),
    ["0001AB", "0001AC", "000100"],
  );
});

test("최대 30개와 더 있음", () => {
  const many = Array.from({ length: 40 }, (_, i) => [
    String(i).padStart(6, "0"),
    `종목${i}`,
    "KOSPI",
    1,
    0,
  ]);
  const r = search(buildIndex(many), "종목");
  assert.equal(r.results.length, MAX_RESULTS);
  assert.equal(r.more, true);
});
