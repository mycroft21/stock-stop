// 화면 코드 (docs/spec/screens.md). 계산·해석은 lib/에 있고, 여기서는 DOM과 data 받기만 다룬다.
import {
  cachedBundle,
  cachedHolidays,
  loadBundle,
  loadClose,
  loadClosePath,
  loadHistoryFile,
  loadHolidays,
  loadMonthly,
  loadStocks,
  refreshIfStale,
  within,
} from "./data.js";
import { VERDICT_TEXT } from "./lib/calc.js";
import {
  changeText,
  comma,
  dateText,
  elapsedText,
  pctText,
  withJosa,
  won,
  wonKorean,
} from "./lib/format.js";
import { buyGuide, filledLine, receiptLines } from "./lib/guide.js";
import { addDays, kstToday, msUntilNextBoundary, weekday } from "./lib/kst.js";
import {
  linkPath,
  linkUrl,
  monthlyPath,
  monthlyUrl,
  parseLocation,
  REASONS,
  SERVICE_NAME,
  whatIfPath,
  whatIfUrl,
} from "./lib/link.js";
import { monthlyNeedsHistory, monthsAgo, resolveMonthly } from "./lib/monthly.js";
import { monthlyTitle, monthText, whatIfTitle } from "./lib/preview.js";
import { fillDateOf, isCertainlyPending, nameOf, resolve, stockOf } from "./lib/resolve.js";
import { pickRevealStyle, revealTier, TIER_LABEL } from "./lib/reveal.js";
import { buildIndex, search } from "./lib/search.js";
import { nextExpectedTradingDay } from "./lib/trading.js";
import {
  aboutAgo,
  mergedView,
  needsHistory,
  resolveWhatIf,
  selectableRange,
  WHATIF_VERDICT,
  whatIfFillDate,
  yearsAgo,
} from "./lib/whatif.js";
import { revealResult } from "./reveal.js";

const $ = (id) => document.getElementById(id);
const MAX_AMOUNT = 1e12;

const state = {
  searchIndex: null,
  picked: null, // { code, name, market }
  amount: null, // 정수 또는 null
  reason: 0,
  shownE: null,
  justBought: null, // { path, cutoffChanged } — 영수증을 한 번 그리면 지운다
  lastResults: [],
  active: -1,
  screen: null,
};

// ---------- 공통 ----------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c !== null && c !== undefined && c !== false) node.append(c);
  }
  return node;
}

function today() {
  return kstToday(Date.now());
}

function setFooterDate(stocks) {
  $("data-date").textContent = stocks ? dateText(stocks.date, today()) : "전일";
}

function goBuy() {
  history.pushState(null, "", "/");
  route();
}

function showScreen(name, title, focus) {
  const changed = state.screen !== null && state.screen !== name;
  state.screen = name;
  $("buy").hidden = name !== "buy";
  $("result").hidden = name !== "result";
  document.title = title;
  if (changed || focus) document.querySelector(`#${name} h1`)?.focus();
}

// ---------- 사는 화면 ----------

function renderSearchResults(query, composing) {
  const status = $("search-status");
  const list = $("results");
  const input = $("q");
  if (!state.searchIndex) {
    if (!$("stocks-retry").hidden) return;
    status.textContent = "종목 목록을 불러오는 중이에요";
    return;
  }
  if (!query.trim()) {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    status.textContent = "종목 이름이나 코드를 입력해 주세요";
    return;
  }
  const { results, more } = search(state.searchIndex, query);
  if (!results.length && composing && state.lastResults.length) return;
  state.lastResults = results;
  state.active = -1;
  input.removeAttribute("aria-activedescendant");
  list.replaceChildren(
    ...results.map((s, i) =>
      el(
        "div",
        { role: "option", id: `opt-${i}`, "aria-selected": "false", onclick: () => pick(s) },
        s.name,
        el("span", { class: "option-meta" }, `${s.code} · ${s.market}`),
      ),
    ),
  );
  list.hidden = !results.length;
  input.setAttribute("aria-expanded", String(results.length > 0));
  if (!results.length) {
    status.textContent = `'${query.trim()}'에 맞는 종목이 없어요. 국내 상장 주식만 있어요(ETF·ETN 제외).`;
  } else {
    status.textContent = more ? "더 있어요. 조금 더 입력해 보세요" : `${results.length}개 찾았어요`;
  }
}

function setActive(i) {
  const opts = $("results").children;
  if (!opts.length) return;
  state.active = (i + opts.length) % opts.length;
  for (const [j, o] of [...opts].entries())
    o.setAttribute("aria-selected", String(j === state.active));
  opts[state.active].scrollIntoView({ block: "nearest" });
  $("q").setAttribute("aria-activedescendant", opts[state.active].id);
}

function closeList() {
  $("results").hidden = true;
  $("q").setAttribute("aria-expanded", "false");
  $("q").removeAttribute("aria-activedescendant");
}

function pick(s) {
  state.picked = s;
  $("q").value = s.name;
  closeList();
  $("search-status").textContent = "";
  renderPicked();
  updateBuyButton();
  $("amount").focus();
}

/** 사는 화면 첫 문장의 빈칸: "오늘 [삼성전자]를 [100만원]어치 샀다 치자." */
function renderSentence() {
  const name = state.picked?.name ?? "어떤 주식";
  const stock = $("slot-stock");
  stock.textContent = name;
  stock.classList.toggle("empty", !state.picked);
  $("slot-josa").textContent = withJosa(name, "을", "를").slice(name.length);
  const amount = $("slot-amount");
  const ok = state.amount !== null && !amountError();
  amount.textContent = ok ? wonKorean(state.amount) : "얼마";
  amount.classList.toggle("empty", !ok);
}

