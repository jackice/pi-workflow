# H7 v3.1.2 真实模型授权与用量记录

- 候选提交：`3ec084bdf05b962caf60b63bcdf1b555fee1ac08`
- Bundle SHA-256：`a9ed8f216edfaab94441bff732464f5e5138a78180951e9adad1979a222b1a06`
- 授权模型：`opencode-go/deepseek-v4.1-flash`
- 授权依据：用户已确认 v3.1.1 阶段累计 239 次 assistant messages，并批准后续最多 300 次（累计上限 539 次）；本轮按用户要求重建 3.1.2 候选与发布证据，使用同一授权模型和剩余预算。
- 本轮 T19 运行：`probes/t19-real-model.json`，`allPassed=true`，9/9 场景通过，观察 179 个 assistant messages。
- 累计用量：239 + 179 = **418**（上限 539，剩余 121）。
- 隔离边界：仅使用隔离临时 agentDir/项目/session；未修改生产 agentDir、未发布、未切换生产。
- 请求约束：`--max-requests 300`，硬上限强制；实际观察 179。
