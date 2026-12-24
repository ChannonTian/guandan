// 理牌的网页测试 + 截图:一键理、整组选、拆开、成组、还原、同花顺切换、竖排里往上划连选、刷新后还在、整组出掉就散。
// 用法:python3 -m http.server 8765 &  node test/web-hand.cjs test/out
const { chromium } = require('playwright');
const out = process.argv[2] || 'test/out';
const sizes = { ip14: [390, 664], a360: [360, 640], land: [844, 390], lands: [667, 331], ipad: [820, 1180], desk: [1366, 800] };
let bad = 0;
const check = (ok, w) => { if (!ok) { bad++; console.log('FAIL ' + w); } else if (process.argv.includes('-v')) console.log('OK   ' + w); };
(async () => {
  const { findOverlaps } = await import('./ui-overlap.js');
  const { Game } = await import('../src/game.js');
  const { straightFlushes, autoArrange } = await import('../web/hand.js');
  // 找一副你先出、既有同花顺又有炸弹的牌
  let seed = 1;
  for (;; seed++) { const g = new Game(seed); if (g.current !== 0) continue; const t = []; g.hands[0].forEach((n, c) => { for (let k = 0; k < n; k++) t.push(c); }); if (straightFlushes(t, g.level).length > 1 && autoArrange(t, g.level).length >= 2) break; }
  const b = await chromium.launch();
  const one = async ([n, [w, h]]) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
    const p = await c.newPage();
    p.on('pageerror', (e) => check(false, n + ' 报错 ' + e));
    for (const mode of ['col', 'rank']) {
      const T = `${n}-${mode} `;
      await p.goto('http://localhost:8765/index.html');
      await p.waitForFunction(() => window.__gd);
      await p.evaluate(([seed, mode]) => localStorage.setItem('guandan.web.v1', JSON.stringify({ seed, rules: { aFailLimit: 0 }, log: [], undos: 0, evals: {}, flags: {}, groups: [], settings: { speed: 0, auto: false, mem: false, sound: false, hand: mode, coach: false } })), [seed, mode]);
      await p.reload();
      await p.waitForFunction(() => document.querySelector('#setInfo').textContent.includes('网络'), null, { timeout: 60000 });
      const S = () => p.evaluate(() => ({ sel: document.querySelectorAll('#hand .card.sel').length, grp: document.querySelectorAll('#hand .card.grp').length, n: document.querySelectorAll('#hand .card').length, btn: document.querySelector('#sortBtn').textContent, log: window.__gd.st.log.length }));
      const shot = (k) => p.screenshot({ path: `${out}/h-${n}-${mode}-${k}.png` });
      const lap = async (k) => { const o = await p.evaluate(findOverlaps); check(!o.length, T + k + ' ' + o.join(' | ')); };
      const tapGroup = async () => { const r = await p.evaluate(() => { const e = document.querySelector('#hand .card.grp').getBoundingClientRect(); return [e.left + 6, e.top + 6]; }); await p.mouse.click(...r); };
      await shot('1'); await lap('开局');
      let s = await S(); check(s.n === 27 && s.btn === '理牌', T + '27 张都在');
      await p.click('#sortBtn'); s = await S(); await shot('2'); await lap('理完');
      check(s.grp >= 8 && s.btn === '还原', T + '一键理 ' + JSON.stringify(s));
      await tapGroup(); s = await S(); const g1 = s.sel; check(g1 >= 4 && s.btn === '拆开', T + '点一下选整组 ' + JSON.stringify(s));
      await p.click('#sortBtn'); let s2 = await S(); check(s2.grp === s.grp - g1 && s2.sel === 0, T + '拆开');
      await p.click('#sfBtn'); s = await S(); await shot('3'); check(s.sel === 5, T + '同花顺选 5 张 ' + s.sel);
      const a1 = await p.evaluate(() => [...document.querySelectorAll('#hand .sel')].map((e) => e.dataset.id).join());
      await p.click('#sfBtn'); const a2 = await p.evaluate(() => [...document.querySelectorAll('#hand .sel')].map((e) => e.dataset.id).join()); check(a1 !== a2, T + '同花顺换下一手');
      await p.evaluate(() => { document.querySelector('#arena').click(); }); await p.evaluate(() => { for (let i = 0; i < 3 && document.querySelector('#sortBtn').textContent !== '理牌'; i++) document.querySelector('#sortBtn').click(); });
      s = await S(); check(s.grp === 0 && s.sel === 0, T + '还原 ' + JSON.stringify(s));
      await p.click('#sfBtn'); await p.click('#sortBtn'); s = await S(); check(s.grp === 5 && s.sel === 0, T + '自己成组');
      await p.reload(); await p.waitForFunction(() => document.querySelector('#setInfo').textContent.includes('网络'), null, { timeout: 60000 });
      s = await S(); check(s.grp === 5, T + '刷新后组还在');
      if (mode === 'col') {
        // 从没理过的最高一列最底下往上划
        const r = await p.evaluate(() => { const by = {}; document.querySelectorAll('#hand .card:not(.grp)').forEach((e) => { const b = e.getBoundingClientRect(); (by[Math.round(b.left)] ??= []).push([b.left + b.width / 2, b.top + 5, b.bottom]); });
          // 分两层时同一 x 上有两列:只取底边连着的最下面一列
          return Object.values(by).map((v) => { v.sort((a, b) => a[1] - b[1]); const last = v.length - 1; let k = last; while (k > 0 && v[k][1] - v[k - 1][1] < 40 && v[last][2] - v[k - 1][2] < 95) k--; return v.slice(k); }).sort((a, b) => b.length - a.length)[0]; });
        check(r.length >= 2, T + '找到至少两张的一列');
        await p.mouse.move(...r[r.length - 1]); await p.mouse.down(); await p.mouse.move(r[0][0], r[0][1], { steps: 12 }); await p.mouse.up();
        s = await S(); check(s.sel >= 2 && s.sel === r.length, `${T}往上划选一列 ${s.sel}/${r.length}`);
        await p.evaluate(() => document.querySelector('#arena').click());
      }
      await tapGroup(); await p.click('#playBtn'); await p.waitForTimeout(250);
      s = await S(); check(s.grp === 0 && s.n === 22 && s.log > 0, T + '整组出掉 ' + JSON.stringify(s));
      await p.waitForFunction(() => window.__gd.g.current === 0 || window.__gd.g.phase > 1); await p.waitForTimeout(100); await lap('出完一轮');
    }
    await c.close();
  };
  const q = Object.entries(sizes); await Promise.all([0, 1, 2].map(async () => { while (q.length) await one(q.shift()); }));
  { // 印章:没开「减少动态效果」时,出同花顺要出现,一秒多自己消失;直接出,不问当顺子还是同花顺
    const p = await b.newPage({ viewport: { width: 390, height: 664 } });
    await p.goto('http://localhost:8765/index.html'); await p.waitForFunction(() => window.__gd);
    await p.evaluate((seed) => localStorage.setItem('guandan.web.v1', JSON.stringify({ seed, rules: { aFailLimit: 0 }, log: [], settings: { speed: 9e5, sound: false, coach: false } })), seed);
    await p.reload(); await p.waitForFunction(() => window.__gd);
    await p.click('#sfBtn'); await p.click('#playBtn');
    check(await p.evaluate(() => document.querySelectorAll('.burst.sf').length) === 1, '印章出现');
    await p.waitForTimeout(300); await p.screenshot({ path: `${out}/h-burst.png` });
    await p.waitForTimeout(1200); check(await p.evaluate(() => document.querySelectorAll('.burst').length) === 0, '印章消失');
    await p.close();
  }
  console.log(bad ? `FAIL ${bad} 处` : 'OK 理牌网页测试全过(6 尺寸 × 竖排 / 横排)');
  await b.close(); process.exit(bad ? 1 : 0);
})();
