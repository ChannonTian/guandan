// 六六掼蛋 网页版:一个真人(座位 0)+ 三个 AI(guandan-rl 网络,跑在 Web Worker 里)。
// 牌局状态 = 种子 + 规则 + 动作串(log);主线程和 AI 线程各重放一份,存进 localStorage 刷新后接着打。
import { Game, Phase, team } from "../src/game.js";
import { Move, Kind, classify } from "../src/moves.js";
import { rankOf, suitOf, strength, RANK_NAMES, BJ, SJ, wildType } from "../src/cards.js";

const $ = (s) => document.querySelector(s);
const SEAT_NAME = ["你", "下家", "对家", "上家"];
const PLACE = ["头游", "二游", "三游", "末游"];
const SUIT_CLS = ["sS", "sH", "sC", "sD"];
const SUIT_SYM = ["♠", "♥", "♣", "♦"];
const STORE = "guandan.web.v1";

// ---------------- 状态 ----------------
let st = null; // {seed, rules, log}
let g = null;
const settings = { speed: 700, auto: false, mem: false, sound: true, sort: "rank" };
let shown = [null, null, null, null]; // 每个座位本轮桌上显示的出牌
let shownTrick = -1;
let lastNonPass = -1;
let sel = new Set(); // 选中的手牌 id
let handCards = []; // [{id, t}]
let hint = null; // {stamp, moves, i}
let resultShownFor = -1;
let busy = false;
let aiMs = [];
let freshSeat = -1; // 刚出牌的座位:只有它的牌做弹出动画
// 本场流水(由 act 记,重放时一起重建):每个动作谁做的、第几局第几轮 —— 悔牌、记录页用
let journal = []; // {i, seat, round, trick, ret, mv} 或 {i, n:true}
let rounds = []; // 每局结束:{roundNo, level, banker, ...lastResult}

// ---------------- AI 线程 ----------------
const worker = new Worker(new URL("./ai-worker.js", import.meta.url), { type: "module" });
let reqId = 0;
const pending = new Map();
let netReady = false;
worker.onmessage = (e) => {
  const d = e.data;
  if (d.op === "ready") { netReady = true; $("#setInfo").textContent = `网络加载 ${d.ms} ms`; schedule(); return; }
  if (d.op === "error") { toast("AI 加载失败:" + d.error, 6000); return; }
  const p = pending.get(d.id);
  if (!p) return;
  pending.delete(d.id);
  if (d.error) p.reject(new Error(d.error)); else p.resolve(d);
};
function ask(op) {
  const id = ++reqId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, op, seed: st.seed, rules: st.rules, log: st.log });
  });
}
const decode = (a) => new Move(a[0], a[1], a[2]);

// ---------------- 牌局 ----------------
function save() {
  try { localStorage.setItem(STORE, JSON.stringify({ ...st, settings })); } catch {}
}
function newMatch(rules) {
  rebuild((Math.random() * 2 ** 32) >>> 0, rules || st?.rules || { aFailLimit: 0 }, []);
  resultShownFor = -1;
  save();
}
/** 从种子 + 规则 + 动作串重建整场(读档、悔牌、导入都走这里)。 */
function rebuild(seed, rules, log) {
  st = { seed, rules, log: [], undos: st && st.seed === seed ? st.undos || 0 : 0 };
  g = new Game(seed, rules);
  journal = [];
  rounds = [];
  resetRoundView();
  for (const a of log) act(a, true);
  freshSeat = -1;
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || "null");
    if (s && s.settings) Object.assign(settings, s.settings);
    if (s && Number.isInteger(s.seed) && Array.isArray(s.log)) {
      rebuild(s.seed, s.rules, s.log);
      st.undos = s.undos || 0;
      resultShownFor = st.log.length; // 刷新后不重复弹结果:停在结算页的,下面 render 会重新弹
      if (g.phase === Phase.RoundOver || g.phase === Phase.MatchOver) resultShownFor = -1;
      return;
    }
  } catch (e) {
    console.warn("存档读不出来,重开", e);
  }
  newMatch({ aFailLimit: 0 });
}
function resetRoundView() {
  shown = [null, null, null, null];
  shownTrick = g.trickId;
  lastNonPass = -1;
  sel.clear();
  hint = null;
}

