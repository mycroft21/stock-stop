// server/stats.js: 요청 종류별 개수 집계 (ADR 0008). 파일 시스템 없이 io를 주입해 본다.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { classify, createStats, serialize } from "../../server/stats.js";

// 2026-10-31 12:00 KST = 03:00 UTC
const T0 = Date.UTC(2026, 9, 31, 3, 0, 0);
const DAY_MS = 86_400_000;

function fakeIo(files = {}) {
  return {
    files,
    readSync(path) {
      if (!(path in files)) throw Object.assign(new Error("x"), { code: "ENOENT" });
      return files[path];
    },
    async write(path, data) {
      files[path] = data;
    },
  };
}

test("종류 분류: 경로 접두사만으로 정한다(home·r·w·m, 그 밖은 세지 않는다)", () => {
  assert.equal(classify("/"), "home");
  assert.equal(classify("/index.html"), "home");
  assert.equal(classify("/r/005930.20261031.100000.1.1"), "r");
  assert.equal(classify("/w/x"), "w");
  assert.equal(classify("/m/x"), "m");
  for (const p of ["/data/index.json", "/assets/js/app.js", "/about", "/r", "/rr/x", "/404.html"])
    assert.equal(classify(p), null);
});

test("결정적 직렬화: 키 정렬, 공백 없음, 개행 없음, 빠진 키는 0", () => {
  assert.equal(serialize({ w: 1, r: 2 }), '{"home":0,"m":0,"r":2,"w":1}');
});

test("집계와 날짜 넘김: 이전 날짜 파일을 바로 쓴다", async () => {
  let t = T0;
  const io = fakeIo();
  const s = createStats({ dir: "/s", now: () => t, io });
  s.hit("home");
  s.hit("r");
  s.hit("r");
  s.hit(null);
  assert.deepEqual(s.counts(), { day: "20261031", home: 1, m: 0, r: 2, w: 0 });
  t = T0 + DAY_MS;
  s.hit("w");
  await s.flush();
  assert.equal(io.files["/s/20261031.json"], '{"home":1,"m":0,"r":2,"w":0}');
  assert.equal(io.files["/s/20261101.json"], '{"home":0,"m":0,"r":0,"w":1}');
});

test("KST 자정 기준: UTC 14:59는 그날, 15:00은 다음 날", () => {
  let t = Date.UTC(2026, 9, 31, 14, 59, 59);
  const s = createStats({ now: () => t });
  assert.equal(s.counts().day, "20261031");
  t = Date.UTC(2026, 9, 31, 15, 0, 0);
  assert.equal(s.counts().day, "20261101");
});

test("같은 날짜 파일이 있으면 이어 센다", async () => {
  const io = fakeIo({ "/s/20261031.json": '{"home":5,"m":0,"r":7,"w":1}' });
  const s = createStats({ dir: "/s", now: () => T0, io });
  s.hit("r");
  await s.flush();
  assert.equal(io.files["/s/20261031.json"], '{"home":5,"m":0,"r":8,"w":1}');
});

test("깨진 기존 파일은 0에서 시작하고 오류를 알린다", () => {
  const errs = [];
  const io = fakeIo({ "/s/20261031.json": "not json" });
  const s = createStats({ dir: "/s", now: () => T0, io, onError: (e) => errs.push(e) });
  assert.equal(s.counts().home, 0);
  assert.equal(errs.length, 1);
});

test("쓰기 실패는 삼키고 계속 세고, 같은 오류 코드는 한 번만 알린다", async () => {
  const errs = [];
  const io = fakeIo();
  io.write = async () => {
    throw Object.assign(new Error("x"), { code: "EACCES" });
  };
  const s = createStats({ dir: "/s", now: () => T0, io, onError: (e) => errs.push(e.code) });
  s.hit("home");
  await s.flush();
  s.hit("home");
  await s.flush();
  assert.deepEqual(errs, ["EACCES"]);
  io.write = async () => {
    throw Object.assign(new Error("x"), { code: "ENOSPC" });
  };
  s.hit("home");
  await s.flush();
  assert.deepEqual(errs, ["EACCES", "ENOSPC"]);
  assert.equal(s.counts().home, 3);
});

test("dir이 없으면 아무것도 쓰지 않는다", async () => {
  const io = fakeIo();
  const s = createStats({ now: () => T0, io });
  s.hit("home");
  await s.flush();
  assert.deepEqual(io.files, {});
});

test("실제 파일: 임시 파일 없이 결정적 내용으로 남고 다시 시작해도 누적된다", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stock-stop-stats-"));
  const a = createStats({ dir, now: () => T0 });
  a.hit("home");
  a.hit("w");
  await a.flush();
  assert.deepEqual(await readdir(dir), ["20261031.json"]);
  assert.equal(await readFile(join(dir, "20261031.json"), "utf8"), '{"home":1,"m":0,"r":0,"w":1}');
  const b = createStats({ dir, now: () => T0 });
  b.hit("home");
  await b.flush();
  assert.equal(await readFile(join(dir, "20261031.json"), "utf8"), '{"home":2,"m":0,"r":0,"w":1}');
});

test("서버 연결: GET의 경로 접두사로 세고(응답 결과와 무관, /m/은 404여도 센다) 정적·data·HEAD·405는 세지 않는다", async () => {
  const { createServer } = await import("node:http");
  const { createApp } = await import("../../server/server.js");
  const stats = createStats({ now: () => T0 });
  const server = createServer(createApp({ stats }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const p of ["/", "/index.html", "/r/abc", "/r/abc?d=20261031", "/w/x", "/m/y"])
      await fetch(base + p);
    await fetch(`${base}/r/abc`, { method: "HEAD" });
    await fetch(`${base}/r/abc`, { method: "POST" });
    for (const p of ["/assets/js/app.js", "/data/index.json", "/nope"]) await fetch(base + p);
    assert.deepEqual(stats.counts(), { day: "20261031", home: 2, m: 1, r: 2, w: 1 });
  } finally {
    server.close();
  }
});

test("60초 타이머: 개수가 바뀐 뒤 60초가 지나면 한 번 쓴다", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const io = fakeIo();
    const s = createStats({ dir: "/s", now: () => T0, io });
    s.hit("home");
    s.hit("r");
    mock.timers.tick(59_999);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(io.files, {});
    mock.timers.tick(1);
    await new Promise((r) => setImmediate(r));
    assert.equal(io.files["/s/20261031.json"], '{"home":1,"m":0,"r":1,"w":0}');
  } finally {
    mock.timers.reset();
  }
});
