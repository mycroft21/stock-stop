// site/를 주고 /r/*·/w/*·/m/*에 결과별 미리보기 태그를 넣는 서버 (docs/spec/share-preview.md). Node 표준 라이브러리만 쓴다.
// 요청 경로·링크 본문·IP를 로그에 쓰지 않는다. 오류는 err.code만 남긴다.

import { readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { kstToday } from "../site/assets/js/lib/kst.js";
import { parseLocation, SERVICE_NAME } from "../site/assets/js/lib/link.js";
import { monthlyNeedsHistory, resolveMonthly } from "../site/assets/js/lib/monthly.js";
import { monthlyTags, previewTags, validD, whatIfTags } from "../site/assets/js/lib/preview.js";
import { fillDateOf, resolve as resolveLink } from "../site/assets/js/lib/resolve.js";
import {
  mergedView,
  needsHistory,
  resolveWhatIf,
  whatIfFillDate,
} from "../site/assets/js/lib/whatif.js";

const SITE = fileURLToPath(new URL("../site/", import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const COMMON = { "Referrer-Policy": "strict-origin", "X-Content-Type-Options": "nosniff" };

function cacheControl(path) {
  if (/^\/data\/(index|stocks|adjust|inactive|holidays)\.json$/.test(path))
    return "public, max-age=300";
  if (path.startsWith("/data/close/")) return "public, max-age=3600";
  if (path.startsWith("/data/history/close/")) return "public, max-age=86400";
  if (path.startsWith("/data/history/")) return "public, max-age=300";
  if (path.startsWith("/data/monthly/")) return "public, max-age=300";
  if (path.startsWith("/assets/og/")) return "public, max-age=31536000, immutable";
  return "no-cache";
}

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

function logError(where, err) {
  console.error(`${new Date().toISOString()} ${where} ${err?.code ?? err?.name ?? "error"}`);
}

/** 정적 경로 규칙: 디코딩하지 않고 허용 글자만, 점 구간·빈 구간 없음 */
export function safeStaticPath(path) {
  if (!/^\/[A-Za-z0-9._/-]*$/.test(path) || path.startsWith("//")) return null;
  const segs = path.slice(1).split("/");
  if (segs.some((s) => s === "" || s.startsWith("."))) return null;
  return segs;
}

export function createApp({ dataDir } = {}) {
  const dataRoot = dataDir ? resolve(dataDir) : join(SITE, "data");
  let lastIndexHtml = null;

  async function readIndexHtml() {
    try {
      lastIndexHtml = await readFile(join(SITE, "index.html"), "utf8");
    } catch (err) {
      logError("index", err);
    }
    return lastIndexHtml;
  }

  /** 경로 → 실제 파일 경로(루트 밖이면 null) */
  async function locate(segs) {
    const [root, rel] = segs[0] === "data" ? [dataRoot, segs.slice(1)] : [SITE, segs];
    if (!rel.length) return null;
    try {
      const realRoot = await realpath(root);
      const real = await realpath(join(root, ...rel));
      if (!real.startsWith(realRoot + sep)) return null;
      const st = await stat(real);
      return st.isFile() ? { real, st } : null;
    } catch {
      return null;
    }
  }

  async function readJson(...parts) {
    return JSON.parse(await readFile(join(dataRoot, ...parts), "utf8"));
  }

  async function readJsonOrNull(...parts) {
    try {
      return await readJson(...parts);
    } catch (err) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  }

  async function resolveWhatIfFromDisk(link, today) {
    const [index, stocks, adjust, inactive] = await Promise.all(
      ["index", "stocks", "adjust", "inactive"].map((n) => readJson(`${n}.json`)),
    );
    const live = { index, stocks, adjust, inactive };
    let history = null;
    if (index.v === 1 && needsHistory(link, index)) {
      const hIndex = await readJsonOrNull("history", "index.json");
      if (hIndex) {
        const part = await readJsonOrNull("history", "adjust", `${link.code[0]}.json`);
        history = { index: hIndex, adjust: part ?? {} };
      }
    }
    const ctx = { today, live, history };
    if (index.v === 1 && (!history || history.index.v === 1)) {
      const view = mergedView(live, history);
      const fill = whatIfFillDate(view, link.date);
      if (fill && fill >= view.start && stocks.date >= fill) {
        ctx.close = await readJsonOrNull(...view.closePath(fill).split("/").slice(2));
      }
    }
    return resolveWhatIf(link, ctx);
  }

  async function resolveMonthlyFromDisk(link, today) {
    const [index, stocks, adjust, inactive] = await Promise.all(
      ["index", "stocks", "adjust", "inactive"].map((n) => readJson(`${n}.json`)),
    );
    const live = { index, stocks, adjust, inactive };
    let history = null;
    if (index.v === 1 && monthlyNeedsHistory(link, index)) {
      const hIndex = await readJsonOrNull("history", "index.json");
      if (hIndex) {
        const part = await readJsonOrNull("history", "adjust", `${link.code[0]}.json`);
        history = { index: hIndex, adjust: part ?? {} };
      }
    }
    const monthly = await readJsonOrNull("monthly", `${link.code}.json`);
    return resolveMonthly(link, { today, live, history, monthly });
  }

  async function renderPreview(pathname, search) {
    const html = await readIndexHtml();
    if (!html) throw new Error("no index.html");
    const start = html.indexOf("<!-- og:start -->");
    const end = html.indexOf("<!-- og:end -->");
    const withoutBeacon = html.replace(/<!-- beacon:start -->[\s\S]*?<!-- beacon:end -->/, "");
    if (start < 0 || end < 0) return withoutBeacon;
    const whatIf = pathname.startsWith("/w/");
    const monthlyPage = pathname.startsWith("/m/");
    const tagsOf = whatIf ? whatIfTags : monthlyPage ? monthlyTags : previewTags;
    let tags;
    try {
      const today = kstToday(Date.now());
      const where = parseLocation(pathname, "");
      const link = where.kind === "invalid" || where.kind === "buy" ? null : where.link;
      let resolved = null;
      if (link && monthlyPage) {
        resolved = await resolveMonthlyFromDisk(link, today);
      } else if (link && whatIf) {
        resolved = await resolveWhatIfFromDisk(link, today);
      } else if (link) {
        const [index, stocks, adjust, inactive] = await Promise.all(
          ["index", "stocks", "adjust", "inactive"].map((n) => readJson(`${n}.json`)),
        );
        const ctx = { today, index, stocks, adjust, inactive };
        const fill = index.v === 1 ? fillDateOf(index, link.date) : null;
        if (fill && stocks.date >= fill) ctx.close = await readJson("close", `${fill}.json`);
        resolved = resolveLink(link, ctx);
      }
      tags = tagsOf({ link, body: pathname.slice(3), d: validD(search), resolved, today });
    } catch (err) {
      logError("preview", err);
      tags = tagsOf({
        link: null,
        body: pathname.slice(3),
        d: validD(search),
        resolved: null,
      });
    }
    const t = escapeHtml(tags.title);
    const dsc = escapeHtml(tags.description);
    const img = escapeHtml(tags.image);
    const block = [
      "<!-- og:start -->",
      `<title>${t}</title>`,
      `<meta name="description" content="${dsc}">`,
      `<meta property="og:title" content="${t}">`,
      `<meta property="og:description" content="${dsc}">`,
      `<meta property="og:image" content="${img}">`,
      `<meta property="og:image:alt" content="${t}">`,
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
      '<meta property="og:type" content="website">',
      `<meta property="og:url" content="${escapeHtml(tags.url)}">`,
      `<meta property="og:site_name" content="${escapeHtml(SERVICE_NAME)}">`,
      '<meta name="twitter:card" content="summary_large_image">',
      `<meta name="twitter:title" content="${t}">`,
      `<meta name="twitter:description" content="${dsc}">`,
      `<meta name="twitter:image" content="${img}">`,
      "<!-- og:end -->",
    ].join("\n");
    const s = withoutBeacon.indexOf("<!-- og:start -->");
    const e = withoutBeacon.indexOf("<!-- og:end -->") + "<!-- og:end -->".length;
    return withoutBeacon.slice(0, s) + block + withoutBeacon.slice(e);
  }

  function send(res, method, status, headers, body) {
    const buf = typeof body === "string" ? Buffer.from(body) : body;
    res.writeHead(status, { ...COMMON, ...headers, "Content-Length": buf ? buf.length : 0 });
    res.end(method === "HEAD" ? undefined : buf);
  }

  async function notFound(res, method) {
    let body = "Not Found";
    try {
      body = await readFile(join(SITE, "404.html"));
    } catch (err) {
      logError("404", err);
    }
    send(res, method, 404, { "Content-Type": TYPES[".html"], "Cache-Control": "no-store" }, body);
  }

  return async function handle(req, res) {
    const method = req.method;
    try {
      if (method !== "GET" && method !== "HEAD") {
        send(res, method, 405, { Allow: "GET, HEAD", "Cache-Control": "no-store" }, "");
        return;
      }
      const raw = req.url ?? "/";
      const q = raw.indexOf("?");
      const pathname = q < 0 ? raw : raw.slice(0, q);
      const search = q < 0 ? "" : raw.slice(q);

      if (/^\/[rwm]\//.test(pathname)) {
        let html;
        try {
          html = await renderPreview(pathname, search);
        } catch (err) {
          logError("r", err);
          html = lastIndexHtml;
        }
        if (!html) {
          send(res, method, 503, { "Cache-Control": "no-store" }, "");
          return;
        }
        send(
          res,
          method,
          200,
          { "Content-Type": TYPES[".html"], "Cache-Control": "no-cache" },
          html,
        );
        return;
      }

      const segs = pathname === "/" ? ["index.html"] : safeStaticPath(pathname);
      const ext = segs ? (segs.at(-1).match(/\.[a-z]+$/)?.[0] ?? "") : "";
      const found = segs && TYPES[ext] ? await locate(segs) : null;
      if (!found) {
        await notFound(res, method);
        return;
      }
      const etag = `"${found.st.size}-${Math.floor(found.st.mtimeMs)}"`;
      const headers = {
        "Content-Type": TYPES[ext],
        "Cache-Control": cacheControl(pathname === "/" ? "/index.html" : pathname),
        ETag: etag,
      };
      const inm = req.headers["if-none-match"];
      if (inm) {
        const tags = inm.split(",").map((s) => s.trim().replace(/^W\//, ""));
        if (tags.includes("*") || tags.includes(etag)) {
          res.writeHead(304, { ...COMMON, ETag: etag, "Cache-Control": headers["Cache-Control"] });
          res.end();
          return;
        }
      }
      send(res, method, 200, headers, await readFile(found.real));
    } catch (err) {
      logError("request", err);
      if (!res.headersSent) send(res, method, 500, { "Cache-Control": "no-store" }, "");
      else res.end();
    }
  };
}

function parseArgs(argv) {
  const out = { port: 8080, dataDir: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port") out.port = Number(argv[++i]);
    else if (argv[i] === "--data") out.dataDir = argv[++i];
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { port, dataDir } = parseArgs(process.argv.slice(2));
  // index.html을 못 읽으면 시작하지 않는다(/r/*의 마지막 수단이 없다)
  await readFile(join(SITE, "index.html"), "utf8");
  const server = createServer(createApp({ dataDir }));
  server.listen(port, () =>
    console.log(`stock-stop server :${port}${dataDir ? " (data override)" : ""}`),
  );
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
