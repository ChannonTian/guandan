// 少见画面的版面检查:还贡、进贡公告、教练气泡、四家都是大炸弹、名次标签、「当作什么」、弹层里的提示。截图存输出目录。
// 用法:python3 -m http.server 8765 &  node test/web-states.cjs test/out
const { chromium } = require('playwright');
const out = process.argv[2];
const sizes = { se:[375,667], sebar:[375,553], a360:[360,640], ip14:[390,844], land:[844,390], lands:[667,331], ipad:[820,1180], desk:[1366,800] };
(async () => {
  const { findOverlaps } = await import('./ui-overlap.js');
  const b = await chromium.launch();
  const names = Object.keys(sizes);
  const one = async (n) => {
    const [w,h] = sizes[n];
    const c = await b.newContext({ viewport:{width:w,height:h}, reducedMotion:'reduce', hasTouch:w<900 });
    const p = await c.newPage(); p.on('pageerror',e=>console.log(n,'ERR',String(e)));
    const shot=async(k,chk=true)=>{ await p.waitForTimeout(250); await p.screenshot({path:`${out}/${n}-${k}.png`}); if(chk){const o=await p.evaluate(findOverlaps); if(o.length) console.log(n,k,o.join(' | '));} };
    await p.goto('http://localhost:8765/index.html');
    await p.waitForFunction(()=>document.querySelector('#setInfo').textContent.includes('网络'),null,{timeout:60000});
    // 1 还贡公告
    await p.evaluate(async()=>{ const {Game,Phase}=await import('/src/game.js'); const {Move}=await import('/src/moves.js');
      // 从第 1 局打到你要还贡:用种子搜一场,走最小合法出法
      outer: for(let seed=1;seed<400;seed++){ const g=new Game(seed,{aFailLimit:0}); const log=[]; let x=seed;
        while(g.phase===1){ const ms=g.legalMoves(); x=(x*1103515245+12345)>>>0; const m=(g.current%2===0)?ms[ms.length-1]:ms[0]; log.push([m.kind,m.key,m.cards]); g.apply(m); if(log.length>600) continue outer; }
        if(g.phase!==2) continue; g.nextRound(); log.push('n'); 
        if(g.phase===0 && g.tribute.length===2 && g.pendingReturns.some(r=>r[0]===0)) { while(g.current!==0){const m=g.returnOptions()[0]; log.push([m.kind,m.key,m.cards]); g.apply(m);} 
          localStorage.setItem('guandan.web.v1',JSON.stringify({seed,rules:{aFailLimit:0},log,undos:0,evals:{},flags:{},settings:{speed:700,auto:false,mem:true,sound:false,sort:'rank',coach:true,bgm:false,track:0,nick:''}})); return; } }
      throw new Error('没搜到'); });
    await p.reload(); await p.waitForTimeout(800); await shot('1return');
    await p.evaluate(()=>document.querySelector('#hintBtn').click()); await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('预计'),null,{timeout:20000}); await shot('2rhint',false);
    await p.evaluate(()=>document.querySelector('#playBtn').click()); await p.waitForTimeout(500); await shot('3notice');
    // 2 大牌:四家都摆 8 张炸 / 三连对
    await p.evaluate(async()=>{ window.__gd.settings.speed=1e8; const {Move}=await import('/src/moves.js'); });
    await p.waitForTimeout(200);
    // 3 教练气泡(造一条评语)
    const has=await p.evaluate(()=>typeof window.__gd.demo==='function');
    if(has){ await p.evaluate(()=>window.__gd.demo('coach')); await shot('4coach',false);
      const hit=await p.evaluate(()=>['#cbUndo','#cbDisagree','#cbOk'].map(s=>{const e=document.querySelector(s); if(e.hidden) return ''; const r=e.getBoundingClientRect(); const t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); return e.contains(t)?'':s+' 点不到';}).join('')); if(hit) console.log(n,'coach',hit);
      await p.evaluate(()=>window.__gd.demo('big')); await shot('5big');
      await p.evaluate(()=>window.__gd.demo('out')); await shot('6out');
      await p.evaluate(()=>window.__gd.demo('interp')); await shot('7interp',false); }
    await p.evaluate(()=>{ document.querySelector('#interp').hidden=true; document.querySelector('#setBtn').click(); document.querySelector('#copyCode').click(); }); await shot('8settoast',false);
    await c.close();
  };
  while(names.length) await Promise.all(names.splice(0,3).map(one));
  await b.close();
})();
