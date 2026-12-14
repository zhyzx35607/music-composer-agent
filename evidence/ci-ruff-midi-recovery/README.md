# CI、Ruff 与整曲 MIDI 核验证据（第 3 轮）

## 结论与未完成项

- 2026-12-14，在修复提交 `17db80445094129f5db660a7ad5a350837e85c74` 的源码上，逐条执行 `.github/workflows/ci.yml` 的全部 8 条 `run` 命令，退出码全部为 0。Python 287 项、Java 2 项、前端 163 项测试通过，两种环境下的前端构建通过。
- 正式 CLI 读取仓库内的完整本地作品《雨后小径》，实际生成并回读标准 MIDI；文件、脱敏输入、逐事件报告、完整冒烟日志及再次回读脚本均在 `midi/`。不是分轨导出，也没有重新开发分轨功能。
- **原失败云端运行的完整日志仍未取得。** 已知运行、SHA、失败步骤及公开注释，但下载 API 三次均返回 HTTP 403（未认证请求限流），公开页面要求登录查看日志。`remote/` 保存真实下载失败记录及公开页面摘录；本地日志不能代替原云端日志。本证据包不宣称这一项已补齐，也不宣称云端 Pages 部署通过。
- 本轮只补充可审计证据、回读校验脚本和 README 入口；业务代码、既有测试、超时、断言、依赖声明及工作流均未再修改。修复提交本身和继承基线的差异必须分别审查，见下一节。

## 提交与完整差异的边界

| 对象 | 完整 SHA / 说明 |
| --- | --- |
| 原失败运行 #112 | `e8a7802f950c19ec258a8ebe38402143ccb10db7` |
| 原失败运行与当前基线的共同祖先 | `f0d5f10c4ec47588b3aeca7f8de92d074f87c0c3` |
| 开始修复时继承的基线 | `085caca9e6bef9389ee18d2b0ffba05f923ee0b9` |
| 已有修复提交 / 本次完整 CI 的源码 | `17db80445094129f5db660a7ad5a350837e85c74` |

原失败 SHA **不是**修复提交的直接父提交，而是与继承基线分叉。不能把不同基线之间的全部差异都称作“两行 Ruff 修复”。

- `diffs/fix.patch`：`085caca..17db804` 的完整差异，6 个文件、207 行新增、8 行删除。包含两处 `isinstance(value, (int, float))` 改为 `isinstance(value, int | float)`、新增非法数值回归测试、CLI 中文成功提示、144 行冒烟脚本及中文安装/打开/导出说明。没有删减既有测试断言。
- `diffs/inherited-baseline.patch`：`e8a7802..085caca` 的完整差异，18 个文件、1138 行新增、450 行删除。这部分**已存在于继承基线**，包括删除 `music_composer_agent/stem_export/tests/test_midi_export.py`（81 行）、`scripts/smoke_midi_track_export.py`（235 行）及部分分轨源码，并修改其他测试。不能声称“相对原失败 SHA 没有删除测试”；本轮不恢复或重写该分支的分轨功能，也不以新冒烟替代被删测试。
- `diffs/chinese-steps.patch`：从继承基线到本证据提交的 README 完整差异，包含实际中文安装、打开作品、整曲导出步骤及证据入口。
- `diffs/round3-review-materials.patch`：本轮新增的回读脚本、证据说明及 README 入口的完整相关差异。日志和 MIDI 原文件另行直接提交，没有截断成摘要。
- `diffs/workflow-and-policy.diff`：原失败 SHA 到当前的工作流、Ruff 配置、依赖声明和 `pyproject.toml` 差异，**空文件即没有差异**；`workflow-identity.log` 记录三个提交的文件哈希及比对退出码，`ci.yml` 是未修改的工作流快照。

提交后也可直接用 Git 检查本轮全部新增文件（含日志与二进制）：

```sh
git show --stat HEAD
git show --format=fuller --binary HEAD
git diff --full-index --binary e8a7802f950c19ec258a8ebe38402143ccb10db7 HEAD -- \
  agent music_composer_agent scripts .github/workflows README.md
```

## 原失败运行与 Ruff 的分版本复现

原运行：`https://github.com/zhyzx35607/music-composer-agent/actions/runs/49213604141`，Python job `151398790237`。公开页面记录第 6 步 `ruff check agent music_composer_agent` 失败，2026-12-14 04:37:59 UTC，注释为 `Process completed with exit code 1.`。`remote/public-job-excerpt.json` 是结构化摘录，**不是完整日志**。

