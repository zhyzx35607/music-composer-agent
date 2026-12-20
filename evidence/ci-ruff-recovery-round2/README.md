# CI Ruff 修复与乐曲生成回放证据

记录日期：2026-12-20（UTC）。本文件只记录本地可复现的提交差异和命令结果；GitHub Actions 云端原始日志不可由本地回放替代。

## 两个提交的实际差异

基线为 `9b0da31`，本轮两个提交为 `c28633821b8640c94912ed3b399ebe3751d7abbe` 和 `ea9f8f8058598adbbbbc11ae1653326629aac859`。

### `c286338` 相对 `9b0da31`

- `.github/workflows/ci.yml` 在 Python job 的既有 `ruff check agent music_composer_agent` 和 `smoke_generated_midi_export.py` 后新增 `python scripts/smoke_ci_ruff_recovery.py`；没有改变 Ruff 检查命令、目标目录或其他 job 的检查范围。
- `pyproject.toml` 只在既有 `[tool.pytest.ini_options]` 下增加 `addopts = ["--import-mode=importlib"]`，用于避免 `agent` 与 `music_composer_agent` 下同名测试模块的导入冲突；未添加 Ruff 配置、忽略项或排除目录。
- 新增 `scripts/smoke_ci_ruff_recovery.py`，通过正式离线生成器创建乐谱、生成 MIDI 和乐理 JSON，读取并核对生成结果，再调用正式 `music_composer_agent midi-export` 入口，回读并比较轨道、音符、速度、拍号、通道和音色。
- `README.md` 仅补充了上述入口和烟测的使用说明。

### `ea9f8f8` 相对 `c286338`

- `scripts/smoke_ci_ruff_recovery.py` 把生成产物的非空检查、JSON 读取和生成 MIDI 校验提前到正式导出前；导出后仍保留非空检查、MIDI 全量校验和生成/导出音符数量相等断言，没有删除或放宽断言。
- 既有 `scripts/smoke_section_export.py` 只把 Chromium 的 `TMPDIR`、`TMP`、`TEMP` 隔离到 `/tmp/mc-chrome-*` 临时目录，避免浏览器运行时文件污染烟测工作目录。浏览器驱动、下载文件名、空段落不下载、试听启动、MIDI 裁切/速度/拍号/所有轨道音符、无错误响应和导出前后作品不变等既有断言均保留。
- `README.md` 增补了本地生成、读取、导出和 Ruff 复现记录；`evidence/ci-ruff-recovery-round2/four-files.patch` 保存了上一提交四文件的完整补丁。
- 这两个提交之间 `.github/workflows/ci.yml` 和 `pyproject.toml` 均无变化；也没有改变 `agent/.ruff.toml`。

三处重点文件的实际改动（省略无关上下文）如下：

```diff
diff --git a/pyproject.toml b/pyproject.toml
@@
 [tool.pytest.ini_options]
 pythonpath = ["music_backend/midi_timeline"]
+addopts = ["--import-mode=importlib"]

diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
@@
       - run: python -m pytest agent music_composer_agent
       - run: ruff check agent music_composer_agent
       - run: python scripts/smoke_generated_midi_export.py
+      - run: python scripts/smoke_ci_ruff_recovery.py

diff --git a/scripts/smoke_section_export.py b/scripts/smoke_section_export.py
@@
-    browser_environment = {**environment, "TMPDIR": str(temporary.parent),
-                           "TMP": str(temporary.parent), "TEMP": str(temporary.parent)}
+    with tempfile.TemporaryDirectory(prefix="mc-chrome-", dir="/tmp") as chromium_runtime:
+        browser_environment = {**environment, "TMPDIR": chromium_runtime,
+                               "TMP": chromium_runtime, "TEMP": chromium_runtime}
```

`smoke_section_export.py` 的修改只改变 Chromium 运行时临时目录的隔离方式；其 `BROWSER_DRIVER` 和 `verify_midi` 断言没有改动。没有删除 `console_errors`、`page_errors`、HTTP 5xx、下载文件名、空段落不下载、试听音频启动、裁切边界、速度/拍号/轨道音符或作品不变断言。

可复查完整差异：

```sh
git diff 9b0da31 c286338 -- .github/workflows/ci.yml pyproject.toml scripts/smoke_ci_ruff_recovery.py
git diff c286338 ea9f8f8 -- scripts/smoke_ci_ruff_recovery.py scripts/smoke_section_export.py
git show --stat c286338 ea9f8f8
```

## Ruff 首个违规与修复结果

原失败提交 `e8a7802f950c19ec258a8ebe38402143ccb10db7` 的源码用本机 Ruff `0.12.12` 重放：

```text
命令：ruff check agent music_composer_agent
退出码：1
首条违规：agent/gpt_music_pipeline/revision_plan.py:707:43
错误码：UP038
诊断：Use `X | Y` in `isinstance` call instead of `(X, Y)`
```

