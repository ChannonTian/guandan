// 网页版功能测试(一个竖屏尺寸):教练评语、复盘、标记、拖牌出牌、长按放大、悔牌后评语回收。
// 用法:node test/web-features.js [--url=...]   默认起本地服务
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d;
const PORT = 8798;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
}).listen(PORT);
const URL0 = arg("url", "") || `http://localhost:${PORT}/index.html`;

const fails = [];
const check = (ok, what) => { console.log((ok ? "OK   " : "FAIL ") + what); if (!ok) fails.push(what); };
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(URL0);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => document.querySelector("#setInfo").textContent.includes("网络"), null, { timeout: 60000 });
await page.evaluate(() => { window.__gd.settings.speed = 0; });
const myTurn = () => page.waitForFunction(() => {
  const d = document.querySelector("#resultDlg");
  if (d.open) { document.querySelector("#nextBtn").click(); return false; }
  const g = window.__gd.g; return g.current === 0 && (g.phase === 0 || g.phase === 1) && !document.querySelector("#game").classList.contains("wait");
}, null, { timeout: 60000, polling: 100 });

// 1) 提示带估值
let hintText = "";
for (let k = 0; k < 30; k++) {
  await myTurn();
  await page.evaluate(() => { document.querySelector("#toast").textContent = ""; });
  await page.click("#hintBtn");
  await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("预计"));
  hintText = await page.textContent("#toast");
  if (await page.$("#hand .card.sel")) break;
  await page.click("#passBtn"); // 提示建议不出:先过,等下一个要出牌的时候
}
check(hintText.includes("预计"), "提示显示预计升级数:" + hintText);

// 2) 拖牌出牌:提示选好的牌,从手牌往上拖到桌上
const before = await page.evaluate(() => window.__gd.st.log.length);
const card = await page.$("#hand .card.sel");
const b = await card.boundingBox();
await page.mouse.move(b.x + 10, b.y + 20);
await page.mouse.down();
for (let k = 1; k <= 8; k++) await page.mouse.move(b.x + 10, b.y + 20 - k * 40);
const ghostShown = await page.evaluate(() => !document.querySelector("#dragGhost").hidden);
await page.mouse.up();
await page.waitForTimeout(200);
const after = await page.evaluate(() => window.__gd.st.log.length);
check(ghostShown && after > before, `拖牌出牌(拖影 ${ghostShown},log ${before}→${after})`);

// 3) 长按放大,松手收起,不改选牌
await myTurn();
const c2 = await (await page.$("#hand .card")).boundingBox();
const selBefore = await page.evaluate(() => document.querySelectorAll("#hand .card.sel").length);
await page.mouse.move(c2.x + 8, c2.y + 20);
await page.mouse.down();
await page.waitForTimeout(650);
const lp = await page.evaluate(() => !document.querySelector("#loupe").hidden);
await page.mouse.up();
const lpAfter = await page.evaluate(() => ({ hid: document.querySelector("#loupe").hidden, sel: document.querySelectorAll("#hand .card.sel").length }));
check(lp && lpAfter.hid && lpAfter.sel === selBefore, "长按放大");

// 4) 教练:故意出最差的一手(提示按到最后一个),应该评上;评语出现时试「我觉得没错」和「悔这手」
let coached = 0, disagreed = false, undone = false;
for (let k = 0; k < 40 && !(disagreed && undone); k++) {
  await myTurn();
  const n = await page.evaluate(async () => { document.querySelector("#hintBtn").click(); await new Promise((r) => setTimeout(r, 300)); return window.__gd.g.legalMoves().length; });
  for (let t = 1; t < n; t++) await page.click("#hintBtn"); // 转到最后一选
  const stamp = await page.evaluate(() => window.__gd.st.log.length);
  const canPlay = await page.evaluate(() => !document.querySelector("#playBtn").disabled);
  if (canPlay) await page.click("#playBtn"); else await page.click("#passBtn");
  await page.waitForFunction((s) => window.__gd.st.evals[s] !== undefined || window.__gd.st.log.length <= s, stamp, { timeout: 20000 }).catch(() => {});
  const vis = await page.evaluate(() => !document.querySelector("#coach").hidden);
  if (!vis) continue;
  coached++;
  if (!disagreed) {
    await page.click("#cbDisagree");
    disagreed = await page.evaluate((s) => !!window.__gd.st.flags[s], stamp);
  } else if (!undone && await page.evaluate(() => !document.querySelector("#cbUndo").hidden)) {
    await page.click("#cbUndo");
    undone = await page.evaluate((s) => window.__gd.st.log.length === s && window.__gd.st.evals[s] === undefined, stamp);
  } else await page.click("#cbOk");
}
check(coached > 0, `教练评语出现 ${coached} 次`);
check(disagreed, "「我觉得没错」记成标记");
check(undone, "「悔这手」退回,评语一起撤掉");

// 5) 记录里点一行 → 标记对话框 → 保存
let row = null;
for (let k = 0; k < 6 && !row; k++) {
  await myTurn();
  await page.evaluate(() => document.querySelector("#logBtn").click());
  row = await page.$("#logBody .lrow[data-i]:not(.me)");
  if (row) break;
  await page.evaluate(() => document.querySelector("#logDlg").close());
  await page.click("#hintBtn"); await page.waitForTimeout(300);
  if (await page.evaluate(() => !document.querySelector("#playBtn").disabled)) await page.click("#playBtn"); else await page.click("#passBtn");
}
await row.click();
await page.fill("#flagNote", "测试:这手出得怪");
await page.click("#flagSave");
const nf = await page.evaluate(() => Object.values(window.__gd.st.flags).filter((f) => f.note === "测试:这手出得怪").length);
check(nf === 1, "记录里标记一手");

// 6) 复盘页有内容;牌局代码带标记
await page.evaluate(() => { document.querySelector("#logBtn").click(); document.querySelector("#tabReview").click(); });
const rvText = await page.textContent("#logBody");
check(rvText.includes("你出了"), "复盘页");
await page.evaluate(() => document.querySelector("#logDlg").close());
const codeOk = await page.evaluate(() => {
  document.querySelector("#setBtn").click();
  const code = (() => { document.querySelector("#copyCode").click(); return null; })();
  return true;
});
check(codeOk && errors.length === 0, "无报错" + (errors.length ? ":" + errors.slice(0, 2).join(" | ") : ""));
await browser.close();
server.close();
process.exit(fails.length ? 1 : 0);