function renderPicked() {
  renderSentence();
  const box = $("picked");
  const b = cachedBundle();
  if (!state.picked || !b) {
    box.hidden = true;
    return;
  }
  const s = stockOf(b.stocks, state.picked.code);
  box.replaceChildren(
    el("strong", {}, state.picked.name),
    el("div", { class: "hint" }, `${state.picked.code} · ${state.picked.market}`),
    s ? el("div", {}, `${dateText(b.stocks.date, today())} 종가 ${won(s.price)}`) : null,
    s ? el("div", {}, `전일 대비 ${changeText(s.rate)}`) : null,
  );
  box.hidden = false;
}

function amountError() {
  if (state.amount === null) return "";
  if (state.amount < 1) return "1원 이상 입력해 주세요";
  if (state.amount >= MAX_AMOUNT) return "1조원보다 적게 입력해 주세요";
  return "";
}

function renderAmount(caretDigitsFromRight) {
  const input = $("amount");
  input.value = state.amount === null ? "" : comma(state.amount);
  $("amount-korean").textContent = state.amount ? wonKorean(state.amount) : "";
  $("amount-error").textContent = amountError();
  renderSentence();
  if (caretDigitsFromRight !== undefined && document.activeElement === input) {
    let pos = input.value.length;
    let digits = 0;
    while (pos > 0 && digits < caretDigitsFromRight) {
      pos--;
      if (/\d/.test(input.value[pos])) digits++;
    }
    input.setSelectionRange(pos, pos);
  }
  updateBuyButton();
}

let amountFlash = 0;
function onAmountInput(e) {
  const input = e.target;
  const raw = input.value
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,\s원]/g, "");
  const caret = input.selectionStart ?? input.value.length;
  const right = input.value.slice(caret).replace(/[^0-9０-９]/g, "").length;
  if (/[^0-9]/.test(raw)) {
    renderAmount(right);
    $("amount-error").textContent = "숫자만 입력해 주세요";
    clearTimeout(amountFlash);
    amountFlash = setTimeout(() => {
      $("amount-error").textContent = amountError();
    }, 2000);
    return;
  }
  const digits = raw.replace(/^0+(?=\d)/, "");
  state.amount = digits === "" ? null : Number(digits);
  renderAmount(right);
}

function renderReasons() {
  const box = $("reason-chips");
  box.replaceChildren(
    ...REASONS.slice(1).map((text, i) =>
      el(
        "button",
        {
          type: "button",
          class: "chip",
          "aria-pressed": String(state.reason === i + 1),
          onclick: () => {
            state.reason = state.reason === i + 1 ? 0 : i + 1;
            renderReasons();
          },
        },
        text,
      ),
    ),
  );
}

let guideTimer = 0;
function renderGuide() {
  const g = buyGuide(Date.now(), loadedHolidays);
  state.shownE = g.e;
  $("guide").textContent = g.text;
  clearTimeout(guideTimer);
  guideTimer = setTimeout(renderGuide, Math.min(60000, msUntilNextBoundary(Date.now()) + 50));
}

function buyBlocker() {
  if (!state.picked) return "종목을 골라 주세요";
  if (state.amount === null) return "금액을 입력해 주세요";
  return amountError();
}

function updateBuyButton() {
  const why = buyBlocker();
  $("buy-btn").setAttribute("aria-disabled", String(Boolean(why)));
  $("buy-why").textContent = why;
  renderWhatIfBox();
}

// ---------- 그때 샀다면 칸 (docs/spec/what-if.md 사는 화면) ----------

let whatIfHistoryIndex;