/** 执行一个动作(出牌 / 还贡 / 下一局),记进 log。 */
function act(a, replay = false) {
  if (a === "n") {
    journal.push({ i: st.log.length, n: true });
    g.nextRound();
    st.log.push("n");
    resetRoundView();
  } else {
    const mv = decode(a);
    const seat = g.current;
    const wasPlay = g.phase === Phase.Play;
    journal.push({ i: st.log.length, seat, round: g.roundNo, trick: g.trickId, ret: !wasPlay, mv });
    const lvBefore = g.level, bankerBefore = g.banker;
    if (wasPlay && g.trickId !== shownTrick) {
      shown = [null, null, null, null];
      shownTrick = g.trickId;
      lastNonPass = -1;
    }
    g.apply(mv);
    st.log.push([mv.kind, mv.key, mv.cards]);
    if (wasPlay) {
      shown[seat] = mv;
      freshSeat = seat;
      if (!mv.isPass()) lastNonPass = seat;
    }
    if (g.phase === Phase.RoundOver || g.phase === Phase.MatchOver) {
      rounds.push({ roundNo: g.roundNo, level: lvBefore, banker: bankerBefore, ...g.lastResult });
    }
    if (!replay) sfx(mv.isPass() ? "pass" : mv.isBomb() ? "bomb" : g.phase >= Phase.RoundOver ? "end" : "play");
  }
  hint = null;
  if (!replay) { save(); }
}

// ---------------- 牌面 ----------------
function cardEl(t, level) {
  const el = document.createElement("span");
  const r = rankOf(t);
  if (t >= SJ) {
    const big = t === BJ;
    el.className = "card " + (big ? "jb" : "js");
    const art = `<span class="joker-art ${big ? "big" : "small"}"><span class="leo-sil"></span></span>`;
    el.innerHTML = `<span class="face"><span class="cat-tl">${art}</span><span class="cat-big">${art}</span></span>`;
    el.setAttribute("aria-label", big ? "大王" : "小王");
    return el;
  }
  const s = suitOf(t);
  const name = RANK_NAMES[r];
  el.className = `card ${SUIT_CLS[s]}${name.length > 1 ? " two" : ""}`;
  let mark = "";
  if (r === level) {
    const wild = t === wildType(level);
    mark = wild ? '<span class="pt">配</span>' : '<span class="pt lv">级</span>';
    el.className += wild ? " wild" : " lvc";
  }
  el.innerHTML = `<span class="face"><span class="tl">${name}</span><span class="bl">${SUIT_SYM[s]}</span><span class="pip">${SUIT_SYM[s]}</span>${mark}</span>`;
  el.setAttribute("aria-label", SUIT_SYM[s] + name);
  return el;
}
function cardText(t) {
  if (t === BJ) return '<span class="tcard sH">大王</span>';
  if (t === SJ) return '<span class="tcard">小王</span>';
  return `<span class="tcard ${SUIT_CLS[suitOf(t)]}">${SUIT_SYM[suitOf(t)]}${RANK_NAMES[rankOf(t)]}</span>`;
}
function sortKey(t, level, cnt) {
  const r = rankOf(t);
  let k = strength(r, level) * 8;
  if (t === wildType(level)) k += 7; // 逢人配排在级牌最前
  else k += 4 - suitOf(t);
  // 「按张数」理牌:王和逢人配在最前,然后炸弹(张数多的在前)、三张、对子、单张,同一档里大的在前
  if (cnt && t < SJ && t !== wildType(level)) {
    const c = cnt[r];
    k += (c >= 4 ? 10 + c : c) * 1000;
  } else if (cnt) k += 100000;
  return k;
}

