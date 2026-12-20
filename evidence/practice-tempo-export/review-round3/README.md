# 第三轮审查：完整差异、检查保留与源文件保护

审查日期：2026-12-20。本轮不改导出核心、正式入口、工作流或依赖；代码修改仅恢复发现缺失的回归检查并补充源文件防覆盖测试。

## 一、任务基线与两次提交的完整差异正文

任务基线为 `a32d1a5e68683906264035db890d3b34f9a360a8`，不是旧报告中的 `d638ce9`。

| 对象 | 完整提交号 | 相对任务基线的完整差异正文 | 行数 / 字节数 |
| --- | --- | --- | --- |
| 第一次提交 | `07bf47a589e545e4662e34a2a2d242db7f8cb795` | [baseline-to-07bf47a.patch](baseline-to-07bf47a.patch) | 1345 / 57611 |
| 第二次提交 | `ceb2d6675db16e395561bc794bee521709d8cb00` | [baseline-to-ceb2d66.patch](baseline-to-ceb2d66.patch) | 1358 / 58514 |

这两份文件是未经截断、没有路径过滤的 Git diff 正文，不是文件清单、摘要或仅第二次提交的增量。第一份涉及 12 个文件、775 行增加 / 228 行删除；第二份涉及 13 个文件、776 行增加 / 229 行删除。

完整范围包含以下全部改动，第二份额外包含最后一项：

- `.github/workflows/ci.yml`
- `README.md`
- `evidence/practice-tempo-export/implementation-changes.md`
- `frontend/e2e/practice-tempo-export.spec.mjs`
- `frontend/src/daw/Workstation.tsx`
- `music_composer_agent/cli.py`
- `music_composer_agent/midi_export/cli.py`
- `music_composer_agent/midi_export/core.py`
- `music_composer_agent/midi_export/tests/test_cli.py`
- `music_composer_agent/midi_export/tests/test_midi_export.py`
- `scripts/smoke_midi_practice_tempo.py`
- `scripts/smoke_practice_tempo_export.py`
- `scripts/smoke_section_loop_playback.py`（仅第二份）

生成命令如下；本轮已用 `cmp` 将文件与命令输出逐字节复核：

```bash
base=a32d1a5e68683906264035db890d3b34f9a360a8
git diff --binary --full-index --no-ext-diff --no-color "$base" 07bf47a589e545e4662e34a2a2d242db7f8cb795 > baseline-to-07bf47a.patch
git diff --binary --full-index --no-ext-diff --no-color "$base" ceb2d6675db16e395561bc794bee521709d8cb00 > baseline-to-ceb2d66.patch
```

补充正文：

- [07bf47a-to-ceb2d66.patch](07bf47a-to-ceb2d66.patch)：两次历史提交之间的完整增量，13 行 / 903 字节；仅调整浏览器 profile 临时目录，不改断言。
- [round3-regression-restoration.patch](round3-regression-restoration.patch)：本轮相对第二次提交的两个测试文件完整修改，377 行 / 14652 字节；不混入两份历史差异。

SHA-256 完整性校验值：

```text
cc40388cafde95578eb282fba5bc791bacdd3fd122ad864a02f297845eb39f90  baseline-to-07bf47a.patch
e853c666d5aaf02c5a615f8fa61a3641a4df04e3a929ccd9ac728d71aac33280  baseline-to-ceb2d66.patch
1ac159c033eb5f808c38b62f65e6340b5c1570dfc870249384322a566f5b2e23  07bf47a-to-ceb2d66.patch
e55d1321fb3c3db13f70be0d3b1f38c4d2f135df7cab5302339da714c6794df8  round3-regression-restoration.patch
```

旧的 `evidence/practice-tempo-export/implementation-changes.md` 比较的是 `d638ce9..0e2f5de`，不构成本轮两次提交的完整审查证据；应以这里的明确基线和原始 diff 为准。

## 二、既有检查是否被删除或弱化

**历史提交曾弱化冒烟覆盖，不能声称从未弱化。** 第一次提交以一个多轨 SMF 场景替换了原有的三个 JSON 场景；第二次提交没有恢复。单测保留不等于端到端冒烟覆盖完整。本轮按实际发现恢复原检查，而非无依据重写生产代码。

### 工作流及前端检查

- Python 冒烟入口由 `smoke_practice_tempo_export.py` 改为 `smoke_midi_practice_tempo.py`；后者直接导入并调用前者的 `main`，未跳过执行。
- 前端 E2E 命令保留 `song-section-markers.spec.mjs`，增加 `practice-tempo-export.spec.mjs`；没有删掉旧 spec。
- 其余工作流 `run` 命令及 job 超时未删除或放宽。本轮不修改工作流、脚本超时或断言来规避失败。
- 既有练习速度 E2E 断言未删除；历史 diff 仅调整 import 并新增“导入 JSON / 重新打开本地作品后清除旧 MIDI 面板”的两个案例。
- 第二次提交仅将浏览器 profile 从固定 `/tmp` 下的长前缀，改到 `temporary.parent` 下的 `slp-` 短前缀；没有改变测试预期。本地继承长 `TMPDIR` 时仍可能触发 socket 路径上限，补跑说明见验证记录。

