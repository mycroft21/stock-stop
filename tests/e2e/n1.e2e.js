// N1 실측: 3G급 회선에서 결과 링크를 열어 결과 수익률 문구가 보일 때까지의 시간(docs/spec/performance.md).
// 2초를 넘어도 실패시키지 않고 경고만 낸다(로컬 CPU 변동이 크고 운영 서버와 다르다). 결과는 .artifacts/n1.json.
// 두 가지를 잰다. 가상 데이터는 종목이 수십 개라 stocks.json이 작다. 그래서 레포의 site/data(실제 수집본, 읽기만 한다)도 잰다.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import {
  artifactPath,
  expectedResult,
  firstDate,
  launchOptions,
  ROOT,
  startServer,
} from "./helpers.js";

const RUNS = 5;
const BUDGET_MS = 2000;
// 3G급: 지연 150ms, 내려받기 1.6Mbps(200KB/s), 올리기 750Kbps
const NETWORK = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1000 * 1000) / 8,
  uploadThroughput: (750 * 1000) / 8,
};

let browser;
let browserVersion = "";
const results = {};

before(async () => {
  browser = await chromium.launch(launchOptions);
  browserVersion = browser.version();
});

after(async () => {
  await browser?.close();
  const out = {
    measuredAt: new Date().toISOString(),
    node: process.version,
    browser: `chromium ${browserVersion}`,
    network: {
      latencyMs: NETWORK.latency,
      downloadKBps: NETWORK.downloadThroughput / 1000,
      uploadKBps: NETWORK.uploadThroughput / 1000,
    },
    runs: RUNS,
    budgetMs: BUDGET_MS,
    note: "로컬 서버는 압축하지 않는다. bytes는 CDP의 비압축 전송 바이트(헤더 포함)다. 운영(Caddy zstd/gzip)과 다르다.",
    ...results,
  };
  writeFileSync(artifactPath("n1.json"), `${JSON.stringify(out, null, 2)}\n`);
});

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** 한 번 불러서 { ms, bytes, requests }. 시간은 이동 시작부터 수익률 문구가 보일 때까지다. */
async function load(page, url, stats) {
  stats.bytes = 0;
  stats.requests = 0;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "commit" });
  await page.locator(".big-pct").filter({ hasText: /\d%$/ }).waitFor({ state: "visible" });
  const ms = Date.now() - t0;
  // 남은 응답이 끝나기를 기다려 바이트를 센다(측정 시간에는 넣지 않는다).
  // page.waitForLoadState("networkidle")은 3G 에뮬레이션에서 끝나지 않아(30초 초과) 완료 건수가 500ms 동안 그대로일 때까지 본다.
  let seen = -1;
  while (seen !== stats.requests) {
    seen = stats.requests;
    await page.waitForTimeout(500);
  }
  return { ms, bytes: stats.bytes, requests: stats.requests };
}

async function measure(label, url) {
  const first = [];
  const revisit = [];
  for (let i = 0; i < RUNS; i++) {
    // 새 컨텍스트 = 캐시 없음. 모션 줄이기로 공개 연출을 건너뛰어 결과 카드가 바로 열린다.
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", NETWORK);
      const stats = { bytes: 0, requests: 0 };
      cdp.on("Network.loadingFinished", (e) => {
        stats.bytes += e.encodedDataLength;
        stats.requests += 1;
      });
      first.push(await load(page, url, stats));
      revisit.push(await load(page, url, stats));
    } finally {
      await context.close();
    }
  }
  const summary = (runs) => ({
    medianMs: median(runs.map((r) => r.ms)),
    runsMs: runs.map((r) => r.ms),
    medianBytes: median(runs.map((r) => r.bytes)),
    medianRequests: median(runs.map((r) => r.requests)),
  });
  const out = { firstVisit: summary(first), revisit: summary(revisit) };
  results[label] = out;
  console.log(
    `N1 ${label}: 첫 방문 중앙값 ${out.firstVisit.medianMs}ms / ${out.firstVisit.medianBytes}B, 재방문 ${out.revisit.medianMs}ms / ${out.revisit.medianBytes}B`,
  );
  for (const [name, s] of [
    ["첫 방문", out.firstVisit],
    ["재방문", out.revisit],
  ]) {
    if (s.medianMs > BUDGET_MS) {
      console.warn(
        `경고: N1 ${label} ${name} 중앙값 ${s.medianMs}ms가 ${BUDGET_MS}ms를 넘었다(실패 아님).`,
      );
    }
  }
  assert.ok(out.firstVisit.medianMs > 0 && out.firstVisit.medianBytes > 0, "측정값이 비었다");
}

test("N1(가상 데이터): 3G급 첫 방문·재방문 시간과 전송량", { timeout: 180000 }, async () => {
  const server = await startServer();
  try {
    const base = firstDate();
    expectedResult("SMP001", base, 1000000); // 가상 데이터에 이 링크가 있어야 한다
    await measure("sample", `${server.base}/r/SMP001.${base}.1000000.2.1`);
  } finally {
    await server.stop();
  }
});

test("N1(실제 수집본 site/data, 종목 약 2,900개): 3G급 첫 방문·재방문", {
  timeout: 180000,
}, async () => {
  const dataDir = join(ROOT, "site", "data");
  const index = JSON.parse(readFileSync(join(dataDir, "index.json"), "utf8"));
  const server = await startServer(dataDir);
  try {
    // 삼성전자, 거래일 목록의 첫 날 기준. 005930이 체결일 파일에 없으면 결과가 안 떠서 timeout으로 실패한다(시간만 잰다).
    await measure("real", `${server.base}/r/005930.${index.dates[0]}.1000000.2.1`);
  } finally {
    await server.stop();
  }
});
