# 掼蛋 AI:现成研究、模型、权重、训练方法(调研 2026-12-19)

数字都是各论文 / 仓库**作者自报**,没复现;对手、指标、局数各不相同,跨来源不能直接比。

## 一、结论先说

1. **有能直接用的开放权重(都是 Apache-2.0 / MIT):**
   - `wlx7/guandan-rl`(MIT,DMC + Rust 搜索)自报对 DanZero 官方模型 274/280 场、对 Botzone 第一 DanLM 103/120 场 —— **目前自报最强、文档最全、规则实现最全**(逢人配、进贡 / 还贡 / 抗贡、接风、过 A 都有)。权重 `guandan-medium.pt` 12.7 MB。
   - `Lloomverse/DanKS-Train`(Apache-2.0,PPO)放出 `top10_selector_v3_online.pt`;单卡可训,约 4340 步/秒;只报了对自己旧版本的胜率(57.5%,200 局)。
   - 金山 `Calix-L/DanKS`(Apache-2.0,830 星,论文 arXiv 2612.18124 CardKS)代码全开,**仓库本身不含权重**;另有人类专家数据集 KSCB(1305 场、122 万决策点)。
2. **学术主线 = DouZero 那一套搬过来:** DMC 自对弈(DanZero)→ DMC 出候选 + PPO 选(DanZero+)→ 加行为约束 / LSTM 历史(GuanZero)→ 候选检索 + PPO(CardKS)。**没有一家学进贡 / 还贡,全是规则**;没有一家做显式读牌(信念建模),OpenGuanDan 把这两样列为开放问题。
3. **离「超人」还远:** OpenGuanDan(2026)的人机实验里最强的学术 AI 对人类只赢 42.5%(对高手 42.4%),DanZero 34.3%。—— 但这是 2023~2024 年的模型,不含 guandan-rl / DanKS。
4. **大模型:** 直接让 GPT-4o / DeepSeek 打几乎不会赢;用 DanZero 当老师 LoRA 微调 7~9B 模型能接近老师(NeurIPS 2025)。对我们没用处,除非要「讲解」。
5. **和 80fen 的经验对得上的地方:** 大家都卡在「动作空间大 → 先剪成少数候选再选」「收官靠搜索 + 猜牌」;guandan-rl 已经在做 SMC 猜牌 + 残局精确求解,和我们 v0.8.8 的收官搜索是同一条路。

## 二、开源代码与权重

