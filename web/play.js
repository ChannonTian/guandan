// 六六掼蛋 网页版:一个真人(座位 0)+ 三个 AI(guandan-rl 网络,跑在 Web Worker 里)。
// 牌局状态 = 种子 + 规则 + 动作串(log);主线程和 AI 线程各重放一份,存进 localStorage 刷新后接着打。
import { Game, Phase, team } from "../src/game.js";
import { Move, Kind, classify } from "../src/moves.js";
import { rankOf, suitOf, strength, RANK_NAMES, BJ, SJ, wildType } from "../src/cards.js";
import { explain, describeMove, displayOrder } from "./coach.js";
import { Bgm, TRACKS } from "./bgm.js";
import * as fbk from "./feedback.js";

const VERSION = "0.5.0"; // 和 index.html 设置里那行一起改

const $ = (s) => document.querySelector(s);
const SEAT_NAME = ["你", "下家", "对家", "上家"];
const PLACE = ["头游", "二游", "三游", "末游"];
const SUIT_CLS = ["sS", "sH", "sC", "sD"];
const SUIT_SYM = ["♠", "♥", "♣", "♦"];
const STORE = "guandan.web.v1";

// ---------------- 状态 ----------------
let st = null; // {seed, rules, log}
let g = null;
const settings = { speed: 700, auto: false, mem: false, sound: true, sort: "rank", coach: true, bgm: false, track: 0, nick: "" };
let shown = [null, null, null, null]; // 每个座位本轮桌上显示的出牌
let shownIdx = [-1, -1, -1, -1]; // 这几手在 log 里的位置(点桌上的牌标记用)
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
function ask(op, extra = {}) {
  const id = ++reqId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, op, seed: st.seed, rules: st.rules, log: extra.log || st.log, moves: extra.moves });
  });
}
const enc = (m) => [m.kind, m.key, m.cards];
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
function rebuild(seed, rules, log, extra) {
  // 同一场里重建(悔牌):教练评语和标记只留还在的那几手
  const old = extra || (st && st.seed === seed ? st : {});
  const keep = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => +k < log.length));
  st = { seed, rules, log: [], undos: old.undos || 0, evals: keep(old.evals), flags: keep(old.flags) };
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
      rebuild(s.seed, s.rules, s.log, s);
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
  shownIdx = [-1, -1, -1, -1];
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
      shownIdx = [-1, -1, -1, -1];
      shownTrick = g.trickId;
      lastNonPass = -1;
    }
    g.apply(mv);
    st.log.push([mv.kind, mv.key, mv.cards]);
    if (wasPlay) {
      shown[seat] = mv;
      shownIdx[seat] = st.log.length - 1;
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
    el.innerHTML = `<span class="face"><span class="cat-tl">${art}</span><span class="cat-big">${art}</span><span class="jt">${big ? "大王" : "小王"}</span></span>`;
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
let interpStamp = -1;
function render() {
  const lv = g.level;
  if (interpStamp !== st.log.length) $("#interp").hidden = true;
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
    pl.classList.toggle("flagged", shownIdx[s] >= 0 && !!st.flags[shownIdx[s]]);
    if (mv) {
      if (mv.isPass()) pl.innerHTML = '<span class="pass">不出</span>';
      else {
        for (const t of displayOrder(mv, lv)) pl.appendChild(cardEl(t, lv));
        pl.style.setProperty("--n1", String(Math.max(1, mv.cards.length - 1))); // 6 张以上叠紧一点,见 play.css
        if (mv.cards.some((t) => t === wildType(lv)) || mv.isBomb()) {
          const k = document.createElement("span");
          k.className = "kind";
          k.textContent = describeMove(mv, lv);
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
  if (!fresh) { n.hidden = true; $("#arena").classList.remove("has-notice"); return; }
  const lines = [];
  if (g.roundNo <= 1 && !g.prevOrder) lines.push(`新的一场,${SEAT_NAME[g.current]}先出`);
  if (g.antiTribute) lines.push("抗贡:进贡方共有两张大王,不进贡");
  for (const x of g.tribute) {
    lines.push(`${SEAT_NAME[x.from]} ${x.isReturn ? "还贡" : "进贡"} ${cardText(x.card)} 给${x.to === 0 ? "你" : SEAT_NAME[x.to]}`);
  }
  if (g.phase === Phase.Return) { if (!humanTurn()) lines.push(`等${SEAT_NAME[g.current]}还贡…`); }
  else if (g.prevOrder) lines.push(`${SEAT_NAME[g.current]}先出`);
  n.innerHTML = lines.join("<br>");
  n.hidden = lines.length === 0;
  $("#arena").classList.toggle("has-notice", !n.hidden);
}

const HEAD = 0.24; // 选中的牌要往上抬,留出 0.24 个牌宽
const maxCardW = () => (innerWidth >= 700 && innerHeight >= 640 ? 100 : 80);
/** n 张牌放进 W×H:挑排数,让牌最大;大小差不多时挑每张露得多的(好点)。 */
function fitHand(n, W, H) {
  let best = null;
  for (let rows = 1; rows <= 4; rows++) {
    const per = Math.ceil(n / rows);
    let w = H / (1.43 * (1 + 0.5 * (rows - 1)) + HEAD);
    if (per > 1) w = Math.min(w, W / (1 + 0.42 * (per - 1)));
    w = Math.min(w, W, maxCardW());
    const show = per > 1 ? Math.min(w * 0.64, (W - w) / (per - 1)) : w;
    if (!best || w > best.w + 0.5 || (w > best.w * 0.96 && show > best.show * 1.15)) best = { rows, per, w, show };
  }
  return best;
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
  const { rows, per, w } = fitHand(n, W, H);
  const dy = w * 1.43 * 0.5;
  const top0 = H - (w * 1.43 * (1 + 0.5 * (rows - 1)));
  // 各排用同一个间距、左边对齐,上下排的牌才对得上
  const step = per > 1 ? Math.min(w * 0.64, (W - w) / (per - 1)) : 0;
  const x0 = (W - (w + step * (per - 1))) / 2;
  ids.forEach((c, i) => {
    const row = Math.floor(i / per);
    const col = i - row * per;
    const el = cardEl(c.t, lv);
    el.style.setProperty("--w", w.toFixed(1) + "px");
    el.style.left = (x0 + col * step).toFixed(1) + "px";
    el.style.top = (top0 + row * dy).toFixed(1) + "px";
    el.style.zIndex = String(i + 1);
    el.dataset.id = c.id;
    el.setAttribute("role", "button");
    el.setAttribute("aria-pressed", String(sel.has(c.id)));
    if (col === per - 1 || i === n - 1) el.classList.add("last"); // 右边没有牌盖着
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
  if (mine && !wasMine) { sfx("turn"); prefetchEval().catch(() => {}); }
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
    pr.textContent = leading ? (g.jiefeng ? "接风,你先出" : "轮到你出牌") : cant ? "要不起" : "轮到你跟牌";
    pass.disabled = leading;
    if (cant) pass.classList.add("urge");
    play.disabled = sel.size === 0;
    hintB.disabled = false;
  } else {
    const fi = g.finished.indexOf(0);
    pr.textContent = settings.auto && g.current === 0 ? "托管中…" : fi >= 0 ? `你是${PLACE[fi]},看其他人打` : "";
  }
}

function openDlg(d) {
  if (d.open) return;
  d.tabIndex = -1;
  d.showModal();
  d.focus({ preventScroll: true });
  d.scrollTop = 0;
}
let toastTimer = 0;
function toast(msg, ms = 1800) {
  const t = $("#toast");
  // 弹层开着时牌桌被盖住,提示挪到最上面那个弹层里
  const dlg = [...document.querySelectorAll("dialog[open]")].pop();
  const host = dlg || $("#arena");
  if (t.parentNode !== host) host.appendChild(t);
  t.classList.toggle("in-dlg", !!dlg);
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
  ol.innerHTML = r.order.map((s, i) => `<li class="${team(s) === 0 ? "us" : ""}"><span class="tag place">${PLACE[i]}</span>${s === 0 ? myName() : SEAT_NAME[s]}${team(s) === 0 ? "(我方)" : "(对方)"}</li>`).join("");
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
  const rv = review();
  $("#resCoach").textContent = rv.n ? `你这局 ${rv.n} 手:和 AI 首选一致 ${rv.same} 手` + (rv.bad.length ? `,有 ${rv.bad.length} 手 AI 认为明显有更好的打法` : "") + "。" : "";
  const d = $("#resultDlg");
  hideCoach();
  openDlg(d);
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
  if (!$("#coach").hidden) return; // 教练在说话:牌桌停住,关掉气泡再接着打
  busy = true;
  const stamp = st.log.length;
  const seed = st.seed;
  const t0 = performance.now();
  try {
    const d = await ask("choose");
    aiMs.push(d.ms);
    // 每局第一手前,进贡 / 抗贡的公告多留一会儿
    const read = settings.speed > 0 && !$("#notice").hidden && (g.tribute.length || g.antiTribute) ? 2600 : settings.speed;
    const wait = read - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (st.seed === seed && st.log.length === stamp && !humanTurn() && $("#coach").hidden) {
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
  const stamp = st.log.length;
  const logBefore = st.log.slice();
  const pre = prefetchEval();
  // 出牌前的局面,教练讲理由用
  const snap = g.phase === Phase.Play ? { hand: g.hands[0].slice(), level: g.level, lastMove: g.lastMove, lastPlayer: g.lastPlayer,
    leading: g.isLeading(), counts: g.hands.map((h) => h.reduce((a, b) => a + b, 0)), me: 0 } : null;
  hideCoach();
  $("#toast").classList.remove("show");
  act([mv.kind, mv.key, mv.cards]);
  sel.clear();
  render();
  schedule();
  judge(stamp, mv, pre, logBefore, snap).catch((e) => console.warn("教练没评上", e));
}
$("#playBtn").onclick = () => {
  if (!humanTurn()) return;
  const types = selectedTypes();
  if (g.phase === Phase.Return) {
    const opt = g.returnOptions().find((o) => types.length === 1 && o.cards[0] === types[0]);
    if (!opt) return toast("还贡要选一张不大于 10 的牌(逢人配不能还)");
    return playHuman(opt);
  }
  // 选的正好是提示给的那手:就按提示的解释出,不再问「当作什么」
  if (hint && hint.stamp === st.log.length && hint.last) {
    const a = [...types].sort((x, y) => x - y).join(), b = [...hint.last.cards].sort((x, y) => x - y).join();
    if (a === b && !hint.last.isPass()) return playHuman(hint.last);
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
    b.textContent = describeMove(m, g.level);
    b.onclick = () => { $("#interp").hidden = true; playHuman(m); };
    box.appendChild(b);
  }
  interpStamp = st.log.length;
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
    const d = await prefetchEval();
    if (st.log.length !== stamp) return;
    hint = { stamp, moves: d.moves, q: d.q, i: 0 };
  }
  const k = hint.i % hint.moves.length;
  const m = hint.moves[k];
  hint.last = m;
  const qtxt = ` · 第 ${k + 1} 选,预计 ${lv3(hint.q[k])}`;
  hint.i++;
  sel.clear();
  if (m.isPass()) toast("建议:不出" + qtxt, 1800);
  else {
    const used = new Set();
    for (const t of m.cards) {
      const c = handCards.find((c) => c.t === t && !used.has(c.id));
      if (c) { used.add(c.id); sel.add(c.id); }
    }
    toast((m.kind === Kind.Tribute ? "还这张" : describeMove(m, g.level)) + qtxt, 1800);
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
  // 按在已选中的牌上:先不取消 —— 可能是要往上拖去出牌;松手没动才取消
  const was = sel.has(id);
  drag = { on: !was, seen: new Set([id]), id, x: e.clientX, y: e.clientY, moved: false, fling: false, loupe: false, pending: was };
  if (!was) setSel(id, true);
  hand.setPointerCapture(e.pointerId);
  // 长按 0.45 秒不动:放大看这张牌(撤回刚才那次点选)
  const d0 = drag;
  d0.timer = setTimeout(() => {
    if (drag !== d0 || d0.moved) return;
    d0.loupe = true;
    if (!d0.pending) setSel(id, false);
    const c = handCards.find((c) => c.id === id);
    if (c) showLoupe(c.t);
  }, 450);
});
hand.addEventListener("pointermove", (e) => {
  if (!drag || drag.loupe) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) { drag.moved = true; clearTimeout(drag.timer); }
  // 往上拖出手牌区:拖着选中的牌去桌上出
  const top = hand.getBoundingClientRect().top;
  if (!drag.fling && sel.size && humanTurn() && e.clientY < top - 24 && drag.y - e.clientY > 40) {
    drag.fling = true;
    ghost.innerHTML = "";
    for (const c of handCards.filter((c) => sel.has(c.id))) ghost.appendChild(cardEl(c.t, g.level));
    ghost.hidden = false;
    $("#arena").classList.add("drop-cue");
  }
  if (drag.fling) {
    ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    return;
  }
  // 主要往上走:是要拖牌,不沿路选牌
  if (drag.y - e.clientY > Math.abs(e.clientX - drag.x)) return;
  const el = cardAt(e.clientX, e.clientY);
  if (!el || drag.seen.has(el.dataset.id)) return;
  if (drag.pending) { drag.pending = false; setSel(drag.id, false); } // 横着扫:从已选的牌起扫就是连着取消
  drag.seen.add(el.dataset.id);
  setSel(el.dataset.id, drag.on);
});
const endDrag = (e) => {
  if (!drag) return;
  clearTimeout(drag.timer);
  loupe.hidden = true;
  if (drag.fling) {
    ghost.hidden = true;
    $("#arena").classList.remove("drop-cue");
    const ar = $("#arena").getBoundingClientRect();
    if (e && e.type === "pointerup" && e.clientY < hand.getBoundingClientRect().top - 10 && e.clientY > ar.top) $("#playBtn").click();
  } else if (drag.pending && !drag.moved && !drag.loupe) setSel(drag.id, false);
  drag = null;
};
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
  $("#interp").hidden = true;
  if (sel.size) { sel.clear(); renderHand(); renderActions(); }
});

// ---------------- 顶栏 / 设置 ----------------
$("#autoBtn").onclick = () => {
  settings.auto = !settings.auto;
  hideCoach();
  save();
  render();
  schedule();
};
$("#setBtn").onclick = () => {
  $("#optAFail").checked = (st.rules.aFailLimit || 0) > 0;
  $("#optSpeed").value = String(settings.speed);
  $("#optSound").checked = settings.sound;
  $("#optCoach").checked = settings.coach;
  $("#optBgm").checked = settings.bgm;
  $("#optTrack").value = String(settings.track);
  $("#optNick").value = settings.nick || "";
  const nf = Object.keys(st.flags || {}).length;
  $("#flagInfo").textContent = nf ? `这一场标记了 ${nf} 手,复制牌局代码时会一起带上。` : "";
  $("#importBox").hidden = true;
  $("#seedInfo").textContent = `种子 ${st.seed} · 第 ${g.roundNo} 局 · ${st.log.length} 步`;
  syncNewBtn();
  const avg = aiMs.length ? aiMs.reduce((a, b) => a + b, 0) / aiMs.length : 0;
  if (aiMs.length) $("#setInfo").textContent = `AI 平均每步 ${avg.toFixed(0)} ms(${aiMs.length} 步,最慢 ${Math.max(...aiMs).toFixed(0)} ms)`;
  openDlg($("#setDlg"));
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
function doUndo() {
  const i = undoTarget();
  if (i < 0) return;
  const old = st;
  rebuild(st.seed, st.rules, st.log.slice(0, i), { ...old, undos: (old.undos || 0) + 1 });
  resultShownFor = -1;
  if ($("#resultDlg").open) $("#resultDlg").close();
  hideCoach();
  save();
  toast("退回到你上一手之前");
  render();
  schedule();
}
$("#undoBtn").onclick = () => { if (humanTurn()) doUndo(); };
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
  for (const t of displayOrder(mv, lv)) box.appendChild(cardEl(t, lv));
  return box;
}
function renderLog() {
  const body = $("#logBody");
  body.innerHTML = "";
  $("#tabRound").classList.toggle("on", logTab === "round");
  $("#tabMatch").classList.toggle("on", logTab === "match");
  $("#tabReview").classList.toggle("on", logTab === "review");
  if (logTab === "review") return renderReview(body);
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
    d.className = "lrow" + (j.seat === 0 ? " me" : team(j.seat) === 0 ? " us" : "") + (st.flags[j.i] ? " flagged" : "");
    d.dataset.i = j.i;
    d.title = "点一下标记这手有问题";
    d.innerHTML = `<span class="who">${SEAT_NAME[j.seat]}</span>`;
    if (j.mv.isPass()) d.insertAdjacentHTML("beforeend", '<span class="pass">不出</span>');
    else {
      d.appendChild(miniCards(j.mv, lv));
      d.insertAdjacentHTML("beforeend", `<span class="desc">${describeMove(j.mv, lv)}</span>`);
    }
    const ev = st.evals[j.i];
    if (ev && ev.d >= 0.45) d.insertAdjacentHTML("beforeend", `<span class="evtag ${ev.d >= 1 ? "bad" : ""}">${ev.d >= 1 ? "失误?" : "可更好"}</span>`);
    if (st.flags[j.i]) d.insertAdjacentHTML("beforeend", '<span class="ftag">已标记</span>');
    box.appendChild(d);
  }
  if (!items.length) body.insertAdjacentHTML("beforeend", '<p class="res-note">还没人出牌。</p>');
  body.scrollTop = body.scrollHeight;
}
$("#logBtn").onclick = () => { renderLog(); openDlg($("#logDlg")); $("#logBody").scrollTop = 1e9; };
$("#logClose").onclick = () => $("#logDlg").close();
$("#tabRound").onclick = () => { logTab = "round"; renderLog(); };
$("#tabMatch").onclick = () => { logTab = "match"; renderLog(); };
$("#tabReview").onclick = () => { logTab = "review"; renderLog(); };
$("#logBody").addEventListener("click", (e) => {
  const r = e.target.closest(".lrow[data-i]");
  if (r) openFlag(+r.dataset.i);
});

// ---------------- 音效(WebAudio 合成,不加载文件) ----------------
let actx = null;
function ctx() {
  if (!actx) { try { actx = new AudioContext(); } catch { return null; } }
  if (actx.state === "suspended") actx.resume().catch(() => {});
  return actx;
}
const bgm = new Bgm(() => ctx());
// 浏览器要求先有一次点击才能出声:第一次点屏幕时把音频打开,背景音乐开着的话这时开始放
addEventListener("pointerdown", () => {
  if (settings.sound || settings.bgm) ctx();
  if (settings.bgm && !bgm.timer) bgm.start(settings.track);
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
const codeJson = () => JSON.stringify({ seed: st.seed, rules: st.rules, log: st.log, undos: st.undos || 0, flags: st.flags || {}, v: VERSION });
const encodeCode = () => "GD1." + btoa(unescape(encodeURIComponent(codeJson())));
/** 压缩过的牌局代码(GD2.,约 1/6 长),反馈用;浏览器不支持就退回 GD1。 */
async function encodeCodeShort() {
  try {
    const buf = new Uint8Array(await new Response(new Blob([codeJson()]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    let bin = "";
    for (const b of buf) bin += String.fromCharCode(b);
    return "GD2." + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch { return encodeCode(); }
}
function checkCode(json) {
  const o = JSON.parse(json);
  if (!Number.isInteger(o.seed) || !Array.isArray(o.log)) throw new Error("代码不完整");
  return o;
}
function decodeCode(text) {
  const m = /GD1\.([A-Za-z0-9+/=]+)/.exec(text.replace(/\s+/g, ""));
  if (!m) throw new Error("不是牌局代码");
  return checkCode(decodeURIComponent(escape(atob(m[1]))));
}
async function decodeShort(text) {
  const m = /GD2\.([A-Za-z0-9_-]+)/.exec(text.replace(/\s+/g, ""));
  if (!m) throw new Error("不是牌局代码");
  let json;
  try {
    const bin = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
    json = await new Response(new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  } catch { throw new Error("代码不完整,或这个浏览器太旧解不开"); }
  return checkCode(json);
}
$("#copyCode").onclick = async () => {
  const code = encodeCode();
  try { await navigator.clipboard.writeText(code); toast("已复制牌局代码"); }
  catch {
    $("#importBox").hidden = false;
    $("#importText").value = code;
    $("#importText").select();
    $("#importText").scrollIntoView({ block: "center" });
    toast("复制不了,代码在下面框里,手动复制", 3000);
  }
};
$("#showImport").onclick = () => {
  $("#importBox").hidden = !$("#importBox").hidden;
  $("#importText").value = "";
  if (!$("#importBox").hidden) $("#importBox").scrollIntoView({ block: "center" });
};
$("#importGo").onclick = async () => {
  try {
    const txt = $("#importText").value;
    const o = /GD2\./.test(txt) ? await decodeShort(txt) : decodeCode(txt);
    const keep = { ...st, log: st.log.slice() };
    try { rebuild(o.seed, o.rules || { aFailLimit: 0 }, o.log, { undos: o.undos || 0, flags: o.flags || {} }); }
    catch (e) { rebuild(keep.seed, keep.rules, keep.log, keep); throw new Error("这段牌局重放不了:" + e.message); }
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
  if (settings.sound) ctx();
  sfx("turn");
};

// ---------------- 教练六六:用网络的 Q 值评你的每一手 ----------------
// 网络输出 Q = 这一局预计升级数 / 3(guandan-rl 的训练目标)。自对弈量过(tools/q-gaps.js):
// 首选比中位出法高 0.14 Q(≈0.4 级)是常态,所以差 ≥0.45 级才说「可以更好」,≥1 级说「失误?」。都只是 AI 的估计。
const lv3 = (q) => { const v = Math.round(q * 30) / 10 || 0; return (v >= 0 ? "+" : "") + v.toFixed(1) + " 级"; };
let evalP = null;
function prefetchEval() {
  const stamp = st.log.length, seed = st.seed;
  if (evalP && evalP.stamp === stamp && evalP.seed === seed) return evalP.p;
  const p = ask("rank").then((d) => ({ moves: d.moves.map(decode), q: d.q }));
  evalP = { stamp, seed, p };
  return p;
}
async function judge(stamp, mv, pre, logBefore, snap) {
  const seed = st.seed;
  const { moves, q } = await pre;
  let i = moves.findIndex((m) => m.equals(mv));
  let qm;
  if (i >= 0) qm = q[i];
  else qm = (await ask("score", { moves: [enc(mv)], log: logBefore })).q[0];
  if (st.seed !== seed || st.log.length <= stamp) return; // 已经悔掉了
  const d = Math.max(0, (q[0] - qm) * 3);
  st.evals[stamp] = { d: +d.toFixed(2), best: enc(moves[0]), q: +(qm * 3).toFixed(2), bq: +(q[0] * 3).toFixed(2), n: moves.length };
  if (d >= 0.45 && snap) { try { st.evals[stamp].why = explain(snap, mv, moves[0]); } catch (e) { console.warn(e); } }
  save();
  if (settings.coach && !settings.auto && d >= 0.45 && !moves[0].equals(mv) && g.phase <= Phase.Play) showCoach(stamp);
}
function moveLabel(m, lv) {
  if (m.isPass()) return "不出";
  if (m.kind === Kind.Tribute) return "还 " + cardText(m.cards[0]).replace(/<[^>]+>/g, "");
  return describeMove(m, lv);
}
let coachFor = -1;
function showCoach(stamp) {
  const ev = st.evals[stamp];
  if (!ev) return;
  coachFor = stamp;
  const best = decode(ev.best);
  const box = $("#coach");
  const body = box.querySelector(".cb-text");
  body.innerHTML = "";
  const t = document.createElement("div");
  t.innerHTML = `<b>${ev.d >= 1 ? "这手可能是失误" : "这手可以更好"}</b>:AI 更想${best.isPass() ? "" : "出"}`;
  body.appendChild(t);
  const row = document.createElement("div");
  row.className = "cb-move";
  if (!best.isPass()) row.appendChild(miniCards(best, g.level));
  row.insertAdjacentHTML("beforeend", `<span>${moveLabel(best, g.level)}</span>`);
  body.appendChild(row);
  if (ev.why && ev.why.length) {
    const w = document.createElement("div");
    w.className = "cb-why";
    w.textContent = "可能是因为:" + ev.why.join(" ");
    body.appendChild(w);
  }
  body.insertAdjacentHTML("beforeend", `<small>按 AI 估计,这一局能多升约 ${ev.d.toFixed(1)} 级。理由是按牌面归纳的,只作参考。</small>`);
  $("#cbUndo").hidden = undoTarget() !== stamp;
  box.hidden = false;
}
function hideCoach() {
  const was = !$("#coach").hidden;
  $("#coach").hidden = true;
  coachFor = -1;
  if (was) schedule();
}
$("#cbOk").onclick = hideCoach;
$("#cbUndo").onclick = () => { hideCoach(); doUndo(); };
$("#cbDisagree").onclick = () => {
  if (coachFor >= 0) {
    st.flags[coachFor] = { note: (st.flags[coachFor]?.note) || "不同意教练", coach: 1 };
    save();
    toast("记下了:你觉得这手没错");
  }
  hideCoach();
  render();
};
/** 本局你的每一手和 AI 首选比。 */
function review() {
  let start = 0;
  for (let k = journal.length - 1; k >= 0; k--) if (journal[k].n) { start = k + 1; break; }
  const mine = journal.slice(start).filter((j) => !j.n && j.seat === 0);
  let same = 0;
  const bad = [];
  for (const j of mine) {
    const ev = st.evals[j.i];
    if (!ev) continue;
    if (ev.d < 0.15) same++;
    if (ev.d >= 0.45) bad.push({ j, ev });
  }
  return { n: mine.filter((j) => st.evals[j.i]).length, same, bad, all: mine };
}
function renderReview(body) {
  const rv = review();
  const lv = g.level;
  if (!rv.all.length) { body.innerHTML = '<p class="res-note">这局你还没出过牌。</p>'; return; }
  body.insertAdjacentHTML("beforeend", `<p class="res-note">第 ${g.roundNo} 局,你出了 ${rv.all.length} 手(评过 ${rv.n} 手):和 AI 首选差不多的 ${rv.same} 手,` +
    `AI 认为明显有更好打法的 ${rv.bad.length} 手。差多少按 AI 估计的这一局升级数算,只作参考;不同意就点那一行标记。</p>`);
  if (!rv.bad.length) { body.insertAdjacentHTML("beforeend", '<p class="res-line">这局没有明显的失误。</p>'); return; }
  for (const { j, ev } of rv.bad) {
    const d = document.createElement("div");
    d.className = "rv" + (st.flags[j.i] ? " flagged" : "");
    const best = decode(ev.best);
    d.innerHTML = `<div class="rv-h"><span class="evtag ${ev.d >= 1 ? "bad" : ""}">${ev.d >= 1 ? "失误?" : "可更好"}</span>差约 ${ev.d.toFixed(1)} 级</div>`;
    const a = document.createElement("div");
    a.className = "lrow me";
    a.dataset.i = j.i;
    a.innerHTML = '<span class="who">你出</span>';
    if (!j.mv.isPass()) a.appendChild(miniCards(j.mv, lv));
    a.insertAdjacentHTML("beforeend", `<span class="desc">${moveLabel(j.mv, lv)}</span>` + (st.flags[j.i] ? '<span class="ftag">已标记</span>' : ""));
    const b = document.createElement("div");
    b.className = "lrow";
    b.innerHTML = '<span class="who">AI 选</span>';
    if (!best.isPass()) b.appendChild(miniCards(best, lv));
    b.insertAdjacentHTML("beforeend", `<span class="desc">${moveLabel(best, lv)}</span>`);
    d.append(a, b);
    if (ev.why && ev.why.length) {
      const w = document.createElement("div");
      w.className = "rv-why";
      w.textContent = "可能是因为:" + ev.why.join(" ");
      d.appendChild(w);
    }
    body.appendChild(d);
  }
}
$("#resReview").onclick = () => { logTab = "review"; renderLog(); openDlg($("#logDlg")); };
$("#optBgm").onchange = (e) => {
  settings.bgm = e.target.checked;
  save();
  if (settings.bgm) bgm.start(settings.track); else bgm.stop();
};
$("#optTrack").onchange = (e) => {
  settings.track = +e.target.value;
  save();
  if (settings.bgm) { bgm.stop(); bgm.start(settings.track); }
};
$("#optNick").oninput = (e) => {
  settings.nick = e.target.value.replace(/[<>&"']/g, "").slice(0, 8);
  save();
  renderNick();
};
function renderNick() {
  const n = (settings.nick || "").trim();
  const lab = document.querySelector(".seat.s0 .label");
  lab.querySelector(".name").textContent = n || "我";
  lab.classList.toggle("named", !!n);
}
const myName = () => (settings.nick || "").trim() || "你";
$("#optCoach").onchange = (e) => { settings.coach = e.target.checked; save(); if (!settings.coach) hideCoach(); };

// ---------------- 标记有问题的一手 ----------------
let flagI = -1;
function openFlag(i) {
  const j = journal.find((x) => x.i === i && !x.n);
  if (!j) return;
  flagI = i;
  const f = st.flags[i];
  $("#flagWho").textContent = `${SEAT_NAME[j.seat]}${j.ret ? "还贡" : "出的这手"}`;
  const mv = $("#flagMove");
  mv.innerHTML = "";
  if (!j.mv.isPass()) mv.appendChild(miniCards(j.mv, g.level));
  mv.insertAdjacentHTML("beforeend", `<span>${moveLabel(j.mv, g.level)}</span>`);
  $("#flagNote").value = f ? f.note || "" : "";
  $("#flagDel").hidden = !f;
  openDlg($("#flagDlg"));
}
$("#flagSave").onclick = () => {
  if (flagI < 0) return;
  st.flags[flagI] = { note: $("#flagNote").value.trim().slice(0, 300) };
  save();
  $("#flagDlg").close();
  toast("已标记,复制牌局代码时会带上");
  render();
};
$("#flagDel").onclick = () => { delete st.flags[flagI]; save(); $("#flagDlg").close(); render(); };
$("#flagCancel").onclick = () => $("#flagDlg").close();
for (let s2 = 0; s2 < 4; s2++) {
  document.querySelector(`.seat.s${s2} .played`).addEventListener("click", (e) => {
    if (sel.size) return; // 选着牌时点桌面 = 取消选牌
    e.stopPropagation();
    if (shownIdx[s2] >= 0) openFlag(shownIdx[s2]);
  });
}

// ---------------- 反馈问题 → GitHub issue(web/feedback.js) ----------------
let fbKind = "ui", fbId = "", fbCodeStr = "", fbBusy = false;
const fbUrl = () => window.__gd.feedbackUrl ?? fbk.FEEDBACK_URL;
function openFeedback(kind) {
  if (kind) setFbKind(kind);
  if (!fbId) fbId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  // 先压好:点「去 GitHub」时要在同一次点击里开新页,不能再等
  fbCodeStr = encodeCode();
  encodeCodeShort().then((c) => { fbCodeStr = c; });
  $("#fbForm").hidden = false;
  $("#fbDone").hidden = $("#fbErr").hidden = true;
  $("#fbSend").hidden = false;
  $("#fbGithub").hidden = true;
  $("#fbSend").textContent = fbUrl() ? "提交" : "去 GitHub 提交";
  $("#fbNote").textContent = "提交后公开显示在 GitHub 上,谁都能看到,别写电话、姓名这类个人信息。会带上版本号、浏览器型号和屏幕尺寸,不带昵称。" +
    (fbUrl() ? "" : "需要登录 GitHub 账号。");
  syncFb();
  openDlg($("#fbDlg"));
}
function setFbKind(k) {
  fbKind = k;
  for (const b of $("#fbKinds").children) { const on = b.dataset.k === k; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
}
const syncFb = () => { $("#fbSend").disabled = fbBusy || !$("#fbText").value.trim(); };
const fbData = () => ({
  id: fbId, kind: fbKind, text: $("#fbText").value.trim(),
  info: { 版本: VERSION, 屏幕: `${innerWidth}×${innerHeight} @${+devicePixelRatio.toFixed(2)}`, 浏览器: navigator.userAgent.slice(0, 300), 牌局: `第 ${g.roundNo} 局,打 ${RANK_NAMES[g.level]},${st.log.length} 步`, 规则: st.rules.aFailLimit ? "打 A 三次不过退回 2" : "国家规则" },
  code: $("#fbCode").checked ? fbCodeStr : "",
});
function fbToGithub() {
  const { url, paste } = fbk.githubLink(fbData());
  if (paste) navigator.clipboard?.writeText(paste).catch(() => {});
  window.open(url, "_blank", "noopener");
}
$("#fbOpen").onclick = () => openFeedback();
$("#resFeedback").onclick = () => openFeedback();
$("#fbKinds").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) setFbKind(b.dataset.k); };
$("#fbText").oninput = syncFb;
$("#fbGithub").onclick = fbToGithub;
$("#fbCancel").onclick = () => $("#fbDlg").close();
$("#fbSend").onclick = async () => {
  if (fbBusy || !$("#fbText").value.trim()) return;
  if (!fbUrl()) return fbToGithub();
  const id = fbId;
  fbBusy = true;
  syncFb();
  $("#fbSend").textContent = "提交中…";
  $("#fbErr").hidden = $("#fbGithub").hidden = true;
  $("#fbText").disabled = true;
  try {
    const r = await fbk.submit(fbData(), fbUrl());
    $("#fbText").value = "";
    fbId = ""; // 下一条用新编号
    $("#fbForm").hidden = $("#fbSend").hidden = true;
    const a = document.createElement("a");
    a.href = r.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = `#${r.number}`;
    $("#fbDone").replaceChildren("收到了,谢谢。编号 ", a, ",点编号能看处理进度。");
    $("#fbDone").hidden = false;
  } catch (e) {
    fbId = id; // 重试还用同一个编号,不会重复建
    $("#fbErr").textContent = `${e.message}。你写的内容还在,可以再试一次,或去 GitHub 提交(要登录)。`;
    $("#fbErr").hidden = $("#fbGithub").hidden = false;
    $("#fbErr").scrollIntoView({ block: "nearest" });
  } finally {
    fbBusy = false;
    $("#fbText").disabled = false;
    $("#fbSend").textContent = "提交";
    syncFb();
  }
};

// ---------------- 拖牌出牌 / 长按放大 ----------------
const ghost = $("#dragGhost");
const loupe = $("#loupe");
function showLoupe(t) {
  loupe.innerHTML = "";
  const c = cardEl(t, g.level);
  loupe.appendChild(c);
  loupe.hidden = false;
}

// ---------------- 尺寸 ----------------
function layout() {
  const w = innerWidth, h = innerHeight;
  const G = $("#game");
  const ml = h < 520 && w > h;
  const mw = !ml && w >= 900 && h >= 640;
  G.classList.toggle("m-l", ml);
  G.classList.toggle("m-w", mw);
  let hh = ml ? Math.min(110, h * 0.26) : mw ? 210 : Math.min(230, Math.max(150, h * 0.28));
  // 满手 27 张用不了这么高就收一点,别在牌桌和手牌之间空一大块
  const f = fitHand(27, $("#hand").clientWidth, hh);
  hh = Math.min(hh, f.w * (1.43 * (1 + 0.5 * (f.rows - 1)) + HEAD) + 2);
  G.style.setProperty("--hand-h", Math.round(hh) + "px");
  const a = $("#arena").getBoundingClientRect();
  const ms = !ml && !mw && a.height < 330; // 矮牌桌(小屏竖着,又开了记牌器 / 浏览器地址栏)
  G.classList.toggle("m-s", ms);
  $("#arena").style.setProperty("--tcw", Math.round(Math.max(32, Math.min(64, a.width / 8.5, a.height / (ms ? 6.4 : ml ? 5.4 : 5)))) + "px");
  if (g) renderHand();
}
addEventListener("resize", layout);

// ---------------- 开始 ----------------
load();
renderNick();
layout();
render();
schedule();
// 只给测试用:把少见的画面直接摆出来看版面(不进牌局、不存档)
function demo(what) {
  hideCoach();
  if (what === "coach") {
    const m = g.legalMoves().find((m) => m.cards.length >= 5) || g.legalMoves()[0];
    st.evals[-9] = { d: 1.3, best: enc(m), why: ["你用了「4 张 8 炸弹」;AI 不用炸,出「单张 J」就管得上(这差不多是你最后的炸弹)。", "你的出法用掉了逢人配(♥2),AI 的不用:逢人配留着能凑炸弹、同花顺。"] };
    showCoach(-9);
    delete st.evals[-9];
    $("#cbUndo").hidden = false;
  } else if (what === "big") {
    const w = wildType(g.level), r = (g.level + 3) % 13, q = (g.level + 6) % 13, all = (x) => [0, 0, 1, 1, 2, 2, 3, 3].map((s) => x * 4 + s);
    shown = [new Move(Kind.Bomb, strength(r, g.level), [...all(r).slice(0, 4), w, w]), new Move(Kind.Bomb, strength(q, g.level), all(q)), new Move(Kind.Bomb, strength(r, g.level), [...all(r), w, w]), new Move(Kind.Tube, 9, [32, 33, 36, 37, 40, 41])];
    shownTrick = g.trickId;
    const n = g.history;
    g.history = [{}]; // 公告收起
    render();
    g.history = n;
  } else if (what === "out") {
    document.querySelectorAll(".seat .tags").forEach((t, i) => { t.innerHTML = `<span class="tag ${i === 2 ? "cnt" : "place"}">${i === 2 ? 10 : PLACE[i]}</span>`; });
  } else if (what === "interp") {
    $("#interpOpts").innerHTML = "<button class=btn>同花顺 5-9</button><button class=btn>同花顺 6-10</button><button class=btn>4 张 10 炸弹</button>";
    $("#interp").hidden = false;
  }
}
window.__gd = { demo, get g() { return g; }, get st() { return st; }, settings, aiMs };
