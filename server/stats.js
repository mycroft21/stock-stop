// 요청 종류별 개수만 날짜(KST)별로 센다 (ADR 0008). 경로·링크 본문·IP·UA·Referer·시각은 어디에도 두지 않는다.
// 파일은 dir이 있을 때만 쓴다: <dir>/<YYYYMMDD>.json = {"home":n,"m":n,"r":n,"w":n} (키 정렬, 공백 없음, 개행 없음).

import { readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { kstToday } from "../site/assets/js/lib/kst.js";

export const KINDS = ["home", "m", "r", "w"];
export const FLUSH_MS = 60_000;

/** 경로(쿼리 앞) → 세는 종류. 세지 않는 요청은 null */
export function classify(pathname) {
  if (pathname === "/" || pathname === "/index.html") return "home";
  if (pathname.startsWith("/r/")) return "r";
  if (pathname.startsWith("/w/")) return "w";
  if (pathname.startsWith("/m/")) return "m";
  return null;
}

/** 결정적 직렬화(키 정렬, 공백 없음, 끝 개행 없음) */
export function serialize(counts) {
  return JSON.stringify(Object.fromEntries(KINDS.map((k) => [k, counts[k] ?? 0])));
}

const emptyCounts = () => Object.fromEntries(KINDS.map((k) => [k, 0]));

function parseCounts(text) {
  const obj = JSON.parse(text);
  const out = emptyCounts();
  for (const k of KINDS) if (Number.isSafeInteger(obj?.[k]) && obj[k] > 0) out[k] = obj[k];
  return out;
}

const defaultIo = {
  readSync: (path) => readFileSync(path, "utf8"),
  async write(path, data) {
    const tmp = `${path}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, path);
  },
};

/**
 * dir이 null이면 메모리에서만 센다(파일을 만들지 않는다).
 * io({readSync, write})와 now()는 테스트에서 바꿔 끼운다.
 */
export function createStats({
  dir = null,
  now = Date.now,
  io = defaultIo,
  onError = () => {},
} = {}) {
  let day = null;
  let counts = emptyCounts();
  let dirty = false;
  let timer = null;
  let chain = Promise.resolve();
  let lastErrCode;

  // 같은 오류 코드는 한 번만 알린다(60초마다 쌓이면 분 단위 활동 기록이 된다). 쓰기에 성공하면 다시 처음부터
  function report(err) {
    const code = err?.code ?? err?.name ?? "error";
    if (code === lastErrCode) return;
    lastErrCode = code;
    onError(err);
  }

  const fileOf = (d) => join(dir, `${d}.json`);

  function load(d) {
    if (!dir) return emptyCounts();
    try {
      return parseCounts(io.readSync(fileOf(d)));
    } catch (err) {
      if (err?.code !== "ENOENT") report(err);
      return emptyCounts();
    }
  }

  function writeOut(d, snap) {
    if (!dir) return chain;
    const data = serialize(snap);
    chain = chain
      .then(() => io.write(fileOf(d), data))
      .then(() => {
        lastErrCode = undefined;
      })
      .catch(report);
    return chain;
  }

  function roll() {
    const d = kstToday(now());
    if (d === day) return;
    if (day !== null && dirty) writeOut(day, counts);
    day = d;
    counts = load(d);
    dirty = false;
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (day === null || !dirty) return chain;
    dirty = false;
    return writeOut(day, counts);
  }

  function schedule() {
    if (!dir || timer) return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, FLUSH_MS);
    timer.unref();
  }

  roll();

  return {
    /** 요청 한 건. 종류가 null이면 아무것도 하지 않는다 */
    hit(kind) {
      if (!kind) return;
      roll();
      counts[kind] += 1;
      dirty = true;
      schedule();
    },
    counts() {
      roll();
      return { day, ...counts };
    },
    flush,
  };
}