`remote/download-attempts.log` 保留实际命令、UTC、HTTP 状态和全部响应体；响应中的出口 IP 已替换成 `<REDACTED_IP>`，没有提交页面中的 nonce、会话字段或认证信息。`curl` 的退出码 0 仅表示收到了 HTTP 响应，**不表示下载成功**。三项 HTTP 403 均不可当作日志归档。

本地复现先用 `git archive <SHA>` 提取真实历史源码，不使用手写近似代码。各次执行的命令均为：

```sh
ruff check agent music_composer_agent
```

| 源码 | Ruff | 实际结果 | 完整日志 |
| --- | --- | --- | --- |
| 原失败 `e8a7802` | 0.12.11 | 退出 1；两个 UP038 | `ruff/ruff-before.log` |
| 继承基线 `085caca` | 0.12.11 | 退出 1；相同两个 UP038 | `ruff/baseline-ruff-012.log` |
| 修复 `17db804` | 0.12.11 | 退出 0 | `ruff/ruff-after.log` |
| 原失败 `e8a7802` | 本次声明依赖安装所得 0.17.7 | 退出 1；分轨源码/测试的两个 I001 和一个 TRY004 | `ruff/original-sha-ruff-017.log` |
| 继承基线 `085caca` | 0.17.7 | 退出 0 | `ruff/baseline-ruff-017.log` |
| 修复 `17db804` | 0.17.7 | 退出 0 | `ci/ruff.log` |

0.12.11 在既有 `ruff>=0.12,<1` 声明范围内。两处 UP038 是可重复的旧版本兼容问题；当前版本在原 SHA 报出的分轨问题则与继承基线差异有关。**由于原云端完整日志缺失，不能确认原运行的 Ruff 版本，也不能把任一版本的本地诊断冒称原云端的确切错误列表或唯一根因。** 没有为此降级 CI、放宽规则或增加 `noqa`。

拥有相应 Actions 读取权限的维护者仍需正常登录后补交原日志，例如：

```sh
gh run view 49213604141 --repo zhyzx35607/music-composer-agent --log > original-run-112.log
```

不要把访问令牌放进仓库或日志；下载后先脱敏，再连同来源和 SHA 补入证据包。

## 工作流原命令与本地结果

环境和执行起点见 `ci/environment.log`（Python 3.12.3、Ruff 0.17.7、Java 17.0.21.1、Maven 3.8.7、Node 22.23.1、npm 10.9.8）。`ci/status.tsv` 给出全部实际退出码；`ci/summary.txt` 记录全部完成后的总结果。命令前缀 `$`、完整标准输出/错误和 `EXIT_CODE` 都保留在对应日志中。

| 工作目录 | 原命令 / 工作流环境 | 退出码 | 日志 |
| --- | --- | --- | --- |
| 仓库根目录 | `python -m pip install -r agent/requirements-dev.txt` | 0 | `ci/pip-install.log` |
| 仓库根目录 | `python -m pytest agent music_composer_agent` | 0，287 passed | `ci/python-tests.log` |
| 仓库根目录 | `ruff check agent music_composer_agent` | 0 | `ci/ruff.log` |
| `backend/` | `mvn test` | 0，2 tests，0 failures/errors/skipped | `ci/maven-test.log` |
| `frontend/` | `npm ci` | 0 | `ci/npm-ci.log` |
| `frontend/` | `npm test` | 0，29 files / 163 tests passed | `ci/npm-test.log` |
| `frontend/` | `npm run build` | 0 | `ci/npm-build-default.log` |
| `frontend/` | `npm run build`，环境 `VITE_DEFAULT_WORKSTATION=true` | 0 | `ci/npm-build-workstation.log`、`ci/npm-build-workstation-env.log` |

这是按工作流原样执行全部 shell 步骤的**本地**结果，不是 GitHub 托管 runner 或 Pages action 的执行记录。上传 artifact、部署 Pages 的 GitHub action 无法在本地等同运行，本轮不声称验证了它们。

为保留重试事实：较早一次同一源码的本地前端执行有 1 项既有测试超时（10000ms，`BackingTrackPage.test.tsx:41`），完整日志保留为 `ci/earlier-frontend-timeout.log`。未调整测试、超时、工作流、断言或添加跳过，之后串行重跑全部原命令得到上表结果；不宣称已经根治该偶发超时。

非阻断告警仍如实保留：`npm ci` 报 12 项依赖漏洞（3 moderate、9 high）；构建报告大于 500 kB 的 chunk。这些命令退出 0，不等于依赖不存在安全问题；本轮未无关升级依赖或隐藏告警。

## 冒烟实际执行与可打开的整曲 MIDI

实际执行命令（原始绝对临时路径只作脱敏替换）：

```sh
set -o pipefail
bash scripts/smoke_ruff_midi_recovery.sh 2>&1 | tee <EVIDENCE_TMP>/midi-smoke-round3.log
```