function ymdToInput(ymd) {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

function whatIfRange() {
  const b = cachedBundle();
  if (!b) return null;
  return selectableRange(b.index, whatIfHistoryIndex, b.stocks.date);
}

function renderWhatIfBox() {
  const range = whatIfRange();
  const blocker = buyBlocker();
  const t = today();
  for (const btn of document.querySelectorAll("[data-years]")) {
    const date = yearsAgo(t, Number(btn.dataset.years));
    const outOfRange = !range || date < range.start;
    btn.setAttribute("aria-disabled", String(Boolean(blocker) || outOfRange));
    // 시세 API 자료는 2020-01-02부터다. 백필이 거기서 멈추면(no_data) "아직"이 아니다.
    const done = whatIfHistoryIndex?.stop_reason === "no_data";
    const missing = done
      ? `${btn.dataset.years}년 전 시세는 없어요`
      : `아직 ${btn.dataset.years}년 전 자료가 없어요`;
    btn.dataset.why = blocker || (outOfRange ? missing : "");
  }
  const input = $("whatif-date");
  if (range) {
    input.min = ymdToInput(range.start);
    input.max = ymdToInput(range.end);
    $("whatif-range").textContent =
      `${dateText(range.start, t)}부터 ${dateText(range.end, t)}까지 고를 수 있어요.`;
  }
  $("whatif-why").textContent = blocker;
  renderMonthlyBox(range, blocker, t);
}

// ---------- 매달 샀다면 칸 (docs/spec/monthly.md 사는 화면) ----------

function monthToInput(month) {
  return `${month.slice(0, 4)}-${month.slice(4, 6)}`;
}

function renderMonthlyBox(range, blocker, t) {
  const first = range?.start?.slice(0, 6);
  const last = range?.end?.slice(0, 6);
  for (const btn of document.querySelectorAll("[data-from-years]")) {
    const month = monthsAgo(t, Number(btn.dataset.fromYears));
    const outOfRange = !first || month < first;
    btn.setAttribute("aria-disabled", String(Boolean(blocker) || outOfRange));
    btn.dataset.why =
      blocker || (outOfRange ? `아직 ${btn.dataset.fromYears}년 전 자료가 없어요` : "");
  }
  const input = $("monthly-start");
  if (first) {
    input.min = monthToInput(first);
    input.max = monthToInput(last);
  }
  $("monthly-why").textContent = blocker;
}

function goMonthly(month) {
  const range = whatIfRange();
  const first = range?.start?.slice(0, 6);
  const last = range?.end?.slice(0, 6);
  const why =
    buyBlocker() || (!first || month < first || month > last ? "그 달은 고를 수 없어요" : "");
  if (why) {
    $("monthly-why").textContent = why;
    return;
  }
  const link = { code: state.picked.code, month, amount: state.amount };
  history.pushState(null, "", monthlyPath(link));
  route();
}

function goWhatIf(date) {
  const range = whatIfRange();
  const why =
    buyBlocker() ||
    (!range || date < range.start || date > range.end ? "그 날짜는 고를 수 없어요" : "");
  if (why) {
    $("whatif-why").textContent = why;
    return;
  }
  const link = { code: state.picked.code, date, amount: state.amount };
  history.pushState(null, "", whatIfPath(link));
  route();
}

async function initWhatIfBox() {
  try {
    whatIfHistoryIndex = await loadHistoryFile("index.json");
  } catch {
    whatIfHistoryIndex = null;
  }
  renderWhatIfBox();
}

function onBuy() {
  if (buyBlocker()) return;
  const g = buyGuide(Date.now(), loadedHolidays);
  const link = {
    code: state.picked.code,
    date: g.base,
    amount: state.amount,
    reason: state.reason,
  };
  state.justBought = { path: linkPath(link), cutoffChanged: g.e !== state.shownE };
  state.picked = null;
  $("q").value = "";
  renderPicked();
  updateBuyButton();
  history.pushState(null, "", linkPath(link));
  route();
}

let loadedHolidays = null;

async function initBuyData(noCache = false) {
  $("stocks-retry").hidden = true;
  $("search-status").textContent = "종목 목록을 불러오는 중이에요";
  try {
    const b = await loadBundle(noCache);
    state.searchIndex = buildIndex(b.stocks.items);
    setFooterDate(b.stocks);
    renderSearchResults($("q").value, false);
    renderPicked();
    renderWhatIfBox();
    initWhatIfBox();
  } catch {
    $("search-status").textContent = "종목 목록을 불러오지 못했어요";
    $("stocks-retry").hidden = false;
  }
}

function setupBuy() {
  const q = $("q");
  q.addEventListener("input", (e) => {
    state.picked = null;
    renderPicked();
    updateBuyButton();
    renderSearchResults(q.value, e.isComposing);
  });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if ($("results").hidden && state.lastResults.length) {
        $("results").hidden = false;
        q.setAttribute("aria-expanded", "true");
      }
      setActive(state.active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(state.active - 1);
    } else if (e.key === "Enter" && state.active >= 0) {
      e.preventDefault();
      pick(state.lastResults[state.active]);
    } else if (e.key === "Escape") {
      closeList();
    }
  });
  $("stocks-retry").addEventListener("click", () => initBuyData(true));
  $("amount").addEventListener("input", onAmountInput);
  for (const chip of document.querySelectorAll("[data-add]")) {
    chip.addEventListener("click", () => {
      state.amount = (state.amount ?? 0) + Number(chip.dataset.add);
      renderAmount();
    });
  }
  $("buy-btn").addEventListener("click", onBuy);
  for (const btn of document.querySelectorAll("[data-years]")) {
    btn.addEventListener("click", () => {
      if (btn.getAttribute("aria-disabled") === "true") {
        $("whatif-why").textContent = btn.dataset.why;
        return;
      }
      goWhatIf(yearsAgo(today(), Number(btn.dataset.years)));
    });
  }
  $("whatif-go").addEventListener("click", () => {
    const v = $("whatif-date").value.replaceAll("-", "");
    if (!/^\d{8}$/.test(v)) {
      $("whatif-why").textContent = buyBlocker() || "날짜를 골라 주세요";
      return;
    }
    goWhatIf(v);
  });
  for (const btn of document.querySelectorAll("[data-from-years]")) {
    btn.addEventListener("click", () => {
      if (btn.getAttribute("aria-disabled") === "true") {
        $("monthly-why").textContent = btn.dataset.why;
        return;
      }
      goMonthly(monthsAgo(today(), Number(btn.dataset.fromYears)));
    });
  }
  $("monthly-go").addEventListener("click", () => {
    const v = $("monthly-start").value.replace("-", "");
    if (!/^\d{6}$/.test(v)) {
      $("monthly-why").textContent = buyBlocker() || "시작 달을 골라 주세요(예: 2021-03)";
      return;
    }
    goMonthly(v);
  });
  renderReasons();
  renderAmount();
  renderGuide();
}

// ---------- 결과 화면 ----------

function actions(...buttons) {
  return el("div", { class: "actions" }, ...buttons);
}

function buyAgainButton(label = "나도 가짜로 사보기") {
  return el("button", { type: "button", class: "secondary", onclick: goBuy }, label);
}