// ---------------- 渲染 ----------------
function render() {
  const lv = g.level;
  $("#levelNum").textContent = RANK_NAMES[lv];
  $("#wildNote").textContent = `♥${RANK_NAMES[lv]} 配`;
  const us = $("#lvUs"), them = $("#lvThem");
  us.textContent = RANK_NAMES[g.teamLevel[0]];
  them.textContent = RANK_NAMES[g.teamLevel[1]];
  us.classList.toggle("bank", g.banker === 0);
  them.classList.toggle("bank", g.banker === 1);
  $("#teamsChip").title = `我方打 ${RANK_NAMES[g.teamLevel[0]]}、对方打 ${RANK_NAMES[g.teamLevel[1]]}` +
    (g.banker >= 0 ? `;本局打${g.banker === 0 ? "我方" : "对方"}的级` : "") +
    (g.rules.aFailLimit ? `;打 A 未过:我方 ${g.aFail[0]} 次、对方 ${g.aFail[1]} 次` : "");
  $("#autoBtn").setAttribute("aria-pressed", String(settings.auto));
  $("#memBtn").setAttribute("aria-pressed", String(settings.mem));

  const playing = g.phase === Phase.Play || g.phase === Phase.Return;
  const counts = g.hands.map((h) => h.reduce((a, b) => a + b, 0));
  const trickOver = g.phase === Phase.Play && g.trickId !== shownTrick;
  for (let s = 0; s < 4; s++) {
    const seat = document.querySelector(`.seat.s${s}`);
    seat.classList.toggle("turn", playing && g.current === s);
    seat.classList.toggle("out", g.finished.includes(s));
    seat.classList.toggle("win", trickOver && lastNonPass === s);
    const tags = seat.querySelector(".tags");
    let th = "";
    const fi = g.finished.indexOf(s);
    if (fi >= 0) th += `<span class="tag place">${PLACE[fi]}</span>`;
    else if (s !== 0 && counts[s] <= 10) th += `<span class="tag cnt" title="剩 ${counts[s]} 张">${counts[s]}</span>`;
    if (s === 0 && settings.auto) th += '<span class="tag auto">托</span>';
    tags.innerHTML = th;
    const pl = seat.querySelector(".played");
    pl.innerHTML = "";
    pl.classList.toggle("old", trickOver && lastNonPass !== s);
    pl.classList.toggle("fresh", freshSeat === s);
    const mv = shown[s];
    if (mv) {
      if (mv.isPass()) pl.innerHTML = '<span class="pass">不出</span>';
      else {
        for (const t of mv.cards) pl.appendChild(cardEl(t, lv));
        if (mv.cards.some((t) => t === wildType(lv)) || mv.isBomb()) {
          const k = document.createElement("span");
          k.className = "kind";
          k.textContent = mv.describe(lv);
          pl.appendChild(k);
        }
      }
    }
  }
  freshSeat = -1;
  renderMem();
  if ($("#logDlg").open) renderLog();
  renderNotice();
  renderHand();
  renderActions();
  $("#game").classList.remove("idle");
  if ((g.phase === Phase.RoundOver || g.phase === Phase.MatchOver) && resultShownFor !== st.log.length) {
    resultShownFor = st.log.length;
    setTimeout(showResult, 700);
  }
}

function renderNotice() {
  const n = $("#notice");
  const fresh = (g.phase === Phase.Return) || (g.phase === Phase.Play && g.history.length === 0);
  if (!fresh) { n.hidden = true; return; }
  const lines = [];
  if (g.roundNo <= 1 && !g.prevOrder) lines.push(`新的一场,${SEAT_NAME[g.current]}先出`);
  if (g.antiTribute) lines.push("抗贡:进贡方共有两张大王,不进贡");
  for (const x of g.tribute) {
    lines.push(`${SEAT_NAME[x.from]} ${x.isReturn ? "还贡" : "进贡"} ${cardText(x.card)} 给${x.to === 0 ? "你" : SEAT_NAME[x.to]}`);
  }
  if (g.phase === Phase.Return) lines.push(`等${SEAT_NAME[g.current]}还贡…`);
  else if (g.prevOrder) lines.push(`${SEAT_NAME[g.current]}先出`);
  n.innerHTML = lines.join("<br>");
  n.hidden = lines.length === 0;
}

function renderHand() {
  const lv = g.level;
  const h = g.hands[0];
  const ids = [];
  for (let t = 0; t < 54; t++) for (let k = 0; k < h[t]; k++) ids.push({ id: `${t}.${k}`, t });
  let cnt = null;
  if (settings.sort === "group") {
    cnt = new Array(15).fill(0);
    for (const c of ids) if (c.t < SJ && c.t !== wildType(lv)) cnt[rankOf(c.t)]++;
  }
  ids.sort((a, b) => sortKey(b.t, lv, cnt) - sortKey(a.t, lv, cnt) || a.t - b.t || a.id.localeCompare(b.id));
  handCards = ids;
  for (const id of [...sel]) if (!ids.some((c) => c.id === id)) sel.delete(id);
  // 收到的贡牌描一圈,出第一手前
  const got = new Set();
  if (g.history.length === 0) {
    for (const x of g.tribute) if (x.to === 0) {
      const c = ids.find((c) => c.t === x.card && !got.has(c.id));
      if (c) got.add(c.id);
    }
  }
  const box = $("#hand");
  const W = box.clientWidth, H = box.clientHeight, n = ids.length;
  box.innerHTML = "";
  if (!n) return;
  let best = null;
  for (let rows = 1; rows <= 4; rows++) {
    const per = Math.ceil(n / rows);
    let w = H / (1.43 * (1 + 0.5 * (rows - 1)) + 0.24);
    if (per > 1) w = Math.min(w, W / (1 + 0.42 * (per - 1)));
    w = Math.min(w, W, document.getElementById("game").classList.contains("m-w") ? 100 : 80);
    if (!best || w > best.w + 0.5) best = { rows, per, w };
  }
  const { rows, per, w } = best;
  const dy = w * 1.43 * 0.5;
  const top0 = H - (w * 1.43 * (1 + 0.5 * (rows - 1)));
  ids.forEach((c, i) => {
    const row = Math.floor(i / per);
    const inRow = Math.min(per, n - row * per);
    const col = i - row * per;
    const step = inRow > 1 ? Math.min(w * 0.64, (W - w) / (inRow - 1)) : 0;
    const x0 = (W - (w + step * (inRow - 1))) / 2;
    const el = cardEl(c.t, lv);
    el.style.setProperty("--w", w.toFixed(1) + "px");
    el.style.left = (x0 + col * step).toFixed(1) + "px";
    el.style.top = (top0 + row * dy).toFixed(1) + "px";
    el.style.zIndex = String(i + 1);
    el.dataset.id = c.id;
    el.setAttribute("role", "button");
    el.setAttribute("aria-pressed", String(sel.has(c.id)));
    if (sel.has(c.id)) el.classList.add("sel");
    if (got.has(c.id)) el.classList.add("got");
    box.appendChild(el);
  });
}

