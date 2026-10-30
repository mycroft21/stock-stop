// 결과 공개 연출(docs/spec/screens.md 결과 공개 연출): 긁는 복권, 표지 뜯기, 캡슐 뽑기, 그림일기(/r/), 타임머신(/w/) 중 하나.
// 결과 카드 위에 덮개를 올리고, 열리면 나머지(체결가·버튼)를 보인다. 링크·계산과는 무관한 화면 연출이다.

import { yearTicks } from "./lib/reveal.js";

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function node(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

/**
 * card: 결과 카드(판정·수익률). rest: 열린 뒤 보일 노드들.
 * style: scratch | peel | gacha | diary | timemachine | none. tier: ssr | normal | miss. onRevealed: 열린 뒤 한 번.
 * meta: 그림일기 { date, title, lines }, 타임머신 { from, to }(YYYYMMDD).
 * 반환: 화면에 넣을 노드 배열.
 */
export function revealResult({ card, rest, style, tier, meta = {}, onRevealed }) {
  card.classList.add("reveal-card");
  card.setAttribute("tabindex", "-1");
  const stage = node("div", { class: `reveal-stage reveal-${style} tier-${tier}` }, card);
  const after = node("div", { class: "reveal-after" }, ...rest.filter(Boolean));
  let done = false;
  let overlay = null;

  const finish = () => {
    if (done) return;
    done = true;
    const hadFocus =
      stage.contains(document.activeElement) || skip.contains(document.activeElement);
    overlay?.remove();
    skip.remove();
    stage.classList.add("revealed");
    if (style === "gacha" && tier === "miss")
      stage.append(node("div", { class: "kkwang", "aria-hidden": "true" }, "꽝!"));
    after.hidden = false;
    if (hadFocus) card.focus();
    onRevealed?.();
  };
  const skip = node("button", { type: "button", class: "skip", onclick: finish }, "그냥 볼래요");

  if (style === "none" || reduceMotion()) {
    done = true;
    stage.classList.add("revealed");
    queueMicrotask(() => onRevealed?.());
    return [stage, after];
  }
  after.hidden = true;
  overlay = { scratch, peel, gacha, diary, timemachine }[style](stage, finish, meta);
  return [stage, skip, after];
}

/** 긁는 복권: 손가락으로 긁거나 [긁기] 버튼(키보드)으로 약 0.8초 자동 긁기 */
function scratch(stage, finish) {
  const canvas = node("canvas", { "aria-hidden": "true" });
  const btn = node("button", { type: "button", class: "pill" }, "긁기");
  const wrap = node("div", { class: "overlay" }, canvas, btn);
  stage.append(wrap);
  let ctx = null;
  let size = null;
  let strokes = 0;
  const clear = () => {
    canvas.classList.add("fade");
    setTimeout(finish, 300);
  };
  const line = (a, b) => {
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    if (++strokes === 45) clear();
  };
  requestAnimationFrame(() => {
    const r = stage.getBoundingClientRect();
    size = r;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = r.width * dpr;
    canvas.height = r.height * dpr;
    ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    const g = ctx.createLinearGradient(0, 0, r.width, r.height);
    g.addColorStop(0, "#b8bcc4");
    g.addColorStop(0.5, "#eef0f3");
    g.addColorStop(1, "#9ea3ac");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, r.width, r.height);
    ctx.fillStyle = "rgba(0,0,0,.16)";
    ctx.font = "bold 22px sans-serif";
    for (let y = 30; y < r.height; y += 40) {
      for (let x = ((y / 40) % 2) * 40; x < r.width; x += 80) ctx.fillText("뻔", x, y);
    }
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineCap = "round";
    ctx.lineWidth = 40;
  });
  let last = null;
  const at = (e) => {
    const b = canvas.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  canvas.addEventListener("pointerdown", (e) => {
    last = at(e);
    btn.hidden = true;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!last) return;
    const p = at(e);
    line(last, p);
    last = p;
  });
  canvas.addEventListener("pointerup", () => {
    last = null;
  });
  btn.addEventListener("click", () => {
    btn.hidden = true;
    if (!size) return finish();
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      pts.push([i % 2 ? size.width - 20 : 20, 20 + (i * (size.height - 40)) / 12]);
    }
    let i = 1;
    const t = setInterval(() => {
      if (i >= pts.length || !wrap.isConnected) {
        clearInterval(t);
        if (wrap.isConnected) clear();
        return;
      }
      line(pts[i - 1], pts[i]);
      i++;
    }, 60);
  });
  return wrap;
}

