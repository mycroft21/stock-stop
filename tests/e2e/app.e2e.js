// 실제 브라우저 E2E. 문구는 docs/spec/screens.md, 계산은 docs/spec/result-link.md 기준이다.
// 가상 데이터(.sample-data)와 server/server.js를 테스트가 스스로 띄운다.
// 한계(N2): 카톡·인스타 UA는 문자열만 바꾼 Chromium이다. iOS 인앱 브라우저(WebKit)의 엔진 차이로 인한 깨짐은 못 잡는다. N2를 보증하지 않는다.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright";
import { VERDICT_TEXT } from "../../site/assets/js/lib/calc.js";
import { won } from "../../site/assets/js/lib/format.js";
import {
  artifactPath,
  expectedResult,
  firstDate,
  launchOptions,
  NOTICE_TEXTS,
  startServer,
} from "./helpers.js";

const KAKAO_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.4.5";
const INSTAGRAM_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.29.110 (iPhone14,5; iOS 17_0; ko_KR; ko-KR; scale=3.00; 1170x2532; 123456789)";

const SEEN = { code: "SMP001", amount: 1000000, reason: 2 };

let server;
let browser;

before(async () => {
  server = await startServer();
  browser = await chromium.launch(launchOptions);
});

after(async () => {
  await browser?.close();
  await server?.stop();
});

/** 새 컨텍스트로 페이지를 연다. 기본은 모션 줄이기(공개 연출 건너뛰기). */
async function open(url, options = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const response = await page.goto(server.base + url);
  return { context, page, response, errors };
}

async function shot(page, name) {
  await page.screenshot({ path: artifactPath(`${name}.png`), fullPage: true });
}

async function assertNotice(page) {
  const text = await page.locator("footer.notice").innerText();
  for (const t of NOTICE_TEXTS) assert.ok(text.includes(t), `하단 고지에 "${t}"가 없다: ${text}`);
}

async function assertNoHorizontalScroll(page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  assert.ok(
    scroll <= client,
    `가로 스크롤이 생겼다: scrollWidth ${scroll} > clientWidth ${client}`,
  );
}

/** /r/ 결과 화면의 주요 문구를 기대값과 맞춘다. */
async function assertResultScreen(page, exp, { adjusted = false } = {}) {
  const card = page.locator(".result-card");
  await card.waitFor({ state: "visible" });
  const text = await page.locator("#result").innerText();
  assert.ok(text.includes(`${exp.name}를`) || text.includes(`${exp.name}을`), "종목명");
  assert.ok(text.includes("샀다 친 결과"), "제목");
  assert.ok(text.includes(VERDICT_TEXT[exp.calc.verdict]), `판정 ${exp.calc.verdict}`);
  assert.equal(await page.locator(".big-pct").innerText(), exp.pct);
  if (exp.calc.verdict === "good")
    assert.ok(text.includes(`피한 손실 ${won(Math.abs(exp.calc.diff))}`), "피한 손실");
  if (exp.calc.verdict === "missed")
    assert.ok(text.includes(`놓친 수익 ${won(exp.calc.diff)}`), "놓친 수익");
  assert.ok(text.includes(`${exp.refDateText} 종가 기준`), "기준 날짜");
  assert.ok(text.includes(won(exp.current)), "최근 종가");
  if (adjusted) {
    assert.ok(text.includes("그사이 분할 등을 반영했어요"), "조정 안내(R5)");
    assert.ok(
      text.includes(`맞춘 체결가 ${won(Math.round(exp.calc.adjustedFill))}`),
      "맞춘 체결가",
    );
  } else {
    assert.ok(text.includes(`${won(exp.fillPrice)} (${exp.fillDateText} 종가)`), "체결가");
  }
}

