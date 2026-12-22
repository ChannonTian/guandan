// 网页版整局测试:起本地服务,几个设备尺寸各打若干局(真人座位用「提示」第一手出牌,偶尔点「不出」),
// 查控制台报错、出屏、手牌重叠到看不见;截图存 test/out/。
// 用法:node test/web-e2e.js [--rounds=2] [--port=8765] [--shots] [--url=https://channontian.github.io/guandan/]
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d;
const ROUNDS = +arg("rounds", 2);
const PORT = +arg("port", 8799);
const SHOTS = process.argv.includes("--shots");
const URL0 = arg("url", "") || `http://localhost:${PORT}/index.html`; // --url=线上地址 测已发布的站
const out = path.join(root, "test/out");
fs.mkdirSync(out, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".webp": "image/webp", ".bin": "application/octet-stream" };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
}).listen(PORT);

const SIZES = [
  { name: "iphone-se", viewport: { width: 375, height: 667 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: "iphone-14", viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: "iphone-14-land", viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: "android-small", viewport: { width: 360, height: 740 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: "ipad", viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1366, height: 800 }, deviceScaleFactor: 1 },
];

const browser = await chromium.launch();
let fail = 0;
for (const sz of SIZES) {
  const ctx = await browser.newContext(sz);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(URL0);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__gd && document.querySelector("#setInfo").textContent.includes("网络"), null, { timeout: 60000 });
  await page.evaluate(() => { window.__gd.settings.speed = 0; });
  const issues = new Set();
  let rounds = 0, humanMoves = 0, shot = 0;
  const t0 = Date.now();
  while (rounds < ROUNDS && Date.now() - t0 < 600000) {
    const state = await page.evaluate(() => {
      const g = window.__gd.g;
      return { phase: g.phase, cur: g.current, dlg: document.querySelector("#resultDlg").open, interp: !document.querySelector("#interp").hidden,
        play: !document.querySelector("#playBtn").disabled, wait: document.querySelector("#game").classList.contains("wait") };
    });
    if (state.dlg) {
      if (SHOTS && rounds === 0) await page.screenshot({ path: path.join(out, `${sz.name}-result.png`) });
      rounds++;
      await page.click("#nextBtn");
      continue;
    }
    if (state.interp) { await page.click("#interpOpts .btn"); continue; }
    if ((state.phase === 0 || state.phase === 1) && state.cur === 0 && !state.wait) {
      // 版面检查:手牌都在屏内、每张至少露出点数那一截
      const lay = await page.evaluate(() => {
        const vw = innerWidth, vh = innerHeight, bad = [];
        const cards = [...document.querySelectorAll("#hand .card")].map((e) => e.getBoundingClientRect());
        for (const r of cards) if (r.left < -1 || r.right > vw + 1 || r.bottom > vh + 1 || r.top < 0) bad.push("手牌出屏");
        for (const sel of ["#setBtn", "#autoBtn", "#teamsChip", "#playBtn", "#passBtn", "#hintBtn", ".seat.s1 .label", ".seat.s3 .label", ".seat.s2 .label"]) {
          const e = document.querySelector(sel); if (!e || e.hidden) continue;
          const r = e.getBoundingClientRect();
          if (r.left < 0 || r.right > vw || r.bottom > vh || r.top < 0) bad.push(sel + " 出屏");
        }
        for (const s of [1, 2, 3]) {
          const r = document.querySelector(`.seat.s${s} .played`).getBoundingClientRect();
          if (r.width && (r.left < 0 || r.right > vw)) bad.push(`座位${s}出牌出屏`);
        }
        return bad;
      });
      lay.forEach((x) => issues.add(x));
      if (SHOTS && shot < 2 && humanMoves % 6 === 3) { await page.screenshot({ path: path.join(out, `${sz.name}-${shot++}.png`) }); }
      // 1/5 的跟牌点「不出」,其余按提示第一手
      const canPass = await page.evaluate(() => !document.querySelector("#passBtn").disabled && !document.querySelector("#passBtn").hidden);
      if (canPass && Math.random() < 0.2) await page.click("#passBtn");
      else {
        await page.evaluate(() => { document.querySelector("#toast").textContent = ""; });
        await page.click("#hintBtn");
        await page.waitForFunction(() => !document.querySelector("#playBtn").disabled || document.querySelector("#toast").textContent.includes("建议:不出"), null, { timeout: 20000 });
        const pb = await page.evaluate(() => !document.querySelector("#playBtn").disabled);
        if (pb) await page.click("#playBtn"); else await page.click("#passBtn");
      }
      humanMoves++;
      continue;
    }
    await page.waitForTimeout(20);
  }
  const ms = await page.evaluate(() => window.__gd.aiMs);
  const avg = ms.reduce((a, b) => a + b, 0) / (ms.length || 1);
  const ok = errors.length === 0 && issues.size === 0 && rounds >= ROUNDS;
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "FAIL"} ${sz.name.padEnd(15)} ${rounds} 局 真人 ${humanMoves} 手 AI ${ms.length} 步 平均 ${avg.toFixed(0)} ms 最慢 ${Math.max(0, ...ms).toFixed(0)} ms` +
    (issues.size ? " 版面:" + [...issues].join(",") : "") + (errors.length ? " 报错:" + errors.slice(0, 3).join(" | ") : ""));
  await ctx.close();
}
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