根因是 `agent/.ruff.toml` 已启用 `UP` 规则并以 `py312` 为目标，但数值类型判断仍写成 `isinstance(value, (int, float))`。同一历史检查还在 `agent/gpt_music_pipeline/validate_music_json.py:167:39` 报告了同类 `UP038`。修复将两处改为 `isinstance(value, int | float)`，保留了布尔值排除和 `math.isfinite` 检查；两处差异可用 `git diff e8a7802 9b0da31 -- agent/gpt_music_pipeline/revision_plan.py agent/gpt_music_pipeline/validate_music_json.py` 复查。这里的“首条”是本地历史源码重放的首条诊断，不冒称不可取得的云端原始日志。

当前源码的 Ruff 为 `0.17.8`，执行：

```sh
ruff check agent music_composer_agent
```

退出码为 `0`，输出为 `All checks passed!`。`agent/.ruff.toml` 的 `select = ["E4", "E7", "E9", "F", "I", "UP"]`、`target-version = "py312"` 和 CI 的检查目标均未降低、缩小或增加忽略。

## 正式生成、读取与导出

以下命令在仓库根目录实际执行，退出码均为 `0`；临时目录以 `$MUSIC_WORKDIR` 表示：

```sh
MUSIC_WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/music-composer-midi.XXXXXX")"
python -m agent.generators jazz --seed 42 --bars 4 --output "$MUSIC_WORKDIR/generated/jazz"
# exit 0

SCORE_PATH="$MUSIC_WORKDIR/generated/jazz.json"
python - "$SCORE_PATH" <<'PY'
import json
import sys
from pathlib import Path

score_path = Path(sys.argv[1])
for suffix in (".json", ".mid", ".theory.json"):
    output_path = score_path.with_suffix(suffix)
    assert output_path.is_file() and output_path.stat().st_size > 0
score = json.loads(score_path.read_text(encoding="utf-8"))
note_count = sum(len(track["notes"]) for track in score["tracks"])
assert score["style"] == "jazz" and len(score["tracks"]) == 4 and note_count == 124
print(f"{score['title']} / {score['style']} / {len(score['tracks'])} tracks / {note_count} notes")
PY
# exit 0

python -m music_composer_agent midi-export \
  "$SCORE_PATH" \
  --out "$MUSIC_WORKDIR/exports/jazz.mid"
# exit 0
```

读取结果为 `Late Train Swing / jazz / 4 tracks / 124 notes`；`jazz.json`、`jazz.mid` 和 `jazz.theory.json` 均为非空文件。导出 MIDI 回读成功：格式 `1`、5 条轨道（1 条元信息轨加 4 条乐器轨）、124 个音符、1228 字节。生成器输出的 MIDI 与正式 `midi-export` 输出的轨道、音符、速度、拍号、通道和音色均相符。

另外直接执行既有工作站导出烟测：

```sh
python scripts/smoke_section_export.py
```

退出码为 `0`，输出确认真实 Chromium 工作站载入标记作品、试听启动音频、MIDI 拍数/所有轨道音符/起止边界裁切/速度/拍号校验通过，且作品导出前后不变。

## CI 工作流本地回放

按 `.github/workflows/ci.yml` 的 shell step 顺序执行；`backend` 和 `frontend` 命令分别在对应工作目录执行。最终回放全部为退出码 `0`：

| Job | 命令 | 退出码 |
| --- | --- | ---: |
| Python | `python -m pip install -r agent/requirements-dev.txt` | 0 |
| Python | `python -m pytest agent music_composer_agent` | 0 |
| Python | `ruff check agent music_composer_agent` | 0 |
| Python | `python scripts/smoke_generated_midi_export.py` | 0 |
| Python | `python scripts/smoke_ci_ruff_recovery.py` | 0 |
| Java（`backend/`） | `mvn test` | 0 |
| Frontend（`frontend/`） | `npm ci` | 0 |
| Frontend（`frontend/`） | `npx playwright install --with-deps chromium` | 0 |
| Frontend（`frontend/`） | `npm test` | 0 |
| Frontend（`frontend/`） | `npm run build` | 0 |
| Frontend（`frontend/`） | `VITE_DEFAULT_WORKSTATION=true npm run build` | 0 |
| Frontend（`frontend/`） | `npm run test:e2e -- e2e/song-section-markers.spec.mjs` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_song_section_markers.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_section_loop_playback.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_section_midi_export.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_section_arrangement.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_section_transpose.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_rhythm_variants.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_midi_export.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_midi_section_export.py` | 0 |
| Frontend（仓库根目录） | `python scripts/smoke_selected_track_accompaniment.py` | 0 |

`smoke_midi_export.py` 和 `smoke_selected_track_accompaniment.py` 的首次单独回放遇到瞬态网络错误；隔离重跑均为 `0`，没有以失败结果冒充绿灯。Pages 部署步骤依赖 GitHub Actions 的 `configure-pages`/`deploy-pages`、`main` 分支和 GitHub 权限，本地标记为 `not-run`，不影响上述 shell steps 全绿结论。

## 复查与脱敏

```sh
git diff --check
git status --short
```

本证据文件不包含绝对主机路径、访问令牌、API key、密码或用户数据；命令中的临时路径均使用环境变量或占位符。`four-files.patch` 可用于复核提交差异，不包含生成产物或临时日志。