function humanTurn() {
  return !settings.auto && (g.phase === Phase.Play || g.phase === Phase.Return) && g.current === 0;
}

function undoTarget() {
  // 本局里你最后一个动作(出牌 / 不出 / 还贡)在 log 里的位置;跨局不悔
  for (let k = journal.length - 1; k >= 0; k--) {
    const j = journal[k];
    if (j.n) return -1;
    if (j.seat === 0) return j.i;
  }
  return -1;
}
let wasMine = false;
function renderActions() {
  const mine = humanTurn();
  if (mine && !wasMine) sfx("turn");
  wasMine = mine;
  $("#undoBtn").disabled = !mine || undoTarget() < 0;
  $("#sortBtn").textContent = settings.sort === "group" ? "理牌·张数" : "理牌·大小";
  $("#prompt").classList.toggle("mine", mine);
  $("#game").classList.toggle("wait", !mine);
  const pass = $("#passBtn"), play = $("#playBtn"), hintB = $("#hintBtn"), pr = $("#prompt");
  pass.classList.remove("urge");
  if (g.phase === Phase.Return) {
    pass.hidden = true;
    play.textContent = "还贡";
    const rec = g.pendingReturns[0];
    pr.textContent = mine ? `还贡给${SEAT_NAME[rec[1]]}:选一张不大于 10 的牌` : `${SEAT_NAME[g.current]}还贡中…`;
    play.disabled = !mine || sel.size !== 1;
    hintB.disabled = !mine;
    return;
  }
  pass.hidden = false;
  play.textContent = "出牌";
  if (g.phase !== Phase.Play) { pr.textContent = ""; return; }
  if (mine) {
    const leading = g.isLeading();
    const legal = g.legalMoves();
    const cant = !leading && legal.length === 1;
    pr.textContent = leading ? (g.jiefeng ? "接风,轮到你出牌" : "轮到你出牌") : cant ? "要不起" : "轮到你跟牌";
    pass.disabled = leading;
    if (cant) pass.classList.add("urge");
    play.disabled = sel.size === 0;
    hintB.disabled = false;
  } else {
    const fi = g.finished.indexOf(0);
    pr.textContent = settings.auto && g.current === 0 ? "托管中…" : fi >= 0 ? `你是${PLACE[fi]},看其他人打` : "";
  }
}