### Python 既有测试及断言

明细见 [assertion-audit.txt](assertion-audit.txt)。以下计数为静态测试函数 / `assert` 数，不等于参数化后实际测试案例数：

| 文件 | 任务基线 | 两次历史提交各自 | 本轮最终状态 |
| --- | --- | --- | --- |
| `midi_export/tests/test_cli.py` | 7 / 14 | 9 / 32 | 10 / 36 |
| `midi_export/tests/test_midi_export.py` | 10 / 17 | 15 / 31 | 15 / 31 |

- 基线已有测试函数、断言谓词、`pytest.raises` 的类型与错误预期、参数化装饰器均保留；审计不仅比较数量。
- 断言比较仅归一化 `capsys.readouterr().out` / `captured.out`、中文“输入作品 / 输入文件”和等义局部变量名；不把放宽异常或预期值视为保留。
- 本轮将 SMF 成功案例参数化为显式输出及默认 `practice-tempo.mid`，两者均检查源字节不变和导出结果。
- 本轮新增 SMF 同路径、硬链接、符号链接三个拒绝覆盖案例；均断言退出码 2、中文错误、源文件与链接读取到的字节保持原样。

### 冒烟检查恢复内容

- 恢复 `multi-tempo`、`single-tempo`、`no-tempo` 三种原 JSON 夹具；仍通过正式安装的 `music-composer midi-export` 执行。
- 保留原倍率 1、0.75、1.25；逐一核验格式 / division / 轨数、轨名、配对音符、全部事件签名与 tick、各段速度、乐器 program 和源 JSON 快照。
- 显式倍率 1 继续与默认导出逐字节相同；无速度夹具继续检查第一轨 tick 0 的默认 500000 MPQN。
- 恢复基线 `_note_signature` 的 1 个、`_verify_output` 的 6 个、`_verify_fixture` 的 5 个断言谓词；后两者现在分别命名为 `_verify_json_output`、`_verify_json_fixture`。
- `_event_signature`、`_score_note_signature`、`_tempo_events`、`_track_name` 与基线 AST 相同；两种 `score_fixture` 返回值相同，不声称其整个 AST 相同。
- JSON 和 SMF 的非法倍率均验证失败、没有输出文件、源字节等于快照；原三个谓词未削减。
- 保留此前新增的多轨 SMF、独立 `mido` 回读、非速度事件与绝对 tick 不变、时长反比缩放、拍号 / program 检查和正式 CLI 命令结果记录。

## 三、源文件保护与导出核心的边界

正式入口为已安装的 `music-composer midi-export`，由 `music_composer_agent/cli.py` 分发到 `music_composer_agent/midi_export/cli.py`；本轮冒烟实际执行该安装入口，而非仅直接调用内部函数。

- 入口读取输入字节后，用 `MThd` 文件头识别 SMF；其默认输出为输入同目录下的 `<stem>-tempo.mid`，不是输入文件本身。JSON 继续按作品标题命名。
- 在调用任何写入函数前，入口同时比较 `Path.resolve()` 与 `Path.samefile()`，拒绝同路径、符号链接以及硬链接指向源文件的目标；错误由参数解析器报告，退出码为 2。
- 对正常输出、默认输出及上述三种冲突路径的回归，均检查源文件字节不变。冒烟中 JSON / SMF 原文件也与各自快照比较。
- `core.py` 中 SMF 导出缩放 `set_tempo` 的 MPQN，保留其余事件与 tick；没有 tick-0 速度时插入按倍率缩放的默认 500000 MPQN。音符音高、力度、通道和起止 tick 不靠改变音符来实现变速。
- 倍率必须为正有限数；缩放后的 MPQN 还受 MIDI 三字节字段范围检查。独立回读核验的是 MIDI 事件语义及实际时长，不宣称任意 SMF 重编码后都逐字节相同。

**保护范围说明：** 防覆盖逻辑位于正式 CLI。低层 `write_midi_from_smf(data, output_path, ...)` 只接收输入字节，不知道源路径，不能声称它独立保证源路径安全。本轮也未证明检查与写入之间的并发路径替换（TOCTOU）安全；这里的结论针对非并发路径替换下的同路径及链接保护，不是文件系统竞态证明，也不是“禁止覆盖任何已存在输出文件”的承诺。

## 四、工作流原命令与本地验证结果

以 `.github/workflows/ci.yml` 的全部 `run` 步骤为准，保留原命令、工作目录及第二次构建的环境变量。Python 使用 3.12.3；前端使用 Node 22。以下日志路径相对于本任务的仓库外临时证据目录，不将依赖安装日志、浏览器 profile 或构建产物提交进仓库。

### Python（仓库根目录）