function messageScreen(title, detail, button) {
  return [
    el("h1", { tabindex: "-1" }, title),
    detail ? el("p", {}, detail) : null,
    actions(button),
  ];
}

function shareButton(label, getShare) {
  const status = el("p", { class: "hint", "aria-live": "polite" });
  let busy = false;
  const button = el(
    "button",
    {
      type: "button",
      class: "primary",
      onclick: () => {
        if (busy) return;
        const { text, url } = getShare();
        const fallback = () =>
          Promise.resolve()
            .then(() => navigator.clipboard.writeText(`${text}\n${url}`))
            .then(() => {
              status.textContent = "링크를 복사했어요";
            })
            .catch(() => {
              const box = el("input", {
                type: "text",
                readonly: "",
                value: url,
                "aria-label": "결과 링크",
              });
              status.replaceChildren("길게 눌러 복사해 주세요", box);
              box.focus();
              box.select();
            })
            .finally(() => {
              busy = false;
            });
        busy = true;
        if (navigator.share) {
          navigator
            .share({ title: SERVICE_NAME, text, url })
            .then(() => {
              busy = false;
            })
            .catch((err) => {
              if (err?.name === "AbortError") busy = false;
              else fallback();
            });
        } else {
          fallback();
        }
      },
    },
    label,
  );
  return [button, status];
}

function receiptRows(link) {
  return el(
    "dl",
    {},
    el("dt", {}, "금액"),
    el("dd", {}, `${won(link.amount)} (${wonKorean(link.amount)})`),
    link.reason ? el("dt", {}, "사고 싶었던 이유") : null,
    link.reason ? el("dd", {}, REASONS[link.reason]) : null,
    el("dt", {}, "실제로 나간 돈"),
    el("dd", {}, "0원"),
  );
}

function stockTitle(link, named) {
  return named ? `${named.name} (${link.code} · ${named.market})` : link.code;
}

function renderPending(link, named, fillDate, holidays, just) {
  const t = today();
  const { fillLine, whenLine } = receiptLines(link, fillDate, holidays, t, just?.cutoffChanged);
  const [share, shareStatus] = shareButton("링크 공유하기", () => ({
    text: `${named?.name ?? link.code} 가짜로 샀어요. 참길 잘했을까요?`,
    url: linkUrl(link),
  }));
  return [
    el("h1", { tabindex: "-1" }, "가짜 매수 영수증"),
    el(
      "div",
      { class: "receipt" },
      el("span", { class: `stamp${just ? " just" : ""}` }, "가짜 매수 완료"),
      el("p", { class: "stock" }, stockTitle(link, named)),
      receiptRows(link),
      el("p", {}, fillLine),
      el("p", {}, whenLine),
    ),
    just
      ? el(
          "p",
          { class: "hint" },
          "이 링크가 영수증이에요. 어디에도 저장되지 않으니 링크를 보관하거나 공유해 두세요.",
        )
      : null,
    actions(share, buyAgainButton(just ? "다른 종목도 사보기" : "나도 가짜로 사보기")),
    shareStatus,
  ];
}

function renderFilled(link, r, holidays, just) {
  const t = today();
  const name = r.named?.name ?? link.code;
  const [share, shareStatus] = shareButton("링크 공유하기", () => ({
    text: `${name} 가짜로 샀어요. 참길 잘했을까요?`,
    url: linkUrl(link),
  }));
  return [
    el("h1", { tabindex: "-1" }, "체결 완료"),
    el(
      "div",
      { class: "receipt" },
      el("span", { class: "stamp" }, "체결 완료"),
      el(
        "p",
        {},
        `${name}, ${dateText(r.fillDate, t)} 종가 ${won(r.fillPrice)}에 가짜로 체결됐어요.`,
      ),
      el("p", {}, filledLine(r.fillDate, holidays, t)),
      receiptRows(link),
    ),
    actions(share, buyAgainButton(just ? "다른 종목도 사보기" : "나도 가짜로 사보기")),
    shareStatus,
  ];
}

let revealedPath = null;

/** 그림일기 연출(/r/)에 쓰는 그날 일기 */
function diaryMeta(link, name, t) {
  return {
    date: `${dateText(link.date, t)} ${"일월화수목금토"[weekday(link.date)]}요일`,
    title: `${withJosa(name, "을", "를")} 참은 날`,
    lines: [
      `오늘 ${withJosa(name, "이", "가")} 너무 사고 싶었다.`,
      link.reason
        ? `${REASONS[link.reason]} ${wonKorean(link.amount)}어치 살 뻔했는데`
        : `${wonKorean(link.amount)}어치 살 뻔했는데`,
      "꾹 참았다. 미래의 나야, 잘했지?",
    ],
  };
}

/** 판정 카드: 뽑기 등급(뽑기 연출에서만 보임), 도장, 수익률, 금액, 기준 날짜 */
function resultCard({ kind, verdict, stamp, pctHundredths, money, basis }) {
  const tier = revealTier(kind, verdict);
  const dir = pctHundredths > 0 ? "up" : pctHundredths < 0 ? "down" : "flat";
  return el(
    "div",
    { class: `result-card ${dir}` },
    el("p", { class: "tier-label" }, TIER_LABEL[tier]),
    el("p", { class: "stamp" }, stamp),
    el("p", { class: "big-pct" }, pctText(pctHundredths)),
    money ? el("p", { class: "money" }, money) : null,
    el("p", { class: "hint" }, basis),
  );
}