let toastTimer = 0;
function toast(msg, ms = 1800) {
  const t = $("#toast");
  t.innerHTML = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------------- 结算 ----------------
function showResult() {
  const r = g.lastResult;
  if (!r) return;
  const ol = $("#resOrder");
  ol.innerHTML = r.order.map((s, i) => `<li class="${team(s) === 0 ? "us" : ""}"><span class="tag place">${PLACE[i]}</span>${SEAT_NAME[s]}${team(s) === 0 ? "(我方)" : "(对方)"}</li>`).join("");
  const mine = r.winTeam === 0;
  const how = r.gain === 3 ? "双上" : r.gain === 2 ? "头游 + 三游" : "头游 + 末游";
  let line, note = `级数:我方 ${RANK_NAMES[r.levelsBefore[0]]} → ${RANK_NAMES[r.levelsAfter[0]]},对方 ${RANK_NAMES[r.levelsBefore[1]]} → ${RANK_NAMES[r.levelsAfter[1]]}`;
  if (r.matchOver) {
    line = mine ? "我方打过 A,赢下这一场!" : "对方打过 A,这一场输了";
    $("#resTitle").textContent = "整场结束";
    $("#nextBtn").textContent = "再来一场";
  } else {
    line = `${mine ? "我方" : "对方"}升 ${r.gain} 级(${how})`;
    $("#resTitle").textContent = `第 ${g.roundNo} 局结果`;
    $("#nextBtn").textContent = "下一局";
  }
  if (r.aReset) note += ";打 A 三次未过,退回 2";
  if (st.undos) note += `;这一场悔牌 ${st.undos} 次`;
  $("#resLine").textContent = line;
  $("#resNote").textContent = note;
  const d = $("#resultDlg");
  if (!d.open) d.showModal();
}
$("#nextBtn").onclick = () => {
  $("#resultDlg").close();
  act("n");
  render();
  schedule();
};
$("#resultDlg").addEventListener("cancel", (e) => e.preventDefault());

// ---------------- AI 回合 ----------------
async function schedule() {
  if (busy || !netReady) return;
  if (!(g.phase === Phase.Play || g.phase === Phase.Return)) return;
  if (humanTurn()) return;
  busy = true;
  const stamp = st.log.length;
  const seed = st.seed;
  const t0 = performance.now();
  try {
    const d = await ask("choose");
    aiMs.push(d.ms);
    const wait = settings.speed - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (st.seed === seed && st.log.length === stamp && !humanTurn()) {
      act(d.move);
      render();
    }
  } catch (e) {
    console.error(e);
    toast("AI 出错了:" + e.message, 5000);
  } finally {
    busy = false;
  }
  schedule();
}

// ---------------- 真人操作 ----------------
function selectedTypes() {
  return handCards.filter((c) => sel.has(c.id)).map((c) => c.t);
}
function playHuman(mv) {
  act([mv.kind, mv.key, mv.cards]);
  sel.clear();
  render();
  schedule();
}
$("#playBtn").onclick = () => {
  if (!humanTurn()) return;
  const types = selectedTypes();
  if (g.phase === Phase.Return) {
    const opt = g.returnOptions().find((o) => types.length === 1 && o.cards[0] === types[0]);
    if (!opt) return toast("还贡要选一张不大于 10 的牌(逢人配不能还)");
    return playHuman(opt);
  }
  const ms = g.legalInterpretations(types);
  if (ms.length === 0) {
    const any = classify(types, g.level);
    return toast(any.length ? "管不上" : "这几张不成牌型");
  }
  if (ms.length === 1) return playHuman(ms[0]);
  const box = $("#interpOpts");
  box.innerHTML = "";
  for (const m of ms) {
    const b = document.createElement("button");
    b.className = "btn";
    b.textContent = m.describe(g.level);
    b.onclick = () => { $("#interp").hidden = true; playHuman(m); };
    box.appendChild(b);
  }
  $("#interp").hidden = false;
};
$("#interpCancel").onclick = () => { $("#interp").hidden = true; };
$("#passBtn").onclick = () => {
  if (!humanTurn() || g.phase !== Phase.Play || g.isLeading()) return;
  playHuman(new Move(Kind.Pass, 0, []));
};
$("#hintBtn").onclick = async () => {
  if (!humanTurn()) return;
  const stamp = st.log.length;
  if (!hint || hint.stamp !== stamp) {
    const d = await ask("rank");
    if (st.log.length !== stamp) return;
    hint = { stamp, moves: d.moves.map(decode), i: 0 };
  }
  const m = hint.moves[hint.i % hint.moves.length];
  hint.i++;
  sel.clear();
  if (m.isPass()) toast("建议:不出");
  else {
    const used = new Set();
    for (const t of m.cards) {
      const c = handCards.find((c) => c.t === t && !used.has(c.id));
      if (c) { used.add(c.id); sel.add(c.id); }
    }
    if (m.kind !== Kind.Tribute) toast(m.describe(g.level) + (hint.moves.length > 1 ? " · 再按换一个" : ""), 1400);
  }
  render();
};

// 点选 + 滑动连选
let drag = null;
const hand = $("#hand");
function cardAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return el && el.closest("#hand .card");
}
hand.addEventListener("pointerdown", (e) => {
  const el = cardAt(e.clientX, e.clientY);
  if (!el) return;
  e.preventDefault();
  const id = el.dataset.id;
  drag = { on: !sel.has(id), seen: new Set([id]) };
  setSel(id, drag.on);
  hand.setPointerCapture(e.pointerId);
});
hand.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const el = cardAt(e.clientX, e.clientY);
  if (!el || drag.seen.has(el.dataset.id)) return;
  drag.seen.add(el.dataset.id);
  setSel(el.dataset.id, drag.on);
});
const endDrag = () => { drag = null; };
hand.addEventListener("pointerup", endDrag);
hand.addEventListener("pointercancel", endDrag);
function setSel(id, on) {
  if (on) sel.add(id); else sel.delete(id);
  const el = hand.querySelector(`[data-id="${id}"]`);
  if (el) { el.classList.toggle("sel", on); el.setAttribute("aria-pressed", String(on)); }
  $("#interp").hidden = true;
  renderActions();
}
$("#arena").addEventListener("click", () => {
  if (sel.size) { sel.clear(); renderHand(); renderActions(); }
});

