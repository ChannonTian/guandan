# 给 Claude 的工作约定

- **接手先读 [`docs/progress.md`](docs/progress.md)**(现在在哪、产品方定下的原则、下一步)。每完成一个阶段、每次停下来之前更新它,和代码一起提交推送 —— 会话会被压缩上下文,没写进文档的都会丢。
- 回复产品方用中文。
- **规则以国家《竞技掼蛋竞赛规则(试行)》为准**([`docs/rules-2022-competition.md`](docs/rules-2022-competition.md))。和 guandan-rl 原版不同的地方只能通过 `rules` 开关实现,开关默认按国家规则;原版行为要能用开关复现(对账用)。
- **对账是硬门槛:** 改 `src/` 后跑 `node test/check-ref.js`(默认参考数据);改规则 / 特征 / 网络后用 `tools/ref/gen_ref.py` 生成更多整场再对(见 progress.md 的命令)。不过就不提交。
- 结论和数字写进 `docs/progress.md`;否掉的做法也写进去,写明为什么。
- 不要把产品方的个人信息写进代码、提交或对外请求。
