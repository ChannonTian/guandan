// 反馈:中转脚本(docs/feedback/apps-script.gs,用假的 Google 服务跑)+ 网页端拼链接。不碰真的 GitHub。
import fs from "node:fs";
import vm from "node:vm";
import { githubLink, issueBody } from "../web/feedback.js";
let bad = 0;
const check = (ok, what) => { console.log((ok ? "OK   " : "FAIL ") + what); if (!ok) bad++; };

function relay(props = { GH_TOKEN: "t0ken" }, gh = () => [201, { number: 7, html_url: "https://github.com/x/7" }]) {
  const cache = {}, sent = [];
  const ctx = vm.createContext({
    console: { error() {} },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    UrlFetchApp: { fetch: (url, o) => { sent.push({ url, o, p: JSON.parse(o.payload) }); const [c, j] = gh(); return { getResponseCode: () => c, getContentText: () => JSON.stringify(j) }; } },
  });
  vm.runInContext(fs.readFileSync(new URL("../docs/feedback/apps-script.gs", import.meta.url), "utf8"), ctx);
  return { sent, props, post: (o) => JSON.parse(ctx.doPost({ postData: { contents: typeof o === "string" ? o : JSON.stringify(o) } }).t) };
}
const fb = (x = {}) => ({ app: "guandan", id: "abcdef123456", kind: "ui", text: "按钮点不到", info: { 版本: "0.5.0" }, code: "GD2.abc", ...x });

let r = relay();
let a = r.post(fb());
check(a.ok && a.number === 7 && r.sent[0].url.endsWith("/repos/ChannonTian/guandan/issues"), "建 issue,进掼蛋仓库");
check(r.sent[0].p.body.includes("GD2.abc") && r.sent[0].p.labels[0] === "网页反馈", "正文带牌局代码,打标签");
r.post(fb());
check(r.sent.length === 1, "同一个编号重试不重复建");
r.post(fb({ app: "80fen", id: "zzzzzzzz1" }));
check(r.sent[1].url.endsWith("/ChannonTian/80fen/issues"), "80 分进 80 分仓库");
check(!JSON.stringify(a).includes("t0ken"), "回给网页的内容不含令牌");
r = relay();
r.post(fb({ text: "@someone 看 #1 ![x](http://a.b/c.png) <img src=x> </details>\n# 标题 www.spam.com", info: { "a|b": "x|y\n<b>" }, code: "x\n```\n@someone" }));
const { title, body } = r.sent[0].p;
check(!/@someone/.test(title) && !/#1/.test(title) && !/@someone/.test(body.split("```")[0]) && !/#1\b|<img|!\[x|http:\/\/|www\.spam/.test(body) && body.split("```").length === 3, "@人、#编号、图片、HTML、链接都失效,代码块逃不出去");
check((body.match(/<\/details>/g) || []).length === 1, "正文里的 </details> 不会提前收口");
r = relay();
for (const [x, why] of [[{ app: "other" }, "format"], [{ app: "constructor" }, "format"], [{ kind: "x" }, "format"], [{ id: "1" }, "format"], [{ text: "  " }, "text"], [{ text: "字".repeat(1001) }, "text"], [{ code: "x".repeat(70000) }, "size"]])
  check(r.post(fb(x)).err === why, `拒收 ${JSON.stringify(x).slice(0, 30)} → ${why}`);
check(r.post("{").err === "json" && r.post("null").err === "format" && r.sent.length === 0, "坏请求不碰 GitHub");
r = relay();
let n = 0;
for (let i = 0; i < 40; i++) if (r.post(fb({ id: "idididid" + i })).ok) n++;
check(n === 20 && r.sent.length === 20, `每小时封顶 20 条(收了 ${n})`);
check(relay({}).post(fb()).err === "token" && relay({ GH_TOKEN: "t", OFF: "1" }).post(fb()).err === "off", "没令牌 / 已暂停");
r = relay(undefined, () => [401, {}]);
check(r.post(fb()).err === "github-401" && !r.props.COUNT, "GitHub 拒绝时报错,不占名额");

const s = githubLink(fb());
check(!s.paste && new URL(s.url).searchParams.get("body") === issueBody(fb()), "预填链接带全文");
const big = githubLink(fb({ text: "很长".repeat(400), code: "G".repeat(6000) }));
check(big.url.length < 7500 && big.paste.includes("G".repeat(6000)), "太长时改成复制全文、链接留提示");
process.exit(bad ? 1 : 0);