// ---------------- 顶栏 / 设置 ----------------
$("#autoBtn").onclick = () => {
  settings.auto = !settings.auto;
  save();
  render();
  schedule();
};
$("#setBtn").onclick = () => {
  $("#optAFail").checked = (st.rules.aFailLimit || 0) > 0;
  $("#optSpeed").value = String(settings.speed);
  $("#optSound").checked = settings.sound;
  $("#importBox").hidden = true;
  $("#seedInfo").textContent = `种子 ${st.seed} · 第 ${g.roundNo} 局 · ${st.log.length} 步`;
  syncNewBtn();
  const avg = aiMs.length ? aiMs.reduce((a, b) => a + b, 0) / aiMs.length : 0;
  if (aiMs.length) $("#setInfo").textContent = `AI 平均每步 ${avg.toFixed(0)} ms(${aiMs.length} 步,最慢 ${Math.max(...aiMs).toFixed(0)} ms)`;
  $("#setDlg").showModal();
};
$("#optSpeed").onchange = (e) => { settings.speed = +e.target.value; save(); };
// 改规则 / 重开:当前一场作废,所以「重新开一场」要点两次(沙盒里不能用 confirm)
const syncNewBtn = () => {
  const want = $("#optAFail").checked ? 3 : 0;
  const changed = want !== (st.rules.aFailLimit || 0);
  const b = $("#newMatchBtn");
  b.dataset.armed = "";
  b.textContent = changed ? "按新规则开一场" : "重新开一场";
  b.classList.toggle("primary", changed);
};
$("#optAFail").onchange = syncNewBtn;
$("#newMatchBtn").onclick = () => {
  const b = $("#newMatchBtn");
  if (st.log.length && !b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "当前这场作废,再点一次"; return; }
  $("#setDlg").close();
  newMatch({ aFailLimit: $("#optAFail").checked ? 3 : 0 });
  render();
  schedule();
};
$("#setDlg").addEventListener("close", () => { $("#optAFail").checked = (st.rules.aFailLimit || 0) > 0; });
$("#setClose").onclick = () => $("#setDlg").close();

// ---------------- 悔牌 / 理牌 ----------------
$("#undoBtn").onclick = () => {
  if (!humanTurn()) return;
  const i = undoTarget();
  if (i < 0) return;
  const undos = (st.undos || 0) + 1;
  rebuild(st.seed, st.rules, st.log.slice(0, i));
  st.undos = undos;
  resultShownFor = -1;
  save();
  toast("退回到你上一手之前");
  render();
  schedule();
};
$("#sortBtn").onclick = () => {
  settings.sort = settings.sort === "group" ? "rank" : "group";
  save();
  renderHand();
  renderActions();
};

// ---------------- 记牌器 ----------------
// 还没露面的牌(两副):不在你手里、谁都还没出过。按大小排,级牌在 A 前面;逢人配另算一格
function renderMem() {
  const row = $("#memRow");
  row.hidden = !settings.mem;
  if (!settings.mem) return;
  const lv = g.level, wt = wildType(lv);
  const left = new Array(54).fill(0);
  for (let t = 0; t < 54; t++) {
    let seen = g.hands[0][t];
    for (let p = 0; p < 4; p++) seen += g.played[p][t];
    left[t] = 2 - seen;
  }
  const ranks = [];
  for (let r = 0; r < 13; r++) ranks.push(r);
  ranks.sort((a, b) => strength(b, lv) - strength(a, lv));
  const cell = (lab, n, cls = "") => `<span class="mc ${cls}${n ? "" : " zero"}"><b>${lab}</b><i>${n}</i></span>`;
  let h = cell("大王", left[BJ], "jk") + cell("小王", left[SJ], "jk");
  for (const r of ranks) {
    let n = 0;
    for (let s = 0; s < 4; s++) if (r * 4 + s !== wt) n += left[r * 4 + s];
    h += cell(RANK_NAMES[r], n, r === lv ? "lv" : "");
    if (r === lv) h += cell("配", left[wt], "wild");
  }
  row.innerHTML = h;
}
$("#memBtn").onclick = () => {
  settings.mem = !settings.mem;
  save();
  render();
  layout();
};

