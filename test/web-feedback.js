// 反馈对话框:有中转(拦截请求假装)、中转出错、没有中转三条路;压缩牌局代码能导回来;几种尺寸按钮点得到。
// 用法:node test/web-feedback.js [--url=...]。所有到中转 / GitHub 的请求都拦住,不会真的建 issue。
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const server = http.createServer((q, r) => {
  const p = path.join(root, decodeURIComponent(new URL(q.url, "http://x").pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(r);
}).listen(0);
const url = (process.argv.find((a) => a.startsWith("--url=")) || "").slice(6) || `http://localhost:${server.address().port}/index.html`;
const RELAY = "https://relay.test/exec";
let bad = 0;
const check = (ok, what) => { console.log((ok ? "OK   " : "FAIL ") + what); if (!ok) bad++; };
const b = await chromium.launch();
for (const [n, w, h] of [["390x664", 390, 664], ["360x640", 360, 640], ["667x331", 667, 331], ["1366x800", 1366, 800]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
  const p = await c.newPage();
  const errs = [], sent = [];
  let mode = "ok";
  p.on("pageerror", (e) => errs.push(String(e)));
  await c.route("https://github.com/**", (r) => r.fulfill({ body: "gh" }));
  await c.route(RELAY, (r) => {
    sent.push(JSON.parse(r.request().postData()));
    if (mode === "down") return r.abort();
    r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(mode === "rate" ? { ok: false, err: "rate" } : { ok: true, number: 12, url: "x" }) });
  });
  await p.goto(url);
  await p.waitForFunction(() => document.querySelector("#setInfo").textContent.includes("网络"), null, { timeout: 60000 });
  // 按钮在屏内、没被盖住
  const hit = (ids) => p.evaluate((ids) => ids.filter((s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !e.contains(t); }), ids);
  const shot = (k) => p.screenshot({ path: path.join(root, "test/out", `fb-${n}-${k}.png`) });

  await p.evaluate((u) => { window.__gd.feedbackUrl = u; document.querySelector("#setBtn").click(); }, RELAY);
  await shot("set");
  check((await hit(["#fbOpen", "#setClose"])).length === 0, `${n} 设置里的入口点得到`);
  await p.click("#fbOpen");
  check(await p.isDisabled("#fbSend"), `${n} 没写字不能提交`);
  await p.click('#fbKinds [data-k="ai"]');
  await p.fill("#fbText", "对家炸了我的牌");
  await shot("form");
  mode = "down"; await p.click("#fbSend");
  await p.waitForSelector("#fbErr:not([hidden])", { timeout: 5000 }).catch(async (e) => { console.log(await p.evaluate(() => [window.__gd.feedbackUrl, document.querySelector("#fbSend").textContent, document.querySelector("#fbErr").hidden, document.querySelector("#fbErr").textContent, document.querySelector("#fbErr").className]), errs, sent.length); throw e; });
  await shot("err");
  check((await p.inputValue("#fbText")) === "对家炸了我的牌" && (await hit(["#fbGithub", "#fbSend", "#fbCancel"])).length === 0, `${n} 中转不通:字还在,给 GitHub 出路`);
  mode = "ok"; await p.click("#fbSend");
  await p.waitForSelector("#fbDone:not([hidden])");
  await shot("done");
  check((await p.getAttribute("#fbDone a", "href")) === "https://github.com/ChannonTian/guandan/issues/12", `${n} 提交成功给编号和链接`);
  check(sent.length === 2 && sent[0].id === sent[1].id && sent[1].kind === "ai" && sent[1].code.startsWith("GD2.") && sent[1].info.版本, `${n} 重试同一个编号,带类别 / 版本 / 牌局`);
  check(!JSON.stringify(sent[1].info).includes("昵称"), `${n} 不带昵称`);
  // 压缩代码导回来,动作串不变
  const same = await p.evaluate(async (code) => {
    const seed0 = window.__gd.st.seed, log0 = window.__gd.st.log.slice(); // 提交后 AI 可能又走了几步,只比共同的那一段
    document.querySelector("#importText").value = code; document.querySelector("#importGo").click();
    for (let i = 0; i < 50 && document.querySelector("#setDlg").open; i++) await new Promise((r) => setTimeout(r, 100));
    const s = window.__gd.st, n = Math.min(s.log.length, log0.length);
    return s.seed === seed0 && log0.length - s.log.length < 12 && JSON.stringify(s.log.slice(0, n)) === JSON.stringify(log0.slice(0, n)) && !document.querySelector("#setDlg").open;
  }, sent[1].code);
  check(same, `${n} GD2 代码能导入`);
  await p.evaluate(() => { document.querySelector("#fbDlg").close(); window.__gd.feedbackUrl = ""; document.querySelector("#fbOpen").click(); });
  await p.fill("#fbText", "想要排行榜");
  await p.uncheck("#fbCode");
  const [pop] = await Promise.all([c.waitForEvent("page"), p.click("#fbSend")]);
  await pop.waitForLoadState();
  const q = new URL(pop.url());
  check(q.pathname === "/ChannonTian/guandan/issues/new" && q.searchParams.get("body").includes("想要排行榜") && !q.searchParams.get("body").includes("GD"), `${n} 没有中转:打开预填页,不勾就不带牌局`);
  await pop.close();
  await p.evaluate(() => { document.querySelector("#fbDlg").close(); document.querySelector("#resultDlg").showModal(); });
  await shot("res");
  check((await hit(["#resFeedback", "#resReview", "#nextBtn"])).length === 0, `${n} 结算三个按钮都点得到`);
  check(errs.length === 0, `${n} 无报错 ${errs.join("|")}`);
  await c.close();
}
await b.close(); server.close();
process.exit(bad ? 1 : 0);
