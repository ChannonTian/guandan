// 问题反馈:有中转地址就直接提交(中转建 GitHub issue),没有 / 不通就给一个预填好的 GitHub 新建 issue 链接。
// 中转脚本和部署步骤:docs/feedback/。
export const FEEDBACK_URL = ""; // Apps Script 部署后的 …/exec 地址;空 = 只走 GitHub 预填页
export const REPO = "ChannonTian/guandan";
export const KINDS = { ui: "界面问题", ai: "AI 出牌不对", rule: "规则不对", idea: "建议" };
const MAX_URL = 7500; // GitHub 的网址上限约 8K

const ERR = { rate: "今天收到的反馈太多了", off: "反馈暂时关闭", busy: "服务忙", text: "内容是空的或太长" };

/** 提交到中转。成功回 {number, url},失败抛错(带给人看的话)。同一个 id 重试不会重复建。 */
export async function submit(fb, url = FEEDBACK_URL) {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), 25000);
  let j;
  try {
    // text/plain 是「简单请求」,不发预检 —— Apps Script 不回应 OPTIONS
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ app: "guandan", ...fb }), signal: c.signal });
    j = await res.json();
  } catch {
    throw new Error("连不上反馈服务");
  } finally { clearTimeout(timer); }
  if (!j || !j.ok || !Number.isInteger(j.number)) throw new Error(ERR[j && j.err] || "没提交成功");
  return { number: j.number, url: `https://github.com/${REPO}/issues/${j.number}` };
}

export function issueBody(fb) {
  const info = Object.entries(fb.info || {}).map(([k, v]) => `- ${k}:${v}`).join("\n");
  return `${fb.text}\n\n---\n${info}\n` + (fb.code ? `\n<details><summary>牌局代码(设置 → 导入)</summary>\n\n\`\`\`\n${fb.code}\n\`\`\`\n\n</details>\n` : "");
}
/** 预填好的新建 issue 页。太长放不进网址时 paste = 要用户自己粘贴的全文。 */
export function githubLink(fb) {
  const t = fb.text.replace(/\s+/g, " ");
  const link = (body) => `https://github.com/${REPO}/issues/new?` + new URLSearchParams({ title: `[网页反馈] ${KINDS[fb.kind]}:${[...t].slice(0, 50).join("")}`, body });
  const body = issueBody(fb);
  const url = link(body);
  return url.length <= MAX_URL ? { url, paste: "" } : { url: link("(内容较长,已复制到剪贴板,请粘贴到这里)"), paste: body };
}
