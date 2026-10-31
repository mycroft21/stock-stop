// E2E 공통 도구: 가상 데이터 준비, 서버 기동·종료, 스펙 계산으로 기대값 만들기.
// 이 파일은 테스트가 아니다(*.e2e.js만 러너가 모은다).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeResult } from "../../site/assets/js/lib/calc.js";
import { dateText, pctText } from "../../site/assets/js/lib/format.js";
import { kstToday } from "../../site/assets/js/lib/kst.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SAMPLE_DIR = join(ROOT, ".sample-data");
export const ARTIFACTS = join(ROOT, "tests", "e2e", ".artifacts");

/** 기본은 Playwright 브라우저 경로(`PLAYWRIGHT_BROWSERS_PATH`)의 chromium을 쓴다. 다른 실행 파일이 필요하면 E2E_CHROMIUM_PATH로 준다. */
export const launchOptions = process.env.E2E_CHROMIUM_PATH
  ? { executablePath: process.env.E2E_CHROMIUM_PATH }
  : {};

/** 가상 데이터가 없으면 만든다. 임시 폴더에 만들어 옮기므로 파일이 동시에 불러도 안전하다. */
export function ensureSampleData() {
  if (existsSync(join(SAMPLE_DIR, "index.json"))) return SAMPLE_DIR;
  const tmp = `${SAMPLE_DIR}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  const script = join(ROOT, "scripts", "fetch_prices.py");
  const r = spawnSync("python3", [script, "--sample", "--out", tmp], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`가상 데이터 생성 실패: ${r.stderr}`);
  try {
    renameSync(tmp, SAMPLE_DIR);
  } catch {
    // 다른 테스트 파일이 먼저 만들었다
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return SAMPLE_DIR;
}

export function artifactPath(name) {
  mkdirSync(ARTIFACTS, { recursive: true });
  return join(ARTIFACTS, name);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** server/server.js를 빈 포트로 띄운다(data 기본값은 가상 데이터). 반환: { base, stop } */
export async function startServer(dataDir = ensureSampleData()) {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [join(ROOT, "server", "server.js"), "--port", String(port), "--data", dataDir],
    { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    if (child.exitCode !== null) throw new Error(`서버가 바로 종료됨: ${stderr}`);
    try {
      up = (await fetch(`${base}/data/index.json`)).ok;
    } catch {
      // 아직 안 떴다
    }
    if (!up) await new Promise((r) => setTimeout(r, 100));
  }
  if (!up) {
    child.kill();
    throw new Error("서버가 10초 안에 뜨지 않음");
  }
  const stop = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill();
    });
  return { base, stop };
}

const readJson = (name) => JSON.parse(readFileSync(join(SAMPLE_DIR, name), "utf8"));

/** 가상 데이터에서 스펙대로 결과의 기대 문구를 계산한다(화면 코드가 아니라 lib의 계산만 쓴다). */
export function expectedResult(code, baseYmd, amount) {
  const index = readJson("index.json");
  const stocks = readJson("stocks.json");
  const adjust = readJson("adjust.json");
  const fillDate = index.dates.find((d) => d >= baseYmd);
  const fillPrice = readJson(`close/${fillDate}.json`)[code];
  const item = stocks.items.find((s) => s[0] === code);
  const calc = computeResult({
    amount,
    fillPrice,
    events: adjust[code] ?? [],
    fillDate,
    refDate: stocks.date,
    current: item[3],
  });
  const today = kstToday(new Date());
  return {
    name: item[1],
    fillDate,
    fillPrice,
    refDate: stocks.date,
    current: item[3],
    calc,
    pct: pctText(calc.pctHundredths),
    fillDateText: dateText(fillDate, today),
    refDateText: dateText(stocks.date, today),
  };
}

export function firstDate() {
  return readJson("index.json").dates[0];
}

export const NOTICE_TEXTS = ["투자 권유 아님", "종가 기준(실시간 아님)", "공공데이터포털"];