/** 결과 공개 연출. 같은 주소를 이 화면에서 이미 열어 봤으면(다시 그릴 때) 연출 없이 */
function withReveal(kind, verdict, card, announce, rest, meta) {
  const path = location.pathname;
  return revealResult({
    card,
    rest,
    style: revealedPath === path ? "none" : pickRevealStyle(location.search, kind),
    tier: revealTier(kind, verdict),
    meta,
    onRevealed: () => {
      revealedPath = path;
      $("result-status").textContent = announce;
    },
  });
}

function renderOutcome(link, r) {
  const t = today();
  const name = r.named?.name ?? link.code;
  const verdict = VERDICT_TEXT[r.verdict];
  const pct = pctText(r.pctHundredths);
  const adjusted = r.factor !== 1;
  const adjFillWon = Math.sign(r.adjustedFill) * Math.round(Math.abs(r.adjustedFill));
  const [share, shareStatus] = shareButton("결과 공유하기", () => ({
    text: `${name} 참았더니 ${pct}, ${verdict}`,
    url: linkUrl(link, r.current.date),
  }));
  const card = resultCard({
    kind: "result",
    verdict: r.verdict,
    stamp: verdict,
    pctHundredths: r.pctHundredths,
    money:
      r.verdict === "good"
        ? `피한 손실 ${won(Math.abs(r.diff))}`
        : r.verdict === "missed"
          ? `놓친 수익 ${won(r.diff)}`
          : null,
    basis: `${dateText(r.current.date, t)} 종가 기준`,
  });
  const heading = el(
    "h1",
    { tabindex: "-1", class: "result-q" },
    `${withJosa(name, "을", "를")} ${wonKorean(link.amount)}어치 샀다 친 결과`,
  );
  return [
    heading,
    ...withReveal(
      "result",
      r.verdict,
      card,
      `${verdict}, ${pct}`,
      [
        el(
          "div",
          { class: "receipt" },
          el(
            "dl",
            {},
            el("dt", {}, "체결가"),
            el(
              "dd",
              {},
              adjusted
                ? `${won(r.fillPrice)} → 맞춘 체결가 ${won(adjFillWon)}`
                : `${won(r.fillPrice)} (${dateText(r.fillDate, t)} 종가)`,
            ),
            el("dt", {}, "최근 종가"),
            el("dd", {}, `${won(r.current.price)} (${dateText(r.current.date, t)})`),
            el("dt", {}, "금액"),
            el("dd", {}, `${won(link.amount)}${link.reason ? ` · ${REASONS[link.reason]}` : ""}`),
          ),
          adjusted ? el("p", { class: "hint" }, "그사이 분할 등을 반영했어요") : null,
          r.current.inactive
            ? el(
                "p",
                { class: "hint" },
                `${dateText(r.current.date, t)} 이후 거래가 없어 그날 종가로 계산했어요`,
              )
            : null,
          el("p", {}, elapsedText(link.date, t)),
        ),
        actions(share, buyAgainButton()),
        shareStatus,
      ],
      diaryMeta(link, name, t),
    ),
  ];
}

function renderLoading(link) {
  return [
    el("h1", { tabindex: "-1" }, "불러오는 중이에요"),
    el("div", { class: "receipt" }, el("p", {}, link.code), receiptRows(link)),
  ];
}

let resultToken = 0;
let firstDraw = true;

async function showResult(link, noCache = false) {
  const token = ++resultToken;
  const box = $("result");
  const just = state.justBought?.path === linkPath(link) ? state.justBought : null;
  const draw = (nodes, title) => {
    if (token !== resultToken) return;
    box.replaceChildren(...nodes.filter(Boolean));
    $("result-status").textContent = box.querySelector("h1")?.textContent ?? "";
    showScreen("result", title, !firstDraw);
    firstDraw = false;
  };
  const t = today();
  const titleFor = (named) => `${named?.name ?? link.code} · ${SERVICE_NAME}`;

  if (link.date > addDays(t, 1)) {
    draw(messageScreen("아직 오지 않은 날짜의 링크예요", null, buyAgainButton()), SERVICE_NAME);
    return;
  }
  draw(renderLoading(link), titleFor(null));

  const holidaysP = loadHolidays();
  if (isCertainlyPending(link, t)) {
    // index.json을 기다리지 않는다. 종목명은 stocks.json(없으면 이미 받은 inactive)에서만 찾는다
    let named = null;
    try {
      named = nameOf(link.code, await loadStocks(), cachedBundle()?.inactive);
    } catch {
      // 종목명 없이 코드로 그린다
    }
    const holidays = await within(holidaysP, 1500);
    if (just) state.justBought = null;
    draw(renderPending(link, named, null, holidays, just), titleFor(named));
    return;
  }

  const knownHolidays = cachedHolidays() ?? (await within(holidaysP, 300));
  const g = nextExpectedTradingDay(link.date, knownHolidays);
  const prefetch = g < t ? loadClose(g, noCache).catch(() => null) : null;
  let b;
  try {
    b = await loadBundle(noCache);
  } catch {
    draw(retryScreen(link), SERVICE_NAME);
    return;
  }
  setFooterDate(b.stocks);
  const holidays = await within(holidaysP, 1500);
  const ctx = { today: t, ...b };
  if (b.index.v === 1) {
    const fillDate = fillDateOf(b.index, link.date);
    if (fillDate && b.stocks.date >= fillDate) {
      try {
        ctx.close = (g === fillDate && (await prefetch)) || (await loadClose(fillDate, noCache));
      } catch {
        draw(retryScreen(link), SERVICE_NAME);
        return;
      }
    }
  }
  const r = resolve(link, ctx);
  const title = titleFor(r.named);
  if (just) state.justBought = null;
  switch (r.state) {
    case "future":
      draw(messageScreen("아직 오지 않은 날짜의 링크예요", null, buyAgainButton()), SERVICE_NAME);
      break;
    case "version":
      draw(
        messageScreen(
          "새 버전이 나왔어요. 다시 열어 주세요",
          null,
          el(
            "button",
            { type: "button", class: "primary", onclick: () => location.reload() },
            "다시 열기",
          ),
        ),
        SERVICE_NAME,
      );
      break;
    case "nodata":
      draw(messageScreen("이 날짜의 시세 자료가 없어요", null, buyAgainButton()), title);
      break;
    case "pending":
      draw(renderPending(link, r.named, r.fillDate, holidays, just), title);
      break;
    case "nofill":
      draw(messageScreen("이 종목의 체결 가격을 찾을 수 없어요", null, buyAgainButton()), title);
      break;
    case "nostock":
      draw(messageScreen("종목 정보를 찾을 수 없어요", null, buyAgainButton()), title);
      break;
    case "filled":
      draw(renderFilled(link, r, holidays, just), title);
      break;
    default:
      draw(renderOutcome(link, r), title);
  }
}

