# guandan

掼蛋规则引擎 + AI,纯 JavaScript,浏览器和 Node 都能直接跑。

**[在线试玩测试版](https://channontian.github.io/guandan/)** —— 你和三个 AI 打一整场。

- **规则:** 国家体育总局棋牌运动管理中心《竞技掼蛋竞赛规则(试行)》,全文存档在 [`docs/rules-2022-competition.md`](docs/rules-2022-competition.md)。
- **AI 起点:** [wlx7/guandan-rl](https://github.com/wlx7/guandan-rl)(MIT)v1.16.1 的规则引擎与网络,从 Rust 移植成 JS;选它的理由见 [`docs/arena.md`](docs/arena.md)(公开掼蛋 AI 里最强)。
- **对账:** JS 版与原版逐步对照,发牌、合法出法、网络输入逐位相同,网络打分误差 < 1e-5、选的牌相同,见 [`docs/progress.md`](docs/progress.md)。

## 目录

| 路径 | 内容 |
|---|---|
| `src/cards.js` | 牌的编号、随机数(xoshiro256**,与原版同种子同发牌) |
| `src/moves.js` | 牌型、比大小、合法出法生成、一组牌的全部解释 |
| `src/game.js` | 一整场:发牌、进贡 / 还贡 / 抗贡、出牌、接风、升级、过 A |
| `src/features.js` | 网络输入编码 |
| `src/net.js` | Q 网络前向(LSTM + MLP,float32) |
| `models/rl-v1.16.1.*` | guandan-rl v1.16.1 随包网络(768 宽、LSTM 384、读最近 96 手;530 万参数,float16 10.6 MB) |
| `index.html`、`web/` | 网页版:真人对 3 个 AI(沿用六六八十分的设计;AI 跑在 Web Worker) |
| `test/check-ref.js` | 与原版对账 |
| `test/web-e2e.js` | 网页版整局测试(10 个设备尺寸,含遮挡检查) |
| `test/web-states.cjs` | 少见画面的版面检查 |
| `docs/ui-research.md` | 界面竞品研究:看了谁、采用和没采用什么 |
| `docs/feedback/` | 网页反馈 → GitHub issue 的中转脚本和部署步骤 |
| `tools/ref/gen_ref.py` | 用原版生成对账数据 |
| `tools/export_weights.py` | 原版 checkpoint → JS 权重 |
| `tools/arena/` | 官方离线裁判下的互打脚本 |

## 跑

```bash
python3 -m http.server 8000      # 然后浏览器开 http://localhost:8000/
node test/check-ref.js            # 默认对 test/data/ref-seed1.jsonl.gz(1 整场、808 步)
node test/check-ref.js --no-net   # 只对规则和特征(快)
```

## 许可

网页用的字体(Fraunces、Figtree、Noto Sans SC)是 OFL-1.1,许可在 `web/fonts/`。

移植自 guandan-rl(MIT,Copyright (c) 2026 wlx7),原许可见 [`third_party/guandan-rl-LICENSE`](third_party/guandan-rl-LICENSE)。