```bash
python -m pip install -r agent/requirements-dev.txt
python -m pip install -e .
python -m pytest agent music_composer_agent
ruff check agent music_composer_agent
python scripts/smoke_score_transpose.py
python scripts/smoke_midi_transpose.py
python scripts/smoke_generated_midi_export.py
python scripts/smoke_midi_practice_tempo.py
python scripts/smoke_ci_ruff_recovery.py
```

九条命令全部成功：pytest **361 passed**，ruff 通过，五项冒烟全部通过；恢复的三个 JSON 场景及新增 SMF 检查均执行。`round3-review/python-workflow.log` 记录 `PYTHON_WORKFLOW_EXIT_CODE=0`。另外 MIDI 定向单测 **48 passed**，见 `round3-review/targeted-tests.log`。

### Java（`backend/`）

```bash
mvn test
```

沿用本任务已有成功记录 `verification/java.log`：**2 tests，0 failures，0 errors，0 skipped，BUILD SUCCESS，exit 0**。本轮没有 Java 改动，因此按审查要求不重复执行。该本地运行记录总耗时 6 分 29 秒，不据此声称已经验证托管 job 的 6 分钟超时限制。

### 前端（`frontend/`）

```bash
npm ci
npx playwright install --with-deps chromium
npm test
npm run build
```

第二次原命令仍为 `npm run build`，按工作流设置环境变量 `VITE_DEFAULT_WORKSTATION=true`，之后执行：

```bash
npm run build
npm run test:e2e -- e2e/song-section-markers.spec.mjs e2e/practice-tempo-export.spec.mjs
```

安装成功，单测 **43 files / 308 tests passed**，两次构建成功，原有与新增 E2E 合计 **6 passed**。见 `round3-review/frontend-workflow.log`。

### 浏览器冒烟（仓库根目录）

```bash
python scripts/smoke_song_section_markers.py
python scripts/smoke_section_loop_playback.py
python scripts/smoke_section_midi_export.py
python scripts/smoke_section_arrangement.py
python scripts/smoke_section_transpose.py
python scripts/smoke_rhythm_variants.py
python scripts/smoke_midi_export.py
python scripts/smoke_midi_section_export.py
python scripts/smoke_selected_track_accompaniment.py
```

九项最终全部成功，但**不是首次整条流水线即全绿**。第一项已成功；第二项首次因继承的长 `TMPDIR` 导致 Chromium 报 `Socket path too long`，尚未进入业务断言，后续命令因失败即停未执行。仅将环境中的 `TMPDIR` 改为 `/tmp` 下新建的短临时目录，原样补跑第二项至最后一项；未修改脚本、断言或超时。`round3-review/frontend-smoke-retry.log` 记录八条命令全部通过及 `FRONTEND_REMAINING_COMMANDS_EXIT_CODE=0`。没有重跑已成功的 Python、前端单测、构建或 E2E。

**验证范围：** 所有工作流 `run` 命令均有本地成功记录；不能等同于远端 GitHub Actions 状态。`checkout`、`setup-*`、Pages artifact 上传和部署等平台 Action 未伪称本地执行。

**保留的既有告警：** `npm ci` 报告 12 项依赖漏洞（3 moderate / 8 high / 1 critical），构建有 chunk 大小告警，定向 pytest 有 `pytest-asyncio` 配置弃用告警。本轮未通过改依赖、放宽配置或隐藏告警来宣称消除这些问题。

## 五、差异完整性、脱敏与秘密检查

- 两份基线差异、两次提交间增量及本轮测试补充差异，均与对应原始 `git diff --binary --full-index --no-ext-diff --no-color` 输出逐字节相同；四份文件均可由 `git apply --stat` 解析，SHA-256 见第一节。
- 两次历史提交各自相对任务基线的源码差异，以及本轮源码、测试和 Markdown 修改，通过 `git diff --check`；未添加忽略空白错误的仓库配置。原始 `.patch` 正文保留 Git 的空白上下文标记，不为消除证据文件自身的尾随空白提示而改写完整差异。
- `gitleaks detect --source . --log-opts="a32d1a5e68683906264035db890d3b34f9a360a8..ceb2d6675db16e395561bc794bee521709d8cb00" --redact --no-banner`：两次历史提交扫描结果为零泄露，日志 `round3-review/gitleaks-history.log`。
- 对基线后全部变更及新增的 **19 个候选文件**（包括本报告、断言审计和四份完整 patch）另作 `gitleaks detect --no-git` 检查，零泄露，报告 `round3-review/gitleaks-candidate-final.json` 为空数组。
- 同一批文件检查六类脱敏模式：私钥头、个人 home 路径、常用个人邮箱、中国手机号、Authorization 凭据、URL 内嵌用户名密码。结果 **19 files / 6 categories / 0 findings**，见 `round3-review/desensitization-final.log`。这属于限定模式检查，不声称穷尽一切敏感信息。
- 提交后再对 `任务基线..HEAD` 做历史秘密扫描；是否提交、推送成功及提交后扫描结果，以最终交付记录为准，不在尚未发生时预先声称完成。
