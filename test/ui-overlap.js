// 在页面里跑:桌上的东西有没有互相遮挡、伸出牌桌。返回问题清单(空 = 没问题)。
// 之前的测试只查「出没出屏」,「轮到你」盖住对家的牌这类问题查不出来。
export function findOverlaps() {
  const bad = [];
  const arena = document.querySelector("#arena");
  arena.classList.add("measuring"); // 滑入动画途中会经过名牌,量停下来的位置
  const vis = (e) => { if (!e || e.hidden || !e.getClientRects().length) return false; const c = getComputedStyle(e); return c.visibility !== "hidden" && +c.opacity > 0.05; };
  const box = (es) => {
    const rs = es.map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    return rs.length && { l: Math.min(...rs.map((r) => r.left)), r: Math.max(...rs.map((r) => r.right)), t: Math.min(...rs.map((r) => r.top)), b: Math.max(...rs.map((r) => r.bottom)) };
  };
  const NAME = ["我", "下家", "对家", "上家"];
  const items = [];
  const add = (name, es, table = true) => { es = es.filter(vis); const r = box(es); if (r) items.push({ name, table, ...r }); };
  const q = (s) => [...document.querySelectorAll(s)];
  for (let s = 0; s < 4; s++) {
    add(NAME[s] + "名牌", q(`.seat.s${s} .label`));
    add(NAME[s] + "的牌", q(`.seat.s${s} .played .card, .seat.s${s} .played .kind, .seat.s${s} .played .pass`));
  }
  add("轮到你", q("#prompt").filter((e) => e.textContent));
  add("公告", q("#notice"));
  for (const id of ["#sfBtn", "#sortBtn", "#undoBtn", "#passBtn", "#hintBtn", "#playBtn"]) add(id, q(id), false);
  add("顶栏", q(".topbar .chip"), false);
  add("顶栏按钮", q(".topbar .icon-btn"), false);
  add("手牌", q("#hand .card"), false);
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const A = items[i], B = items[j];
    const w = Math.min(A.r, B.r) - Math.max(A.l, B.l), h = Math.min(A.b, B.b) - Math.max(A.t, B.t);
    if (w > 2 && h > 2) bad.push(`${A.name}×${B.name} 重叠 ${Math.round(w)}×${Math.round(h)}`);
  }
  const f = document.querySelector(".felt").getBoundingClientRect();
  for (const x of items) {
    if (x.table && (x.l < f.left + 2 || x.r > f.right - 2 || x.t < f.top + 2 || x.b > f.bottom - 2)) bad.push(`${x.name} 伸出牌桌`);
    if (x.l < -1 || x.r > innerWidth + 1 || x.t < -1 || x.b > innerHeight + 1) bad.push(`${x.name} 出屏`);
  }
  for (const c of q(".topbar .chip, .mem-row .mc b, .btn, .label .name")) if (vis(c) && c.scrollWidth > c.clientWidth + 2 && getComputedStyle(c).display !== "inline" && getComputedStyle(c).textOverflow !== "ellipsis") bad.push(`文字挤不下:${c.textContent.trim()}`);
  arena.classList.remove("measuring");
  return bad;
}