function retryScreen(link) {
  return messageScreen(
    "불러오지 못했어요",
    null,
    el(
      "button",
      { type: "button", class: "primary", onclick: () => showResult(link, true) },
      "다시 시도",
    ),
  );
}

// ---------- 그때 샀다면 결과 ----------

function prefillBuy(link, named) {
  const b = cachedBundle();
  const s = b && stockOf(b.stocks, link.code);
  if (s) {
    state.picked = { code: link.code, name: named?.name ?? s.name, market: s.market };
    $("q").value = state.picked.name;
  }
  state.amount = link.amount;
  renderPicked();
  renderAmount();
  goBuy();
}

function whatIfButtons(link, named, share) {
  return actions(
    share,
    el(
      "button",
      { type: "button", class: "secondary", onclick: () => prefillBuy(link, named) },
      "다른 날짜로 보기",
    ),
    buyAgainButton("가짜로 사보기"),
  );
}

function renderWhatIfResult(link, r) {
  const t = today();
  const name = r.named?.name ?? link.code;
  const ago = aboutAgo(link.date, t);
  const pct = pctText(r.pctHundredths);
  const verdict = WHATIF_VERDICT[r.verdict];
  const adjusted = r.factor !== 1;
  const adjFillWon = Math.sign(r.adjustedFill) * Math.round(Math.abs(r.adjustedFill));
  const [share, shareStatus] = shareButton("결과 공유하기", () => ({
    text: whatIfTitle(link, r, t),
    url: whatIfUrl(link, r.current.date),
  }));
  const fillNote =
    r.fillDate === link.date
      ? dateText(r.fillDate, t)
      : `${dateText(r.fillDate, t)}, 고른 날 다음 거래일`;
  const card = resultCard({
    kind: "whatif",
    verdict: r.verdict,
    stamp: verdict,
    pctHundredths: r.pctHundredths,
    money:
      r.verdict === "missed"
        ? `벌었을 돈 ${won(r.diff)}`
        : r.verdict === "good"
          ? `날렸을 돈 ${won(Math.abs(r.diff))}`
          : null,
    basis: `${dateText(r.current.date, t)} 종가 기준`,
  });
  const heading = el(
    "h1",
    { tabindex: "-1", class: "result-q" },
    `${dateText(link.date, t)}${ago ? `(${ago})` : ""}에 ${withJosa(name, "을", "를")} ${wonKorean(link.amount)}어치 샀다면?`,
  );
  return [
    heading,
    ...withReveal(
      "whatif",
      r.verdict,
      card,
      `${verdict}, ${pct}`,
      [
        el(
          "div",
          { class: "receipt" },
          el(
            "dl",
            {},
            el("dt", {}, "그날 종가"),
            el(
              "dd",
              {},
              adjusted
                ? `${won(r.fillPrice)} → 맞춘 값 ${won(adjFillWon)} (${fillNote})`
                : `${won(r.fillPrice)} (${fillNote})`,
            ),
            el("dt", {}, "최근 종가"),
            el("dd", {}, `${won(r.current.price)} (${dateText(r.current.date, t)})`),
            el("dt", {}, "금액"),
            el("dd", {}, won(link.amount)),
          ),
          adjusted ? el("p", { class: "hint" }, "그사이 분할·감자 등을 반영했어요") : null,
          r.current.inactive
            ? el(
                "p",
                { class: "hint" },
                `${dateText(r.current.date, t)} 이후 거래가 없어 그날 종가로 계산했어요`,
              )
            : null,
          el("p", { class: "hint" }, "배당은 빼고 계산했어요."),
        ),
        whatIfButtons(link, r.named, share),
        shareStatus,
      ],
      { from: link.date, to: r.current.date },
    ),
  ];
}