| 仓库 | 是什么 | 许可 | 算法 | 权重 | 规则覆盖 | 语言 | 强度(自报) |
|---|---|---|---|---|---|---|---|
| [wlx7/guandan-rl](https://github.com/wlx7/guandan-rl) | 完整训练 + 对战 + Windows / 安卓包 | MIT | DMC 自对弈(无人类数据)+ Rust 搜索:增量 LSTM、SMC 信念重采样、≤ 28 张残局精确解 | 有,medium 12.7 MB(约 2.5M 参数);large 5.5M 参数读最近 96 手 | 逢人配、贡 / 还 / 抗贡、接风、过 A、打 A 三次不过回 2 | Rust 规则 + PyO3,PyTorch 训练,JS 界面 | 对 DanZero(用全国赛官方裁判程序)69.8% 小局、274/280 场;对首届赛最强规则 AI 90.7%、280/280;对 DanLM 63.5%、103/120;累计自对弈 221 亿决策(双 4090) |
| [Calix-L/DanKS](https://github.com/Calix-L/DanKS) | 金山 AI 产品中心;三代 AI + 网页对战服 KSPlay | Apache-2.0 | V1 NumPy 候选选择 → V2 ONNX → V3 带记忆 / 队伍信念特征的 actor-critic + PPO;V3Pro 在 ≤ 16 张时加残局搜索 | **仓库不含** | 未在 README 列明 | Python 3.11、PyTorch、ONNX、Go | README 无数字,见 CardKS 论文 |
| [Lloomverse/DanKS-Train](https://github.com/Lloomverse/DanKS-Train) | DanKS 单机可训版 | Apache-2.0(代码 + 权重) | 在线自对弈 PPO,前 10 候选选择器 | 有,v0.1.1 `top10_selector_v3_online.pt` | 贡 / 还 / 抗贡、升级 | Python、PyTorch | 只对自己:对初始 57.5%(200 局)、对 v0.1.0 55%~56.5% |
| [GameAI-NJUPT/OpenGuanDan](https://github.com/GameAI-NJUPT/OpenGuanDan) | 南邮 + 南大 + 网易伏羲的基准平台(模拟器 + WebSocket 协议),不含 AI | 未写 | — | — | 贡 / 还 / 抗贡阶段都有 | Java 服务端 + Python 桥 | 约 2500 万步/小时(10 环境,i9-13900K) |
| [dashidhy/DanLM](https://github.com/dashidhy/DanLM) | Botzone 掼蛋榜第一 | 未读 | 自对弈 RL + 因果序列建模 | 未读 | 未读 | Python | 被 guandan-rl 当对手 |
| [kakajun/guandan-nn](https://github.com/kakajun/guandan-nn) | 网页陪打,跑 DanKS V3 权重 | 美术素材 CC BY-NC-SA | 只推理;进贡走规则 | 打包了 DanKS V3 | 贡 / 还、接风、过 A、逢人配 | Vue + FastAPI | — |
| [THUDM/LLM4CardGame](https://github.com/THUDM/LLM4CardGame) | 大模型打牌(含掼蛋) | 未读 | DanZero 当老师,LoRA 微调 | 未读 | — | Python | 见下 |

其余小仓库(规则 AI、早期 DMC):ChinaZZH/GuanDan(Java 服务端 2017)、AltmanD/guandan_mcc、NUAA-guandan(模仿 + DRL 2022)、samuelgzx/RL_GuanDan、agil27/Quentain、osmanthuspeace/guandan-ai(规则 + 残局搜索,跑在 OpenGuanDan 上)。**DanZero / DanZero+ 官方代码没找到公开仓库**(论文写「见补充材料」)。

## 三、论文

| 论文 | 时间 | 方法要点 | 算力 | 评测(自报) |
|---|---|---|---|---|
| **DanZero** [arXiv 2210.17087](https://arxiv.org/abs/2210.17087),中科大 | 2022-10(CoG 2023) | DMC;状态 513 维(自己手牌 / 未见牌 / 要压的牌 / 搭档上一手 / 三家余张 / 已出牌 / 级数 / 逢人配标记),动作 54 维计数向量,MLP 打 Q(s,a),枚举全部合法动作(开局可 > 5000 个);进贡走规则;奖励 ±3/±2/±1 | 30 天,80 个 actor + 1 张 RTX 3070(摘要写 160 CPU,正文不一致) | 对首届比赛前 8 名规则 AI 各 1000 局:83%~100%;对 10 位真人 100+ 局约 60% |
| **DanZero+** [arXiv 2312.02561](https://arxiv.org/abs/2312.02561) | 2023-12(IEEE ToG) | DMC 打分取前 k(k=2 最好)→ PPO 在候选里选;k 越大反而越差 | PPO 不到 1 天(40 actor),前提是先有 30 天的 DMC | PPO k=2 对 DMC 55.1%;对规则 AI 86%~93% |
| **GuanZero** [arXiv 2402.13582](https://arxiv.org/abs/2402.13582) | 2024-02 | DMC + LSTM 读最近 20 手;108 维 one-hot;加三种「行为」标记(配合让牌、压最少余牌者、给快走完的搭档送小牌) | 不到 1 周见收敛(硬件未写) | 对首届冠军 CGAIAC 81%~82%;对 DouZero 式 RL 75%~77% |
| **SDMC** 《基于深度强化学习的掼蛋扑克博弈求解》,葛振兴等(南大),《计算机研究与发展》61(1) 2024 | 2024 | 软 DMC:融入领域知识加速、软动作采样 | — | 第 2 届中国人工智能博弈算法大赛冠军 |
| **GS2**(Ge 等 2023,博弈论方法) | 2023 | 见 OpenGuanDan 引用 | — | OpenGuanDan 里最强:对 SDMC 56.7%、对 DanZero 62% |
| **OpenGuanDan** [arXiv 2602.00676](https://arxiv.org/abs/2602.00676),南邮 / 南大 / 网易伏羲 | 2026-01 | 基准:模拟器 + 每位玩家独立 API(PLAY / TRIBUTE / PAYTRIBUTE) | — | 人机:16 位志愿者,GS2 42.5%、SDMC 39.6%、DanZero 34.3%;作者:学习型明显强于规则型,未到超人;**进贡 / 还贡策略弱、需要读牌和子博弈求解** |
| **CardKS** [arXiv 2612.18124](https://arxiv.org/abs/2612.18124),金山 | 2026-12 | 按剩余手牌结构检索前 K 候选 → 候选条件 actor-critic、在线 PPO;附人类专家集 KSCB、模拟器 KSPlay;也测斗地主、Gin Rummy | 未读 | 未读(代码即 DanKS) |
| **Predictive–Optimization Gap** [arXiv 2610.29411](https://arxiv.org/abs/2610.29411),UCSD + 上海茶白月 | 2026-10 | 诊断:用冻结的「整场胜率预测器」做塑形奖励改 DMC 目标;先人类数据监督再自对弈的 5M 参数网络(MLP + GRU 历史) | 5 万场 | **负结果**:第一批 5 个种子看着涨,预注册复现 5 个种子 0 个为正,合计 −0.03 —— 小样本早下结论的典型 |
| LLM4CardGame [arXiv 2509.01328](https://arxiv.org/abs/2509.01328),清华 / 智谱 | NeurIPS 2025 | DanZero 自对弈 6k 局、100 万样本 LoRA 微调 7~9B | 8 卡约 1 天 | 微调后 0.63~0.70(对规则 AI,只 20 局);GPT-4o / DeepSeek 直接打约 0 |
| ToM 大模型 [arXiv 2408.02559](https://arxiv.org/abs/2408.02559),港科大 | 2024-08 | DanZero 给前 5 候选,GPT-4 用二阶心智理论挑 | — | 对 DanZero+ 仍 −0.88 分/局 |

## 四、训练方法上可以直接拿来的东西

- **基线做法:** DMC(Q(s,a),动作当输入,蒙特卡洛回报)是所有强模型的起点;状态 = 自己手牌 + 未见牌 + 三家余张 + 出牌历史(LSTM / GRU) + 双方级数 + 逢人配数。
- **动作空间:** 统一做法是先剪到前 k 个候选(DMC 打分 / 结构检索),再用 PPO 或搜索挑。k 不用大(DanZero+ k=2 最好、DanKS 用 10)。
- **评测:** 复式发牌(同一副牌两队换座各打一次)+ 配对差值;对多个外部对手(首届比赛规则 AI 套件、DanZero、DanLM);和我们 `ai-h2h` + `ai-pool` 两把尺子一个思路。
- **没人做好的:** 进贡 / 还贡学习、显式读牌(信念网络)、整场(多副牌、级数与过 A)层面的策略、像不像人。
- **人类数据:** 金山 KSCB(1305 场 / 122 万决策点)是目前唯一提到的公开人类牌谱集,出处在 CardKS 仓库,尚未核实下载条件。

## 五、建议的下一步(待产品方定)

1. ~~先把 guandan-rl 和 DanKS-Train 的权重拉下来互打~~ **12-20 做完,见 [`arena.md`](arena.md):** guandan-rl 只用网络对 DanKS-Train 小局 68.8%、整局 43/48;DanKS-Train 对 DanZero 小局 52%(≈ DanZero 水平)。起点选 guandan-rl。
2. 规则以本目录 `rules-2022-competition.md`(国家竞技规则)为准,先列出各仓库规则和它的差异(打 A 三次退回、抗贡条件等)。
3. 决定路线:**直接在 guandan-rl(MIT)上续训 / 改**,还是照 80fen 的 nn-rl 管线自建(JS 浏览器推理 + PPO)。前者起点高,后者和现有产品界面、浏览器部署一致。

## 来源

- 规则:[竞技掼蛋竞赛规则(冠军之路转载)](https://www.guanjunzhilu.com/index.php/2024/07/25/guandanbisaiguize/)、[体育总局 2017 淮安掼蛋规则发布](https://www.sport.gov.cn/n20001280/n20745751/n20767274/c22011669/content.html)、[新浪体育:四套掼蛋规则](https://sports.sina.cn/others/qipai/2025-06-27/detail-infcnmtn6279426.d.html?vt=4)
- SDMC:[《计算机研究与发展》DOI 10.7544/issn1000-1239.202220697](https://crad.ict.ac.cn/cn/article/pdf/preview/10.7544/issn1000-1239.202220697.pdf)
- 其余见上表链接。
