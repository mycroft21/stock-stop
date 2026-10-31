// server/server.js 응답 규칙 (docs/spec/share-preview.md 응답 규칙, 캐시 헤더, /r/* 처리)
import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../../server/server.js";

let base;
let server;

before(async () => {
  const dir = await mkdtemp(join(tmpdir(), "stock-stop-"));
  await mkdir(join(dir, "close"));
  const w = (name, obj) => writeFile(join(dir, name), JSON.stringify(obj));
  await w("index.json", { v: 1, dates: ["20261001", "20261002"] });
  await w("stocks.json", {
    date: "20261002",
    items: [["005930", "삼성<전자>", "KOSPI", 9000, -10]],
  });
  await w("adjust.json", {});
  await w("inactive.json", {});
  await w("holidays.json", {});
  await w("close/20261001.json", { "005930": 10000 });
  await mkdir(join(dir, "history", "close"), { recursive: true });
  await mkdir(join(dir, "history", "adjust"));
  await w("history/index.json", { v: 1, dates: ["20260930"], live_first: "20261001" });
  await w("history/close/20260930.json", { "005930": 40000 });
  // 경계 날(20261001) 4:1 분할: 40000 → 10000
  await w("history/adjust/0.json", { "005930": [["20261001", 10000, 40000]] });
  await mkdir(join(dir, "monthly"));
  await w("monthly/005930.json", {
    v: 1,
    m: [
      ["20260930", 40000],
      ["20261001", 10000],
    ],
  });
  await symlink("/etc", join(dir, "escape"));
  server = createServer(createApp({ dataDir: dir }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const get = (path, init) => fetch(base + path, init);

test("응답 규칙과 캐시 헤더", async () => {
  const cases = [
    ["/", 200, "no-cache"],
    ["/data/index.json", 200, "public, max-age=300"],
    ["/data/close/20261001.json", 200, "public, max-age=3600"],
    ["/assets/og/img2/default.png", 200, "public, max-age=31536000, immutable"],
    ["/assets/js/app.js", 200, "no-cache"],
    ["/data/close/20261002.json", 404, "no-store"],
    ["/about", 404, "no-store"],
  ];
  for (const [path, status, cc] of cases) {
    const res = await get(path);
    assert.equal(res.status, status, path);
    assert.equal(res.headers.get("cache-control"), cc, path);
    assert.equal(res.headers.get("referrer-policy"), "strict-origin", path);
  }
});

test("정적 경로 규칙: 탈출·인코딩·점 파일은 404", async () => {
  for (const path of [
    "/data/%2e%2e/index.json",
    "/assets%2Fjs/app.js",
    "/data/close/%00",
    "/data/close/%zz",
    "/.git/config",
    "/assets/.hidden",
    "//etc/passwd",
    "/assets/",
    "/data/escape/passwd",
    "/server/server.js",
  ]) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
  }
});

test("ETag와 304, HEAD, 405", async () => {
  const res = await get("/data/index.json");
  const etag = res.headers.get("etag");
  assert.match(etag, /^"\d+-\d+"$/);
  for (const inm of [etag, `W/${etag}`, `"x", ${etag}`, "*"]) {
    const r = await get("/data/index.json", { headers: { "If-None-Match": inm } });
    assert.equal(r.status, 304, inm);
    assert.equal(r.headers.get("etag"), etag);
  }
  const head = await get("/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.ok(Number(head.headers.get("content-length")) > 0);
  const post = await get("/", { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
});

test("/r/*: 결과별 태그, 이스케이프, og:url 정규화, 비콘 없음", async () => {
  const res = await get("/r/005930.20261001.1000000.0.1?d=20261002&fbclid=x");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-cache");
  assert.equal(res.headers.get("etag"), null);
  const html = await res.text();
  assert.match(html, /<title>삼성&lt;전자&gt; 참았더니 −10\.00%, 참길 잘했어요<\/title>/);
  assert.match(
    html,
    /og:url" content="https:\/\/stock-stop\.duckdns\.org\/r\/005930\.20261001\.1000000\.0\.1\?d=20261002"/,
  );
  assert.match(html, /result-good\.png/);
  assert.doesNotMatch(html, /beacon:start/);
  for (const tag of ["og:title", "og:description", "og:image", "twitter:title", "twitter:image"]) {
    assert.equal(html.split(`"${tag}"`).length - 1, 1, tag);
  }
});

test("/r/*: 해석 실패·여러 구간도 기본 태그로 200", async () => {
  for (const path of ["/r/", "/r/bad/x/", "/r/005930.20261001.1000000.0.1/"]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.match(html, /<title>가짜 매수<\/title>/, path);
    assert.match(html, /<script type="module" src="\/assets\/js\/app\.js">/);
  }
});

test("/r/* HEAD 길이, /R/는 404", async () => {
  const head = await get("/r/005930.20261001.1000000.0.1", { method: "HEAD" });
  const body = await (await get("/r/005930.20261001.1000000.0.1")).text();
  assert.equal(Number(head.headers.get("content-length")), Buffer.byteLength(body));
  assert.equal((await get("/R/005930.20261001.1000000.0.1")).status, 404);
});

test("data가 깨져도 /r/*는 기본 태그로 200, d는 유지", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stock-stop-broken-"));
  await writeFile(join(dir, "index.json"), "{broken");
  const s = createServer(createApp({ dataDir: dir }));
  await new Promise((r) => s.listen(0, r));
  const res = await fetch(
    `http://127.0.0.1:${s.address().port}/r/005930.20261001.1000000.0.1?d=20261002`,
  );
  const html = await res.text();
  s.close();
  assert.equal(res.status, 200);
  assert.match(html, /<title>가짜 매수<\/title>/);
  assert.match(html, /\?d=20261002"/);
});

test("/w/*: 그때 샀다면 미리보기(정기·과거 시세, 경계 분할)", async () => {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replaceAll("-", "");
  assert.ok(today > "20261002");
  const live = await (await get("/w/005930.20261001.1000000.1?d=20261002")).text();
  assert.match(live, /<title>삼성&lt;전자&gt; [^<]*에 샀으면 −10\.00%… 거지 될 뻔<\/title>/);
  assert.match(
    live,
    /og:url" content="https:\/\/stock-stop\.duckdns\.org\/w\/005930\.20261001\.1000000\.1\?d=20261002"/,
  );
  assert.match(live, /whatif-down\.png/);
  assert.doesNotMatch(live, /beacon:start/);
  // 과거 시세에서 체결, 경계 날 분할 반영: 40000×1/4 = 10000 → 9000 = −10%
  const past = await (await get("/w/005930.20260930.1000000.1")).text();
  assert.match(past, /−10\.00%… 거지 될 뻔/);
  // 자료 시작(9월 1일)보다 이르면 기본 태그
  const early = await (await get("/w/005930.20260801.1000000.1")).text();
  assert.match(early, /<title>가짜 매수<\/title>/);
  assert.equal((await get("/w/bad")).status, 200);
});

test("/m/*: 매달 샀다면 미리보기(과거·정기 시세, 경계 분할)", async () => {
  // 9월 30일 40000(분할 반영 10000)에 10주, 10월 1일 10000에 10주 → 20주 × 9000 = 180,000 / 200,000
  const page = await (await get("/m/005930.202609.100000.1?d=20261002")).text();
  assert.match(
    page,
    /<title>삼성&lt;전자&gt; [^<]*9월부터 매달 10만원 샀으면 −10\.00%… 거지 될 뻔<\/title>/,
  );
  assert.match(
    page,
    /og:url" content="https:\/\/stock-stop\.duckdns\.org\/m\/005930\.202609\.100000\.1\?d=20261002"/,
  );
  assert.match(page, /whatif-down\.png/);
  assert.doesNotMatch(page, /beacon:start/);
  const none = await (await get("/m/000660.202609.100000.1")).text();
  assert.match(none, /<title>가짜 매수<\/title>/);
  assert.equal((await get("/m/bad")).status, 200);
});
