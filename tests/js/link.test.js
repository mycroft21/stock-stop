// docs/spec/result-link.md 테스트 벡터를 그대로 쓴다. 벡터는 고치지 않고 추가만 한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { linkPath, linkUrl, parseLocation } from "../../site/assets/js/lib/link.js";

const ok = (code, date, amount, reason) => ({
  kind: "result",
  link: { code, date, amount, reason },
});
const invalid = { kind: "invalid" };
const buy = { kind: "buy" };

const HASH_VECTORS = [
  ["", buy],
  ["#", buy],
  ["#about", buy],
  ["#b=005930.20261008.1000000.2.1", ok("005930", "20261008", 1000000, 2)],
  ["#b=00781K.20261008.500000.0.1", ok("00781K", "20261008", 500000, 0)],
  ["#b=005930.20261008.999999999999.5.1", ok("005930", "20261008", 999999999999, 5)],
  ["#b=005930.20261008.1000000.2.2", invalid],
  ["#b=005930.20261008.1000000.2", invalid],
  ["#b=00781k.20261008.1000000.2.1", invalid],
  ["#b=05930.20261008.1000000.2.1", invalid],
  ["#b=005930.20260230.1000000.2.1", invalid],
  ["#b=005930.20191231.1000000.2.1", invalid],
  ["#b=005930.20261008.01000.2.1", invalid],
  ["#b=005930.20261008.0.2.1", invalid],
  ["#b=005930.20261008.1000000000000.2.1", invalid],
  ["#b=005930.20261008.1000000.-1.1", invalid],
];

for (const [hash, expected] of HASH_VECTORS) {
  test(`해시 ${hash || "(없음)"}`, () => {
    assert.deepEqual(parseLocation("/", hash), expected);
  });
}

const PATH_VECTORS = [
  ["/", "", buy],
  ["/about", "", buy],
  ["/r/005930.20261008.1000000.2.1", "", ok("005930", "20261008", 1000000, 2)],
  ["/r/005930.20261008.1000000.2.1/", "", invalid],
  ["/r/", "", invalid],
  ["/r/005930.20261008.1000000.2.2", "", invalid],
  ["/r/005930.20261008.1000000.2.1/x", "", invalid],
  ["/r/005930%2E20261008.1000000.2.1", "", invalid],
  ["/R/005930.20261008.1000000.2.1", "", buy],
  [
    "/r/005930.20261008.1000000.2.1",
    "#b=00781K.20261008.500000.0.1",
    ok("005930", "20261008", 1000000, 2),
  ],
  ["/", "#b=005930.20261008.1000000.2.1", ok("005930", "20261008", 1000000, 2)],
];

for (const [path, hash, expected] of PATH_VECTORS) {
  test(`경로 ${path} ${hash}`, () => {
    assert.deepEqual(parseLocation(path, hash), expected);
  });
}

test("해시 형식의 본문은 경로 형식에서도 같은 결과", () => {
  for (const [hash, expected] of HASH_VECTORS) {
    if (!hash.startsWith("#b=")) continue;
    assert.deepEqual(parseLocation(`/r/${hash.slice(3)}`, ""), expected, hash);
  }
});

test("링크 만들기와 해석이 서로 맞다", () => {
  const link = { code: "00781K", date: "20261008", amount: 500000, reason: 0 };
  assert.equal(linkPath(link), "/r/00781K.20261008.500000.0.1");
  assert.equal(linkPath(link, "20261027"), "/r/00781K.20261008.500000.0.1?d=20261027");
  assert.equal(linkUrl(link), "https://stock-stop.duckdns.org/r/00781K.20261008.500000.0.1");
  assert.deepEqual(parseLocation(linkPath(link), ""), { kind: "result", link });
});