// ---------------- 记录 ----------------
let logTab = "round";
function miniCards(mv, lv) {
  const box = document.createElement("span");
  box.className = "mini";
  for (const t of mv.cards) box.appendChild(cardEl(t, lv));
  return box;
}
function renderLog() {
  const body = $("#logBody");
  body.innerHTML = "";
  $("#tabRound").classList.toggle("on", logTab === "round");
  $("#tabMatch").classList.toggle("on", logTab === "match");
  if (logTab === "match") {
    if (!rounds.length) { body.innerHTML = '<p class="res-note">这一场还没打完一局。</p>'; return; }
    const tb = document.createElement("table");
    tb.className = "mtab";
    tb.innerHTML = "<thead><tr><th>局</th><th>打</th><th>头游</th><th>结果</th><th>我方</th><th>对方</th></tr></thead>";
    const tbd = document.createElement("tbody");
    let mi = 1;
    for (const r of rounds) {
      const tr = document.createElement("tr");
      const who = r.banker < 0 ? "" : r.banker === 0 ? "我方" : "对方";
      const res = r.matchOver ? (r.winTeam === 0 ? "我方过 A" : "对方过 A") : `${r.winTeam === 0 ? "我方" : "对方"}升 ${r.gain}`;
      tr.className = r.winTeam === 0 ? "us" : "";
      tr.innerHTML = `<td>${r.roundNo}</td><td>${who}${RANK_NAMES[r.level]}</td><td>${SEAT_NAME[r.order[0]]}</td><td>${res}${r.aReset ? "·退回 2" : ""}</td><td>${RANK_NAMES[r.levelsAfter[0]]}</td><td>${RANK_NAMES[r.levelsAfter[1]]}</td>`;
      tbd.appendChild(tr);
      if (r.matchOver) {
        const sep = document.createElement("tr");
        sep.className = "msep";
        sep.innerHTML = `<td colspan="6">第 ${mi++} 场结束</td>`;
        tbd.appendChild(sep);
      }
    }
    tb.appendChild(tbd);
    body.appendChild(tb);
    return;
  }
  // 本局:进贡还贡 + 每一轮谁出了什么
  const lv = g.level;
  let start = 0;
  for (let k = journal.length - 1; k >= 0; k--) if (journal[k].n) { start = k + 1; break; }
  const items = journal.slice(start);
  const head = document.createElement("p");
  head.className = "res-note";
  head.textContent = `第 ${g.roundNo} 局,打 ${RANK_NAMES[lv]}` + (g.antiTribute ? ";抗贡" : "");
  body.appendChild(head);
  for (const x of g.tribute.filter((x) => !x.isReturn)) {
    const d = document.createElement("div");
    d.className = "lrow trib";
    d.innerHTML = `<span class="who">${SEAT_NAME[x.from]}</span><span>进贡 ${cardText(x.card)} 给${SEAT_NAME[x.to]}</span>`;
    body.appendChild(d);
  }
  let trick = null, box = null, no = 0;
  for (const j of items) {
    if (j.ret) {
      const d = document.createElement("div");
      d.className = "lrow trib";
      d.innerHTML = `<span class="who">${SEAT_NAME[j.seat]}</span><span>还贡 ${cardText(j.mv.cards[0])}</span>`;
      body.appendChild(d);
      continue;
    }
    if (j.trick !== trick) {
      trick = j.trick;
      box = document.createElement("div");
      box.className = "ltrick";
      box.innerHTML = `<div class="ln">第 ${++no} 轮</div>`;
      body.appendChild(box);
    }
    const d = document.createElement("div");
    d.className = "lrow" + (j.seat === 0 ? " me" : team(j.seat) === 0 ? " us" : "");
    d.innerHTML = `<span class="who">${SEAT_NAME[j.seat]}</span>`;
    if (j.mv.isPass()) d.insertAdjacentHTML("beforeend", '<span class="pass">不出</span>');
    else {
      d.appendChild(miniCards(j.mv, lv));
      d.insertAdjacentHTML("beforeend", `<span class="desc">${j.mv.describe(lv)}</span>`);
    }
    box.appendChild(d);
  }
  if (!items.length) body.insertAdjacentHTML("beforeend", '<p class="res-note">还没人出牌。</p>');
  body.scrollTop = body.scrollHeight;
}
$("#logBtn").onclick = () => { renderLog(); $("#logDlg").showModal(); $("#logBody").scrollTop = 1e9; };
$("#logClose").onclick = () => $("#logDlg").close();
$("#tabRound").onclick = () => { logTab = "round"; renderLog(); };
$("#tabMatch").onclick = () => { logTab = "match"; renderLog(); };