脚本退出 0，流水线退出 0；`midi/smoke.log` 保留完整输出及 `exit_code=0`、`SCRIPT_EXIT_CODE=0`。实际写文件的**正式 CLI** 是：

```sh
<SMOKE_DIR>/venv/bin/python -m agent.gpt_music_pipeline.music_json_to_midi \
  <SMOKE_DIR>/after-rain.sanitized.music.json <SMOKE_DIR>/after-rain.mid
```

CLI 直接读入本地 JSON 并校验，用项目原有标准 MIDI 写出器实际写入磁盘；回读使用独立的 `mido.MidiFile`，没有调用该写出器的内部辅助函数。

- 产物：`midi/after-rain.mid`（411 字节，标准 MIDI Format 1）；可直接在 DAW 打开，或在应用工作站点击“导入 MIDI”选择此文件。本轮证据证明的是正式 CLI 路径，没有冒称操作过浏览器 UI。
- 输入：仓库 `examples/track_mix/after-rain.music.json` 的完整四小节、三乐器轨作品，仅将标题、说明、风格、情绪和轨道名称替换为通用文本。音符、速度、拍号、通道、音色和长度未改；提交的 `midi/after-rain.sanitized.music.json` 可直接阅读。
- 逐事件原始回读：`midi/verification.json`，10 项检查全部为 true，含全部 56 个音符事件的轨号、绝对 tick、类型、通道、音高和力度，以及 tempo / 拍号 / program 事件。
- 复制进仓库后再次独立回读：`midi/reread_midi.py` 从原作品重新构造期望事件，同时核对脱敏只改元数据、文件 SHA-256 和原冒烟报告。执行命令、实际退出码和结果见 `midi/reread.log`。

| 回读项 | 实际结果 |
| --- | --- |
| 格式 / 轨数 | Format 1，4 轨（1 元信息轨 + 3 乐器轨），PPQN 480 |
| 音符事件 | 28 个 note_on、28 个 note_off；逐个与原作品的 pitch / channel / velocity / tick 一致 |
| 速度 | 92 BPM 对应四舍五入后的 652174 微秒/四分音符，位于第 0 轨 tick 0 |
| 拍号 | 4/4，位于第 0 轨 tick 0；clocks_per_click=24，notated_32nd_notes_per_beat=8 |
| 全曲长度 | 16 拍 = 4 小节 = 7680 tick；各轨结束 tick 为 `[0, 7680, 7680, 7680]` |
| 时长 | 10.434784 秒（与 JSON 声明的 10.4348 秒仅有显示精度差异） |
| MIDI SHA-256 | `12ad28207ef6d8963c5222ef10915231b3ba30981c2ce0a105288feab63a8079` |

冒烟和再次回读均没有使用付费模型、模型 API、模拟网络返回或 mock 导出来替代真实写文件。联网仅用于依赖安装；CLI 模块只读取本地作品并写 MIDI。再次回读的可复查命令（先按 README 安装依赖并激活虚拟环境）：

```sh
python evidence/ci-ruff-midi-recovery/midi/reread_midi.py
```

## 中文步骤与脱敏检查

`diffs/chinese-steps.patch` 展示了实际增加/修改的中文步骤，不只是声称已有文档：

1. 在仓库根目录创建隔离虚拟环境并按 `agent/requirements-dev.txt` 安装声明依赖。
2. 在工作站点击“打开作品”选择本地 `.music.json`，或把已有作品路径直接交给正式 CLI。
3. 执行 `python -m agent.gpt_music_pipeline.music_json_to_midi 输入.json 输出.mid` 导出全曲，并在 DAW / 工作站导入真实文件。
4. 用 `bash scripts/smoke_ruff_midi_recovery.sh` 一键安装、导出、回读，保留产物；说明已有作品导出不需要 API 密钥、模型、后端或 SoundFont。

归档日志只删除 ANSI 控制码、将机器绝对路径替换为 `<REPO>` / `<CI_VENV>` / `<SMOKE_DIR>` / `<EVIDENCE_TMP>`，并脱敏响应中的出口 IP。没有删除失败诊断、测试断言、依赖告警、版本、SHA、命令或退出码。软件源为日志原有公开源，不包含认证参数。

`checks/` 保存最终 `git diff --check`、Gitleaks 默认规则扫描（未添加忽略）、敏感路径/IP/密钥形态检查的命令与结果；扫描对象是全部暂存跟踪文件的导出副本，包含本轮证据而不包含虚拟环境、构建目录或个人环境。`SHA256SUMS` 覆盖证据文件（不含其自身），可在本目录运行 `sha256sum -c SHA256SUMS` 校验。