async function showWhatIf(link, noCache = false) {
  const token = ++resultToken;
  const box = $("result");
  const draw = (nodes, title) => {
    if (token !== resultToken) return;
    box.replaceChildren(...nodes.filter(Boolean));
    $("result-status").textContent = box.querySelector("h1")?.textContent ?? "";
    showScreen("result", title, !firstDraw);
    firstDraw = false;
  };
  const t = today();
  const message = (title, named, detail) => {
    const nodes = [el("h1", { tabindex: "-1" }, title), detail ? el("p", {}, detail) : null];
    nodes.push(whatIfButtons(link, named, null));
    return nodes;
  };
  const retry = () =>
    messageScreen(
      "불러오지 못했어요",
      null,
      el(
        "button",
        { type: "button", class: "primary", onclick: () => showWhatIf(link, true) },
        "다시 시도",
      ),
    );
  if (link.date >= t) {
    draw(message("아직 오지 않은 날짜예요", null), SERVICE_NAME);
    return;
  }
  draw([el("h1", { tabindex: "-1" }, "불러오는 중이에요")], SERVICE_NAME);
  let live;
  let historyData = null;
  try {
    live = await loadBundle(noCache);
    setFooterDate(live.stocks);
    if (live.index.v === 1 && needsHistory(link, live.index)) {
      const hIndex = await loadHistoryFile("index.json");
      if (hIndex) {
        const part = await loadHistoryFile(`adjust/${link.code[0]}.json`);
        historyData = { index: hIndex, adjust: part ?? {} };
      }
    }
  } catch {
    draw(retry(), SERVICE_NAME);
    return;
  }
  const ctx = { today: t, live, history: historyData };
  if (live.index.v === 1 && (!historyData || historyData.index.v === 1)) {
    const view = mergedView(live, historyData);
    const fill = whatIfFillDate(view, link.date);
    if (fill && fill >= view.start && live.stocks.date >= fill) {
      try {
        ctx.close = (await loadClosePath(view.closePath(fill), noCache)) ?? undefined;
      } catch {
        draw(retry(), SERVICE_NAME);
        return;
      }
    }
  }
  const r = resolveWhatIf(link, ctx);
  const name = r.named?.name ?? link.code;
  const title = `${name} 그때 샀다면 · ${SERVICE_NAME}`;
  const start = r.start ? dateText(r.start, t) : "";
  switch (r.state) {
    case "future":
      draw(message("아직 오지 않은 날짜예요", r.named), title);
      break;
    case "version":
      draw(
        messageScreen(
          "새 버전이 나왔어요. 다시 열어 주세요",
          null,
          el(
            "button",
            { type: "button", class: "primary", onclick: () => location.reload() },
            "다시 열기",
          ),
        ),
        SERVICE_NAME,
      );
      break;
    case "before":
      draw(
        message(
          r.reason === "no_data"
            ? "그 날짜 시세 자료는 없어요"
            : r.reason === "gave_up"
              ? "그 이전 시세는 받지 못했어요"
              : "아직 그 날짜 자료를 모으는 중이에요",
          r.named,
          `${start} 이후로 골라 보세요.`,
        ),
        title,
      );
      break;
    case "notyet":
      draw(message("아직 그날 시세가 없어요", r.named), title);
      break;
    case "noprice":
      draw(
        message("그날은 이 종목 시세가 없어요", r.named, "상장 전이거나 거래가 없던 날이에요."),
        title,
      );
      break;
    case "nostock":
      draw(message("종목 정보를 찾을 수 없어요", r.named), title);
      break;
    case "sameday":
      draw(message("그날이 마지막 종가예요", r.named, "더 앞 날짜로 골라 보세요."), title);
      break;
    default:
      draw(renderWhatIfResult(link, r), title);
  }
}

// ---------- 매달 샀다면 결과 (docs/spec/monthly.md) ----------

/** "2025년 10월" (연도를 늘 붙인다) */
function fullMonth(ymd) {
  return `${Number(ymd.slice(0, 4))}년 ${Number(ymd.slice(4, 6))}월`;
}

function monthlyButtons(link, named, share) {
  return actions(
    share,
    el(
      "button",
      { type: "button", class: "secondary", onclick: () => prefillBuy(link, named) },
      "다른 기간으로 보기",
    ),
    buyAgainButton("가짜로 사보기"),
  );
}

function renderMonthlyResult(link, r) {
  const t = today();
  const name = r.named?.name ?? link.code;
  const pct = pctText(r.pctHundredths);
  const verdict = WHATIF_VERDICT[r.verdict];
  const [share, shareStatus] = shareButton("결과 공유하기", () => ({
    text: monthlyTitle(link, r, t),
    url: monthlyUrl(link, r.current.date),
  }));
  const card = resultCard({
    kind: "monthly",
    verdict: r.verdict,
    stamp: verdict,
    pctHundredths: r.pctHundredths,
    money: `넣은 돈 ${won(r.invested)} → 지금 ${won(r.value)}`,
    basis: `${dateText(r.current.date, t)} 종가 기준`,
  });
  const heading = el(
    "h1",
    { tabindex: "-1", class: "result-q" },
    `${monthText(link.month, t)}부터 매달 ${withJosa(name, "을", "를")} ${wonKorean(link.amount)}어치 샀다면?`,
  );
  return [
    heading,
    ...withReveal(
      "monthly",
      r.verdict,
      card,
      `${verdict}, ${pct}`,
      [
        el(
          "div",
          { class: "receipt" },
          el(
            "dl",
            {},
            el("dt", {}, "산 횟수"),
            el("dd", {}, `${r.count}번 (매달 첫 거래일)`),
            el("dt", {}, "산 기간"),
            el("dd", {}, `${fullMonth(r.first)} ~ ${fullMonth(r.last)}`),
            el("dt", {}, "매달"),
            el("dd", {}, won(link.amount)),
            el("dt", {}, r.diff >= 0 ? "벌었을 돈" : "날렸을 돈"),
            el("dd", {}, won(Math.abs(r.diff))),
            el("dt", {}, "최근 종가"),
            el("dd", {}, `${won(r.current.price)} (${dateText(r.current.date, t)})`),
          ),
          r.skipped
            ? el("p", { class: "hint" }, `시세가 없던 ${r.skipped}개월은 건너뛰었어요`)
            : null,
          r.adjusted ? el("p", { class: "hint" }, "그사이 분할·감자 등을 반영했어요") : null,
          r.current.inactive
            ? el(
                "p",
                { class: "hint" },
                `${dateText(r.current.date, t)} 이후 거래가 없어 그날 종가로 계산했어요`,
              )
            : null,
          el("p", { class: "hint" }, "소수점 단위로 샀다고 치고, 배당은 빼고 계산했어요."),
        ),
        monthlyButtons(link, r.named, share),
        shareStatus,
      ],
      { from: r.first, to: r.current.date },
    ),
  ];
}

