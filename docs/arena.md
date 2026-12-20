# 掼蛋开放权重互打(2026-12-20)

**问题:** 新项目从谁的肩膀上起步?把能下载的两份开放权重放进同一个裁判里互打。

## 结论

| 对局(前者 vs 后者) | 整局(2 打到过 A) | 小局胜率(95% 区间) | 每小局升级 |
|---|---|---|---|
| **guandan-rl v1.16.1 只用网络** vs **DanKS-Train v0.1.1** | **43 / 48 = 89.6%**(77.8–95.5%) | **68.8%**(64.5–72.8%),474 小局 | **+0.95 ± 0.10** |
| guandan-rl 网络 + 残局搜索 vs DanKS-Train | 22 / 24 = 91.7%(74.2–97.7%) | 69.7%(63.5–75.2%),234 小局 | +1.03 ± 0.14 |
| 校准:DanKS-Train vs DanZero(AAAI 2023 官方权重) | 14 / 24 = 58.3%(38.8–75.5%) | 52.1%(46.3–57.9%),284 小局 | +0.23 ± 0.14 |

- **guandan-rl 明显最强**:对 DanKS 约 9 局赢 8 局。残局搜索加不加差不多(+0.95 → +1.03,在误差内),和作者自己的结论一致:强在网络本身。
- **DanKS-Train 大约是 DanZero 的水平**(小局 52%,区间跨 50%)。guandan-rl 作者测的对 DanZero 是 69.8% 小局;这里对 DanKS 68.8%,两头对得上。
- 强弱顺序(连同作者在 Mac 上测的 DanLM):**guandan-rl > DanLM > DanZero V1T > DanKS-Train ≈ DanZero**。
- **建议起点:guandan-rl(MIT)。** 网络 2.5M 参数(medium,随包权重),只读自己手牌 + 公开信息;规则实现最全(逢人配、贡 / 还 / 抗贡、接风、过 A)。

## 方法

- **裁判:** 全国掼蛋 AI 算法大赛的官方离线裁判 `danserver`(Linux 版,来自 `submit-paper/Danzero_plus`)。一局从 2 打到一方过 A;发牌、进贡、还贡都由裁判决定。
- **对局框架:** 用 guandan-rl 自带的 `packaging/arena/arena.py`(每桌一个裁判进程,`portshim.so` 改端口,多桌并行;偶数桌 guandan-rl 坐 0/2 号位,奇数桌坐 1/3 号位)。我加了一个 DanKS 客户端,脚本在 [`tools/arena/`](../tools/arena/)。
- **DanKS 怎么接:** `DanKSPro.ProPolicy`(金山 `Calix-L/DanKS` 的 V3 推理代码)加载 DanKS-Train v0.1.1 权重,`enhanced=False`,就是纯 V3 网络在结构检索出的前 10 个候选里取 argmax,和它自己 `eval_vs_ckpt` 的出牌方式相同。输入只有自己手牌、裁判的合法动作列表、公开出牌历史和各家余张。
  - **牌型命名换算:** 裁判给顺子 / 同花顺 / 三连对 / 钢板标**最小**点数,DanKS 引擎标**最大**点数,客户端先换算(已用实际动作列表核对,如 `889910T` 裁判标 8)。
  - **C++ 加速核:** 编了 DanKS 的 native 核;回放 150 个决策,和纯 Python 路径**逐个相同**,每步 78 毫秒(纯 Python 152 毫秒)。
  - **内存:** DanKS 的分解缓存不设上限,一个客户端打几十小局能涨到 1 GB,8 桌时被系统杀掉过一个进程;改成每小局结束清缓存(纯记忆化缓存,不改结果),作废那次重跑。
  - **进贡 / 还贡:** DanKS 没有学过这两步。进贡用裁判给的第一张(裁判只给最大的牌);还贡用简单规则:非级牌、不拆对子、点数最小。guandan-rl 用自己的网络还贡 —— 对 DanKS 稍有不利,但还贡影响小,不改变结论。
- **对 guandan-rl 不利的:** 约 1.2% 的决策(201 / 16209)它想出的牌裁判不允许(裁判规则有小差异,如 A2345 当大顺子),只能改出裁判允许的牌里评分最高的。出错 0、对不上牌局 0。DanKS 出错 0。
- **机器:** 本会话云容器,4 核、16 GB、无 GPU;6 桌并行,三组共约 1.8 小时。

## 复现

```bash
# guandan-rl 环境(Rust + Python):pip install . websocket-client ws4py numpy
# DanKS 环境(另一个 venv,两个仓库都叫 guandan 包会冲突):
pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
pip install -e DanKS -e DanKS/versions/v3 -e DanKS/versions/v3pro websocket-client && danks-build-native
curl -L -o weights/danks_v011.pt https://github.com/Lloomverse/DanKS-Train/releases/download/v0.1.1/top10_selector_v3_online.pt
# 裁判与 DanZero 见 guandan-rl docs/ARENA.md「复现」;然后
arena/run_all.sh
```

路径写死在 `/home/user/gd`(guandan-rl、DanKS、ext、weights、results 都在下面),换机器要改 `run_arena.py` / `run_all.sh` 顶部。

## 没测的

- DanKS `enhanced=True`(资产保护 + 等价出牌规则)和它的残局搜索:残局搜索要的专家权重没公开。
- DanLM:只有 macOS ARM 的编译文件,Linux 跑不了(guandan-rl 作者在 Mac 上测过:guandan-rl 对 DanLM 小局 63.5%、整局 103/120)。
- 样本:整局数 24~48,整局胜率区间宽;小局数 234~474,结论只靠小局也成立。