// ---------------- 音效(WebAudio 合成,不加载文件) ----------------
let actx = null;
addEventListener("pointerdown", () => {
  if (!actx && settings.sound) { try { actx = new AudioContext(); } catch {} }
  if (actx && actx.state === "suspended") actx.resume().catch(() => {});
}, { capture: true });
function tone(f, t0, dur, type = "triangle", vol = 0.12, f2 = 0) {
  const o = actx.createOscillator(), gn = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, actx.currentTime + t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, actx.currentTime + t0 + dur);
  gn.gain.setValueAtTime(vol, actx.currentTime + t0);
  gn.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + t0 + dur);
  o.connect(gn).connect(actx.destination);
  o.start(actx.currentTime + t0);
  o.stop(actx.currentTime + t0 + dur + 0.02);
}
function sfx(kind) {
  if (!settings.sound || !actx || actx.state !== "running") return;
  try {
    if (kind === "play") tone(520, 0, 0.07, "triangle", 0.08);
    else if (kind === "pass") tone(300, 0, 0.06, "sine", 0.05);
    else if (kind === "bomb") { tone(140, 0, 0.35, "sawtooth", 0.14, 50); tone(90, 0.02, 0.4, "square", 0.06, 40); }
    else if (kind === "turn") { tone(660, 0, 0.09, "sine", 0.09); tone(880, 0.1, 0.12, "sine", 0.09); }
    else if (kind === "end") { tone(523, 0, 0.12, "triangle", 0.1); tone(659, 0.12, 0.12, "triangle", 0.1); tone(784, 0.24, 0.2, "triangle", 0.1); }
  } catch {}
}

// ---------------- 牌局代码(复制 / 导入) ----------------
const encodeCode = () => "GD1." + btoa(unescape(encodeURIComponent(JSON.stringify({ seed: st.seed, rules: st.rules, log: st.log, undos: st.undos || 0 }))));
function decodeCode(text) {
  const m = /GD1\.([A-Za-z0-9+/=]+)/.exec(text.replace(/\s+/g, ""));
  if (!m) throw new Error("不是牌局代码");
  const o = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
  if (!Number.isInteger(o.seed) || !Array.isArray(o.log)) throw new Error("代码不完整");
  return o;
}
$("#copyCode").onclick = async () => {
  const code = encodeCode();
  try { await navigator.clipboard.writeText(code); toast("已复制牌局代码"); }
  catch {
    $("#importBox").hidden = false;
    $("#importText").value = code;
    $("#importText").select();
    toast("复制不了,代码在下面框里,手动复制", 3000);
  }
};
$("#showImport").onclick = () => { $("#importBox").hidden = !$("#importBox").hidden; $("#importText").value = ""; };
$("#importGo").onclick = () => {
  try {
    const o = decodeCode($("#importText").value);
    const keep = { seed: st.seed, rules: st.rules, log: st.log.slice(), undos: st.undos };
    try { rebuild(o.seed, o.rules || { aFailLimit: 0 }, o.log); }
    catch (e) { rebuild(keep.seed, keep.rules, keep.log); st.undos = keep.undos; throw new Error("这段牌局重放不了:" + e.message); }
    st.undos = o.undos || 0;
    resultShownFor = -1;
    save();
    $("#setDlg").close();
    toast("已导入");
    render();
    schedule();
  } catch (e) { toast(e.message, 3000); }
};
$("#optSound").onchange = (e) => {
  settings.sound = e.target.checked;
  save();
  if (settings.sound && !actx) { try { actx = new AudioContext(); } catch {} }
  sfx("turn");
};

// ---------------- 尺寸 ----------------
function layout() {
  const w = innerWidth, h = innerHeight;
  const G = $("#game");
  const ml = h < 520 && w > h;
  const mw = !ml && w >= 900 && h >= 640;
  G.classList.toggle("m-l", ml);
  G.classList.toggle("m-w", mw);
  const hh = ml ? Math.min(110, h * 0.26) : mw ? 210 : Math.min(230, Math.max(150, h * 0.26));
  G.style.setProperty("--hand-h", Math.round(hh) + "px");
  const a = $("#arena").getBoundingClientRect();
  $("#arena").style.setProperty("--tcw", Math.round(Math.max(36, Math.min(64, a.width / 8.5, a.height / 5))) + "px");
  if (g) renderHand();
}
addEventListener("resize", layout);

// ---------------- 开始 ----------------
load();
layout();
render();
schedule();
window.__gd = { get g() { return g; }, get st() { return st; }, settings, aiMs };
