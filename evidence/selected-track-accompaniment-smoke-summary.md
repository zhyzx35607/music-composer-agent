# 所选 MIDI 轨道伴奏导出：复审证据

执行日期：2026-12-18。以下为本地真实执行记录，不代表 GitHub Actions 远端运行结果。

## 真实浏览器烟测

- 命令：`TMPDIR=/tmp TMP=/tmp TEMP=/tmp python scripts/smoke_selected_track_accompaniment.py`
- 退出码：`0`。真实 Playwright Chromium 在 `/#/workstation` 导入生成的四轨 MIDI，浏览器证据和独立标准库 MIDI 解析结果均为 `passed`。
- 空选择：清空后按钮为 disabled；空提示可见且精确为“尚未选择声部，请至少勾选一个音乐轨道后下载。”；对禁用按钮执行 DOM click，等待后确认没有下载事件。
- 取消旋律：浏览器先全选，再取消旋律与鼓，仅保留和弦铺底并实际下载。导出中不含旋律音符；独立“指挥轨”保留速度 500000 µs/四分音符、4/4（tick 0）和 750000 µs/四分音符、3/4（tick 960）。元事件位于指挥轨，不依赖已取消的旋律轨。
- 所选轨音符与 MIDI 通道事件：伴奏导出含 6 音符、通道 1、力度 76/78；17 个通道事件逐事件与源轨相同，包括 program change、音符开/关及 4 个 CC：tick 0 的 CC7=78、CC10=64，tick 720 的 CC64=127，tick 1440 的 CC64=0。伴奏＋鼓多选导出另含鼓轨 8 音符、通道 9、力度 70/94/100；所选轨全部通道事件逐事件比对相同。
- 源文件未覆盖：每次浏览器下载目的地均断言不同于输入 MIDI；导入前后 SHA-256 均为 `6c059ec127693c214b3b4dbc66022daf2b6c76714e90d4a527f3e2cdbd9374ef`。
- 移调回归：浏览器成功下载既有移调导出；独立解析确认旋律 +1 半音、伴奏与鼓 0 半音，音符音高、起止 tick、力度均符合预期。
- `console_errors`、`page_errors`、`server_errors` 均为空。运行生成 `summary.json`、`browser-evidence.json`、截图、下载 MIDI 和 Playwright trace；临时原始产物未纳入提交。

## CI 工作流命令

逐项执行 `.github/workflows/ci.yml` 中与 Python、Java、前端相关的原命令，全部退出码为 `0`：

| 工作流命令 | 结果 |
| --- | --- |
| `python -m pip install -r agent/requirements-dev.txt` | 通过 |
| `python -m pytest agent music_composer_agent` | 通过，287 passed（25.02 秒） |
| `ruff check agent music_composer_agent` | 通过，All checks passed |
| `mvn test`（`backend/`） | BUILD SUCCESS，2 tests，0 failures/errors/skips |
| `npm ci`（`frontend/`） | 通过 |
| `npx playwright install --with-deps chromium`（`frontend/`） | 通过 |
| `npm test`（`frontend/`） | 通过，42 files、289 tests passed（122.10 秒） |
| `npm run build`（`frontend/`） | 通过 |
| `VITE_DEFAULT_WORKSTATION=true npm run build`（`frontend/`） | 通过 |
| `npm run test:e2e -- e2e/song-section-markers.spec.mjs`（`frontend/`） | 通过，2 tests passed（35.4 秒） |

前端构建有既存的大 chunk 提示；`npm ci` 报告 12 项依赖审计告警（3 moderate、8 high、1 critical）。这些非失败告警未在本任务修改依赖。

## CI 中其余真实浏览器烟测

以下七条也是 `.github/workflows/ci.yml` 中原命令，均在仓库根目录实跑、退出码 `0`：

| 命令 | 实际通过结果 |
| --- | --- |
| `python scripts/smoke_song_section_markers.py` | 添加、重命名、保存、删除、重开恢复及小节/拍位导出 |
| `python scripts/smoke_section_loop_playback.py` | 循环试听、播放中修改范围、恢复整曲播放；乐谱不变 |
| `python scripts/smoke_section_midi_export.py` | 预览音频、MIDI 拍数/音符/边界/速度/拍号及导出前后作品一致 |
| `python scripts/smoke_section_arrangement.py` | 浏览器编曲烟测及独立 MIDI 校验 |
| `python scripts/smoke_section_transpose.py` | 移调试听、确认前后源作不变、另存重开及 MIDI 校验 |
| `python scripts/smoke_rhythm_variants.py` | 摇摆/简化试听应用、音高保留、撤销、草稿恢复及 MIDI 导出 |
| `python scripts/smoke_midi_export.py` | 工作流原命令执行成功，退出码 0 |

## 变更范围

本次仅修改 `scripts/smoke_selected_track_accompaniment.py` 与本证据记录；加强测试 fixture 和下载断言，不改产品功能。完整提交差异由本次提交记录给出，可用 `git show --format=fuller --binary HEAD` 查看。
