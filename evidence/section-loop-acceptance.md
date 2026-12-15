# 小节循环试听与练习范围验收记录

日期：2026-12-15（UTC；烟测复测完成于约 05:57）
范围：当前仓库 `选择乐曲段落循环试听并保存练习范围` 功能的本地验收。

> 记录边界：仓库中未发现 P0、WorkBuddy 两单的外部工单编号或原始验收清单，GitHub CLI 也未登录。以下按两类本地验收记录功能证据，不代表外部工单已关闭或 GitHub Actions 已通过。

## P0：循环播放核心路径

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 以 1 为起始编号、包含首尾小节选择练习范围 | 通过 | 本轮 Chromium 工作站烟测设置第 2–3 小节；`scripts/smoke_section_loop.py` |
| Web Audio 实际播放并至少两次回到循环起点 | 通过 | 本轮 `wraps=2`、`scheduled_audio_sources=180`；详见 `evidence/section-loop-smoke-summary.json` |
| 暂停后循环计数不再推进，恢复整曲播放关闭循环 | 通过 | 本轮真实工作站烟测通过暂停稳定性和退出循环检查 |
| 起止范围无效时显示中文提示 | 通过 | 本轮真实工作站烟测覆盖起点越界、结束小节小于 1 |
| 浏览器无 console/page 异常或 HTTP 5xx | 通过 | 本轮烟测三类错误列表均为空；详见 `evidence/section-loop-smoke-summary.json` |

## WorkBuddy：工作站保存与恢复

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 工作站通过 MIDI 导入进入可编辑作品 | 通过 | 本轮 Chromium 工作站烟测导入 `short-melody.mid` 并选择旋律轨；`scripts/smoke_section_loop.py` |
| 保存作品写入第 2–3 小节和循环启用状态 | 通过 | 本轮从本地作品存储读取到 `{start_bar: 2, end_bar: 3, enabled: true}` |
| 刷新并重新打开后恢复范围和启用状态 | 通过 | 本轮记录恢复范围 `[2, 3]` 且 `enabled=true` |
| Python、Java、前端 CI 工作流命令本地通过 | 通过 | 本轮按工作流原命令复跑：Python `287 passed`、Ruff 全绿；Maven `2` 项通过（30 秒）；前端 `npm ci` 成功（53 秒）、`npm test` 为 `207 passed`（33 个测试文件，100.64 秒）、普通和工作站配置两次 `npm run build` 均成功 |

## CI 门禁核验

`.github/workflows/ci.yml` 对 `main` 与 `ai/**` 分支推送触发，也对目标为 `main` 的 PR 触发；PR 时 Python、Java、前端作业照常执行，Pages 部署作业跳过。四个 job 均设 `timeout-minutes: 6`。本轮逐项执行工作流列出的命令并通过；前端三组命令累计约 159 秒，低于 6 分钟。`npm ci` 成功，但 npm 审计提示 20 项依赖风险（4 moderate、16 high），构建也提示 bundle chunk 较大；均为非失败告警，未在本轮改动依赖。

GitHub CLI 当前未认证，因此无法核实对应远端 Actions run 是否完成、是否全绿及其云端用时；本地通过不能替代远端 CI 绿灯确认。

## 本轮真实工作站烟测

2026-12-15 复跑 `TMPDIR=/tmp python scripts/smoke_section_loop.py` 成功。脱敏结果见 `evidence/section-loop-smoke-summary.json`：真实 Chromium 工作站 MIDI 导入后选择并启用第 2–3 小节，实际 Web Audio 调度 180 个音源、两次回到循环起点；保存后刷新并重新打开作品，恢复第 2–3 小节及启用状态。暂停、退出循环、无效范围提示均通过；console、page 与 HTTP 5xx 错误均为空。未纳入仓库的原始截图、trace、日志包含运行环境路径，已仅提交脱敏摘要。

本记录仅用于本地功能验收，不代表外部工单关闭。若需要关闭外部 P0 / WorkBuddy 工单，请将本记录关联到对应工单并由其验收方确认。