describe("사는 화면", () => {
  test("종목 검색 → 금액 → 이유 → 샀다 치기 → 결과 링크의 영수증", async () => {
    const { context, page, errors } = await open("/");
    try {
      await page.locator("#stocks-retry").waitFor({ state: "hidden" });
      await page.locator("#q").fill("가짜전자");
      const option = page.locator('#results [role="option"]', { hasText: SEEN.code });
      await option.waitFor({ state: "visible" });
      await option.click();
      assert.match(await page.locator("#picked").innerText(), /SMP001 · KOSPI/);

      await page.locator("#amount").fill(String(SEEN.amount));
      assert.equal(await page.locator("#amount-korean").innerText(), "100만원");
      await page.getByRole("button", { name: "뉴스 보고" }).click();
      await shot(page, "buy-ready");

      await page.locator("#buy-btn").click();
      await page.waitForURL(
        new RegExp(`/r/${SEEN.code}\\.\\d{8}\\.${SEEN.amount}\\.${SEEN.reason}\\.1$`),
      );

      const receipt = page.locator("#result .receipt").first();
      await receipt.waitFor({ state: "visible" });
      const text = await page.locator("#result").innerText();
      assert.ok(text.includes("가짜 매수 영수증"), "영수증 제목");
      assert.ok(text.includes("가짜 매수 완료"), "도장");
      assert.ok(text.includes("실제로 나간 돈"), "실제로 나간 돈 줄");
      assert.ok(text.includes("0원"), "0원");
      assert.ok(text.includes("1,000,000원 (100만원)"), "금액");
      assert.ok(text.includes("뉴스 보고"), "이유");
      assert.match(text, /종가로 체결돼요/);
      await assertNotice(page);
      await shot(page, "buy-receipt");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

  test("종목이 없으면 샀다 치기가 막히고 이유를 알려준다", async () => {
    const { context, page } = await open("/");
    try {
      const btn = page.locator("#buy-btn");
      await btn.click({ force: true });
      assert.equal(await btn.getAttribute("aria-disabled"), "true");
      assert.equal(await page.locator("#buy-why").innerText(), "종목을 골라 주세요");
      assert.equal(new URL(page.url()).pathname, "/");
    } finally {
      await context.close();
    }
  });
});

describe("결과 링크", () => {
  test("/r/ 경로 형식: 체결가·최근 종가·판정이 스펙 계산과 같다", async () => {
    const base = firstDate();
    const exp = expectedResult("SMP001", base, 1000000);
    const { context, page, errors } = await open(`/r/SMP001.${base}.1000000.2.1`);
    try {
      await assertResultScreen(page, exp);
      assert.ok((await page.locator("#result").innerText()).includes("뉴스 보고"));
      await assertNotice(page);
      await shot(page, "result-r");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

  test("/r/ 분할 조정(R5): 맞춘 체결가와 안내", async () => {
    const base = firstDate();
    const exp = expectedResult("SMP002", base, 1000000);
    assert.notEqual(exp.calc.factor, 1, "가상 데이터에 SMP002 분할 이벤트가 있어야 한다");
    const { context, page } = await open(`/r/SMP002.${base}.1000000.2.1`);
    try {
      await assertResultScreen(page, exp, { adjusted: true });
      await shot(page, "result-adjusted");
    } finally {
      await context.close();
    }
  });

  test("#b= 해시 형식(처음 형식)도 같은 결과로 열린다", async () => {
    const base = firstDate();
    const exp = expectedResult("SMP001", base, 1000000);
    const { context, page } = await open(`/#b=SMP001.${base}.1000000.2.1`);
    try {
      await assertResultScreen(page, exp);
      assert.match(page.url(), /\/#b=SMP001/, "주소창은 그대로 둔다");
    } finally {
      await context.close();
    }
  });

  test("형식이 틀린 링크는 오류 화면", async () => {
    const { context, page } = await open("/r/SMP001.20261021.1000000.9.1");
    try {
      await page
        .getByRole("heading", { name: "링크가 올바르지 않아요" })
        .waitFor({ state: "visible" });
      await page.getByRole("button", { name: "가짜로 사러 가기" }).waitFor({ state: "visible" });
    } finally {
      await context.close();
    }
  });

  test("공개 연출은 덮개가 있다가 [그냥 볼래요]로 건너뛴다", async () => {
    const base = firstDate();
    const exp = expectedResult("SMP001", base, 1000000);
    const { context, page } = await open(`/r/SMP001.${base}.1000000.2.1?reveal=scratch`, {
      reducedMotion: "no-preference",
    });
    try {
      await page.locator(".reveal-stage.reveal-scratch").waitFor({ state: "visible" });
      assert.equal(await page.locator(".reveal-after").isHidden(), true, "열리기 전에는 숨김");
      await shot(page, "reveal-scratch-closed");
      await page.getByRole("button", { name: "그냥 볼래요" }).click();
      await page.locator(".reveal-after").waitFor({ state: "visible" });
      assert.equal(await page.locator(".big-pct").innerText(), exp.pct);
    } finally {
      await context.close();
    }
  });

  test("/w/ 그때 샀다면 링크가 열린다", async () => {
    const base = firstDate();
    const exp = expectedResult("SMP001", base, 1000000);
    const { context, page, errors } = await open(`/w/SMP001.${base}.1000000.1`);
    try {
      await page.locator(".result-card").waitFor({ state: "visible" });
      const text = await page.locator("#result").innerText();
      assert.ok(text.includes(`${exp.fillDateText}에 ${exp.name}를 100만원어치 샀다면?`), text);
      assert.equal(await page.locator(".big-pct").innerText(), exp.pct);
      assert.ok(text.includes("배당은 빼고 계산했어요."));
      await assertNotice(page);
      await shot(page, "result-w");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

  // /m/(매달 샀다면)은 main에 아직 없다(docs/spec/monthly.md 없음). 생기면 여기에 추가한다.
});

describe("404", () => {
  test("없는 경로는 404 페이지", async () => {
    const { context, page, response } = await open("/no-such-page");
    try {
      assert.equal(response.status(), 404);
      await page.getByText("없는 페이지예요").waitFor({ state: "visible" });
      const link = page.getByRole("link", { name: "가짜로 사러 가기" });
      assert.equal(await link.getAttribute("href"), "/");
      await assertNotice(page);
      await shot(page, "404");
    } finally {
      await context.close();
    }
  });
});

describe("인앱 브라우저와 다크 모드", () => {
  const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const cases = [
    ["카카오톡", KAKAO_UA, "kakao", "KAKAOTALK"],
    ["인스타그램", INSTAGRAM_UA, "instagram", "Instagram"],
  ];
  for (const [label, userAgent, slug, marker] of cases) {
    test(`${label} UA, 390×844: 사는 화면과 결과 화면이 깨지지 않는다`, async () => {
      const base = firstDate();
      const exp = expectedResult("SMP001", base, 1000000);
      const { context, page } = await open("/", { ...IPHONE, userAgent });
      try {
        assert.ok((await page.evaluate(() => navigator.userAgent)).includes(marker));
        await page.locator("h1").first().waitFor({ state: "visible" });
        assert.match(await page.locator("#buy h1").innerText(), /샀다 치자/);
        await assertNoHorizontalScroll(page);
        await assertNotice(page);
        await shot(page, `${slug}-buy`);

        await page.goto(`${server.base}/r/SMP001.${base}.1000000.2.1`);
        await assertResultScreen(page, exp);
        await assertNoHorizontalScroll(page);
        await assertNotice(page);
        await shot(page, `${slug}-result`);
      } finally {
        await context.close();
      }
    });
  }

  test("다크 모드(colorScheme: dark): 어두운 바탕, 결과와 고지가 보인다", async () => {
    const base = firstDate();
    const exp = expectedResult("SMP001", base, 1000000);
    const { context, page } = await open(`/r/SMP001.${base}.1000000.2.1`, {
      ...IPHONE,
      colorScheme: "dark",
    });
    try {
      await assertResultScreen(page, exp);
      const [r, g, b] = await page.evaluate(() =>
        getComputedStyle(document.body).backgroundColor.match(/\d+/g).slice(0, 3).map(Number),
      );
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      assert.ok(luminance < 0.25, `다크 모드 바탕이 밝다: rgb(${r}, ${g}, ${b})`);
      await assertNoHorizontalScroll(page);
      await assertNotice(page);
      await shot(page, "dark-result");
    } finally {
      await context.close();
    }
  });
});
