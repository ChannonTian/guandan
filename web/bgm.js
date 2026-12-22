// 背景音乐:WebAudio 现场合成,不加载音频文件。三首都是按五声音阶随机生成后固定下来的小循环(种子固定,每次听到的一样)。
// 音量压得很低,页面切到后台自动停。
const PENTA = [0, 2, 4, 7, 9]; // 宫商角徵羽
export const TRACKS = [
  { name: "茶馆", bpm: 84, root: 60, seed: 7, prog: [0, 9, 5, 7], lead: "pluck", density: 0.55 },
  { name: "夜市", bpm: 104, root: 62, seed: 23, prog: [0, 7, 9, 4], lead: "pluck", density: 0.75, bass: true },
  { name: "慢板", bpm: 66, root: 57, seed: 41, prog: [0, 5, 7, 5], lead: "bell", density: 0.35 },
];
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296);
}
/** 一首 = 4 小节 × 8 个八分音符的旋律 + 每小节一个和弦根音。 */
function compose(t) {
  const r = rng(t.seed);
  const notes = [];
  let deg = 2;
  for (let bar = 0; bar < 4; bar++) {
    for (let i = 0; i < 8; i++) {
      if (r() > t.density && i % 2) continue;
      deg = Math.max(0, Math.min(9, deg + Math.round((r() - 0.5) * 3)));
      const oct = Math.floor(deg / 5), p = PENTA[deg % 5];
      notes.push({ step: bar * 8 + i, midi: t.root + 12 + oct * 12 + p, len: r() < 0.25 ? 2 : 1 });
    }
  }
  return notes;
}

export class Bgm {
  constructor(getCtx) {
    this.getCtx = getCtx;
    this.track = 0;
    this.on = false;
    this.timer = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.pause(); else if (this.on) this.resume();
    });
  }
  start(track = this.track) {
    this.track = track;
    this.on = true;
    this.resume();
  }
  stop() {
    this.on = false;
    this.pause();
  }
  pause() {
    clearInterval(this.timer);
    this.timer = 0;
    if (this.master) {
      const ctx = this.master.context;
      this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      const m = this.master;
      setTimeout(() => m.disconnect(), 800);
      this.master = null;
    }
  }
  resume() {
    const ctx = this.getCtx();
    if (!ctx || this.timer) return;
    const t = TRACKS[this.track];
    this.notes = compose(t);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.gain.setTargetAtTime(0.055, ctx.currentTime, 0.8);
    this.master.connect(ctx.destination);
    this.eighth = 60 / t.bpm / 2;
    this.t0 = ctx.currentTime + 0.1;
    this.next = 0; // 下一个要排的八分音符(全局计数)
    const tick = () => this.schedule(ctx, t);
    tick();
    this.timer = setInterval(tick, 120);
  }
  schedule(ctx, t) {
    const until = ctx.currentTime + 0.4;
    while (this.t0 + this.next * this.eighth < until) {
      const step = this.next % 32, at = this.t0 + this.next * this.eighth;
      if (step % 8 === 0) this.pad(ctx, t.root + t.prog[step / 8], at, this.eighth * 8);
      if (t.bass && step % 4 === 0) this.voice(ctx, hz(t.root - 12 + t.prog[Math.floor(step / 8)]), at, this.eighth * 1.6, "sine", 0.5);
      for (const n of this.notes) if (n.step === step) this.voice(ctx, hz(n.midi), at, this.eighth * n.len * (t.lead === "bell" ? 3 : 1.2), t.lead === "bell" ? "sine" : "triangle", t.lead === "bell" ? 0.35 : 0.45);
      this.next++;
    }
  }
  voice(ctx, f, at, dur, type, vol) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(this.master);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
  pad(ctx, rootMidi, at, dur) {
    for (const iv of [0, 7, 16]) { // 根音、五度、高八度的大三度:开放和弦,软
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = hz(rootMidi - 12 + iv);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.16, at + dur * 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(g).connect(this.master);
      o.start(at);
      o.stop(at + dur + 0.05);
    }
  }
}