/** 표지 뜯기: 누르거나 위로 밀면 표지가 넘어간다(0.7초) */
function peel(stage, finish) {
  const cover = node(
    "button",
    { type: "button", class: "overlay cover" },
    node("b", {}, "결과 봉투"),
    node("span", {}, "눌러서 뜯기 ↑"),
  );
  stage.append(cover);
  let y0 = null;
  let opened = false;
  const open = () => {
    if (opened) return;
    opened = true;
    cover.classList.add("off");
    setTimeout(finish, 650);
  };
  cover.addEventListener("click", open);
  cover.addEventListener("pointerdown", (e) => {
    y0 = e.clientY;
  });
  cover.addEventListener("pointermove", (e) => {
    if (y0 !== null && y0 - e.clientY > 40) {
      y0 = null;
      open();
    }
  });
  return cover;
}

/** 캡슐 뽑기: 레버 → 캡슐 낙하 → 열림 → 카드(약 1.1초) */
function gacha(stage, finish) {
  const balls = ["#ff8fb1", "#7fd3ff", "#ffd36b", "#a98bff", "#8fe3a6", "#ffa36b"].map((c, i) =>
    node("i", {
      style: `background:${c};left:${12 + (i % 3) * 48}px;top:${70 + Math.floor(i / 3) * 34 + (i % 2) * 6}px`,
    }),
  );
  const lever = node("button", {
    type: "button",
    class: "lever",
    "aria-label": "레버 돌려서 뽑기",
  });
  const machine = node(
    "div",
    { class: "overlay machine" },
    node("div", { class: "dome", "aria-hidden": "true" }, ...balls),
    node("div", { class: "base" }, lever),
    node("div", { class: "capsule", "aria-hidden": "true" }),
    node("p", { class: "machine-hint" }, "레버를 돌려 보세요"),
  );
  stage.append(machine);
  lever.addEventListener("click", () => {
    lever.disabled = true;
    machine.classList.add("turn");
    setTimeout(() => machine.classList.add("drop"), 350);
    setTimeout(() => machine.classList.add("open"), 750);
    setTimeout(() => {
      if (machine.isConnected) finish();
    }, 1100);
  });
  return machine;
}

/** 그림일기: 그날 쓴 일기를 보이고, [선생님 확인 받기]를 누르면 장이 넘어가 도장이 보인다(0.65초) */
function diary(stage, finish, meta) {
  const page = node(
    "div",
    { class: "overlay diary-page" },
    node("p", { class: "diary-date" }, meta.date ?? ""),
    node("p", { class: "diary-title" }, `제목: ${meta.title ?? ""}`),
    ...(meta.lines ?? []).map((t) => node("p", { class: "diary-line" }, t)),
  );
  const btn = node("button", { type: "button", class: "pill" }, "선생님 확인 받기");
  page.append(btn);
  stage.append(page);
  btn.addEventListener("click", () => {
    btn.disabled = true;
    page.classList.add("off");
    setTimeout(finish, 650);
  });
  return page;
}

/** 타임머신: [출발]을 누르면 연도판이 그날에서 지금까지 돌아간다(약 1초) */
function timemachine(stage, finish, meta) {
  const from = meta.from ?? "";
  const to = meta.to ?? from;
  const led = (ymd) => [ymd.slice(0, 4), ymd.slice(4, 6), ymd.slice(6, 8)];
  const cells = (parts) => parts.map((p) => node("span", { class: "led" }, p));
  const nowCells = cells(led(from));
  const go = node("button", { type: "button", class: "pill" }, "출발 ▶");
  const panel = node(
    "div",
    { class: "overlay machine-tm" },
    node("p", { class: "tm-label" }, "출발한 날"),
    node("div", { class: "tm-row from" }, ...cells(led(from))),
    node("p", { class: "tm-label" }, "지금"),
    node("div", { class: "tm-row now" }, ...nowCells),
    go,
  );
  stage.append(panel);
  go.addEventListener("click", () => {
    go.disabled = true;
    panel.classList.add("warp");
    const ticks = yearTicks(Number(from.slice(0, 4)), Number(to.slice(0, 4)), 10);
    let i = 0;
    const t = setInterval(() => {
      if (!panel.isConnected) return clearInterval(t);
      nowCells[0].textContent = String(ticks[Math.min(i, ticks.length - 1)]);
      if (++i >= ticks.length) {
        clearInterval(t);
        nowCells[1].textContent = to.slice(4, 6);
        nowCells[2].textContent = to.slice(6, 8);
        panel.classList.add("arrive");
        setTimeout(finish, 350);
      }
    }, 70);
  });
  return panel;
}
