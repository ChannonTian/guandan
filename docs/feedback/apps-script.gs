/* 网页反馈 → GitHub Issues 的中转(掼蛋、80 分共用一个)。部署步骤见同目录 README.md。
 *
 * 网页是纯静态的,GitHub 令牌不能放进页面(谁都能拿走),所以放在这里的「脚本属性」里:
 *   GH_TOKEN  必填。Fine-grained token,只勾要收反馈的仓库,权限只给 Issues: Read and write。
 *   OFF       可选。填任意值 = 暂停收反馈(被刷的时候用,不用重新部署)。
 *
 * 网页 POST 一个 JSON(Content-Type text/plain,不发预检):
 *   {app, id, kind, text, info:{版本等}, code}
 * 回 {ok:true, number, url} 或 {ok:false, err}。同一个 id 只建一次 issue(网页超时重试不会重复)。 */

const APPS = {
  guandan: 'ChannonTian/guandan',
  '80fen': 'ChannonTian/80fen',
};
const KINDS = { ui: ['界面问题', 'bug'], ai: ['AI 出牌不对', 'bug'], rule: ['规则不对', 'bug'], idea: ['建议', 'enhancement'] };
const MAX_BODY = 60000;     // 一次请求
const MAX_TEXT = 1000;
const MAX_CODE = 45000;     // issue 正文上限 65536 字
const MAX_HOUR = 20;        // 所有人加起来每小时 / 每天最多建多少条。接口是公开的,防刷
const MAX_DAY = 100;

function doGet() { return ContentService.createTextOutput('ok'); }

function doPost(e) {
  const raw = (e && e.postData && e.postData.contents) || '';
  if (!raw || raw.length > MAX_BODY) return out_({ ok: false, err: 'size' });
  let r;
  try { r = JSON.parse(raw); } catch (x) { return out_({ ok: false, err: 'json' }); }
  const repo = r && Object.prototype.hasOwnProperty.call(APPS, r.app) && APPS[r.app];
  const kind = r && Object.prototype.hasOwnProperty.call(KINDS, r.kind) && KINDS[r.kind];
  const text = r && typeof r.text === 'string' ? r.text.trim() : '';
  if (!repo || !kind || !/^[\w-]{8,64}$/.test(String(r.id || ''))) return out_({ ok: false, err: 'format' });
  if (!text || text.length > MAX_TEXT) return out_({ ok: false, err: 'text' });

  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('GH_TOKEN');
  if (props.getProperty('OFF')) return out_({ ok: false, err: 'off' });
  if (!token) return out_({ ok: false, err: 'token' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return out_({ ok: false, err: 'busy' });
  try {
    const cache = CacheService.getScriptCache();
    const old = cache.get('id:' + r.app + ':' + r.id);
    if (old) return out_(JSON.parse(old));
    // 每天的数存脚本属性(缓存最多留 6 小时)
    const now = Date.now(), hourKey = 'h:' + Math.floor(now / 3600000);
    const day = String(Math.floor(now / 86400000)), d = (props.getProperty('COUNT') || '').split(':');
    const nHour = +(cache.get(hourKey) || 0), nDay = d[0] === day ? +d[1] : 0;
    if (nHour >= MAX_HOUR || nDay >= MAX_DAY) return out_({ ok: false, err: 'rate' });

    const res = UrlFetchApp.fetch('https://api.github.com/repos/' + repo + '/issues', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      payload: JSON.stringify({ title: title_(kind[0], text), body: body_(kind[0], text, r.info, r.code), labels: ['网页反馈', kind[1]] }),
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    if (code !== 201) { console.error('GitHub ' + code + ' ' + res.getContentText().slice(0, 300)); return out_({ ok: false, err: 'github-' + code }); }
    const j = JSON.parse(res.getContentText());
    const ok = { ok: true, number: j.number, url: j.html_url };
    cache.put(hourKey, String(nHour + 1), 3600);
    props.setProperty('COUNT', day + ':' + (nDay + 1));
    cache.put('id:' + r.app + ':' + r.id, JSON.stringify(ok), 21600);
    return out_(ok);
  } finally {
    lock.releaseLock();
  }
}

function title_(kind, text) {
  const t = text.replace(/\s+/g, ' ');
  return '[网页反馈] ' + kind + ':' + plain_(t.length > 50 ? t.slice(0, 50) + '…' : t);
}
function body_(kind, text, info, code) {
  const L = ['**' + kind + '**', ''];
  for (const line of text.split(/\r?\n/)) L.push('> ' + md_(line) + '  ');
  L.push('');
  if (info && typeof info === 'object' && !Array.isArray(info)) {
    L.push('| | |', '|---|---|');
    for (const k of Object.keys(info).slice(0, 12)) L.push('| ' + md_(String(k).slice(0, 20)) + ' | ' + md_(String(info[k]).replace(/\s+/g, ' ').slice(0, 300)) + ' |');
    L.push('');
  }
  if (typeof code === 'string' && code) {
    if (code.length > MAX_CODE) L.push('牌局代码太长,没带上。', '');
    else L.push('<details><summary>牌局代码(设置 → 导入)</summary>', '', '```', code.replace(/`/g, "'"), '```', '', '</details>', '');
  }
  L.push('_网页匿名提交,内容未经核实。_');
  return L.join('\n');
}
// 匿名的人写的字:不让它 @ 到人、链到别的 issue、变成链接 / 图片 / HTML
const ZW = '\u200b';
function plain_(s) { return s.replace(/[\u0000-\u001f]/g, ' ').replace(/@/g, '@' + ZW).replace(/#/g, '#' + ZW).replace(/:\/\//g, ':' + ZW + '//').replace(/www\./gi, m => m.slice(0, 3) + ZW + '.'); }
function md_(s) { return plain_(s).replace(/[\\`*_\[\]~|!]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
