import assert from "node:assert/strict";
import { test } from "node:test";
import { previewTags } from "../../site/assets/js/lib/preview.js";

const link = { code: "005930", date: "20261030", amount: 1000000, reason: 0 };

test("체결 대기·체결 완료 미리보기", () => {
  for (const state of ["pending", "filled"]) {
    const t = previewTags({
      link,
      body: "005930.20261030.1000000.0.1",
      d: null,
      resolved: { state, named: { name: "삼성전자" } },
      today: "20261030",
    });
    assert.equal(t.title, "[가짜 매수] 삼성전자 가짜로 샀어요. 참길 잘했을까요?");
    assert.match(t.description, /투자 권유 아님$/);
    assert.match(t.image, /pending\.png$/);
    assert.equal(t.url, "https://stock-stop.duckdns.org/r/005930.20261030.1000000.0.1");
  }
});

test("그 밖의 상태는 기본, 종목명이 없으면 코드", () => {
  const t = previewTags({
    link,
    body: "b",
    d: null,
    resolved: { state: "nodata" },
    today: "20261030",
  });
  assert.match(t.image, /default\.png$/);
  const n = previewTags({
    link,
    body: "b",
    d: null,
    resolved: { state: "pending" },
    today: "20261030",
  });
  assert.match(n.title, /005930/);
});