async function showMonthly(link, noCache = false) {
  const token = ++resultToken;
  const box = $("result");
  const draw = (nodes, title) => {
    if (token !== resultToken) return;
    box.replaceChildren(...nodes.filter(Boolean));
    $("result-status").textContent = box.querySelector("h1")?.textContent ?? "";
    showScreen("result", title, !firstDraw);
    firstDraw = false;
  };
  const t = today();
  const message = (title, named, detail) => [
    el("h1", { tabindex: "-1" }, title),
    detail ? el("p", {}, detail) : null,
    monthlyButtons(link, named, null),
  ];
  const retry = () =>
    messageScreen(
      "불러오지 못했어요",
      null,
      el(
        "button",
        { type: "button", class: "primary", onclick: () => showMonthly(link, true) },
        "다시 시도",
      ),
    );
  draw([el("h1", { tabindex: "-1" }, "불러오는 중이에요")], SERVICE_NAME);
  let live;
  let historyData = null;
  let monthly = null;
  try {
    const monthlyP = loadMonthly(link.code, noCache);
    live = await loadBundle(noCache);
    setFooterDate(live.stocks);
    if (live.index.v === 1 && monthlyNeedsHistory(link, live.index)) {
      const hIndex = await loadHistoryFile("index.json");
      if (hIndex) {
        const part = await loadHistoryFile(`adjust/${link.code[0]}.json`);
        historyData = { index: hIndex, adjust: part ?? {} };
      }
    }
    monthly = await monthlyP;
  } catch {
    draw(retry(), SERVICE_NAME);
    return;
  }
  const r = resolveMonthly(link, { today: t, live, history: historyData, monthly });
  const name = r.named?.name ?? link.code;
  const title = `${name} 매달 샀다면 · ${SERVICE_NAME}`;
  switch (r.state) {
    case "future":
      draw(message("아직 오지 않은 달이에요", r.named), title);
      break;
    case "version":
      draw(
        messageScreen(
          "새 버전이 나왔어요. 다시 열어 주세요",
          null,
          el(
            "button",
            { type: "button", class: "primary", onclick: () => location.reload() },
            "다시 열기",
          ),
        ),
        SERVICE_NAME,
      );
      break;
    case "before":
      draw(
        message(
          r.reason === "no_data" ? "그 달 시세 자료는 없어요" : "아직 그 달 자료를 모으는 중이에요",
          r.named,
          `${monthText(r.start.slice(0, 6), t)} 이후로 골라 보세요.`,
        ),
        title,
      );
      break;
    case "notyet":
      draw(message("아직 계산할 시세가 없어요", r.named, "조금 뒤에 다시 열어 주세요."), title);
      break;
    case "noprice":
      draw(
        message("그 기간에는 이 종목 시세가 없어요", r.named, "상장 뒤의 달로 골라 보세요."),
        title,
      );
      break;
    case "nostock":
      draw(message("종목 정보를 찾을 수 없어요", r.named), title);
      break;
    case "sameday":
      draw(message("아직 한 번밖에 안 샀어요", r.named, "더 앞의 달로 골라 보세요."), title);
      break;
    default:
      draw(renderMonthlyResult(link, r), title);
  }
}

// ---------- 화면 고르기 ----------

function route() {
  const where = parseLocation(location.pathname, location.hash);
  if (where.kind === "result") {
    showResult(where.link);
    return;
  }
  if (where.kind === "whatif") {
    showWhatIf(where.link);
    return;
  }
  if (where.kind === "monthly") {
    showMonthly(where.link);
    return;
  }
  resultToken++; // 아직 끝나지 않은 결과 화면이 나중에 덮어쓰지 않게
  if (where.kind === "invalid") {
    $("result").replaceChildren(
      ...messageScreen(
        "링크가 올바르지 않아요",
        "주소가 잘렸거나 바뀐 것 같아요",
        buyAgainButton("가짜로 사러 가기"),
      ),
    );
    $("result-status").textContent = "링크가 올바르지 않아요";
    showScreen("result", SERVICE_NAME, !firstDraw);
  } else {
    showScreen("buy", SERVICE_NAME);
    renderGuide();
  }
  firstDraw = false;
}

async function start() {
  setupBuy();
  window.addEventListener("popstate", route);
  window.addEventListener("hashchange", route);
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    renderGuide();
    if (await refreshIfStale()) {
      const b = cachedBundle();
      state.searchIndex = buildIndex(b.stocks.items);
      setFooterDate(b.stocks);
      renderPicked();
      loadedHolidays = await loadHolidays();
      route();
    }
  });
  route();
  loadHolidays().then((h) => {
    loadedHolidays = h;
    renderGuide();
  });
  initBuyData();
}

start();
