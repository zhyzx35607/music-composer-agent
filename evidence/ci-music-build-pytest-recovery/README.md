# 前端构建、Python 测试与慢练导出复核

本目录记录本轮对仓库 `zhyzx35607/music-composer-agent` 的 CI 调查和本地复现。提交、运行和日志均分开标注；本地输出不冒充 GitHub Actions 原始日志。

## 审查范围与差异

- 补审前分支 `ai/auto-20280203-music-build-pytest-ci-recovery` 的 `HEAD` 为 `769433b8cbff25264d1ae35e0ac7bd7e68543643`，其父提交（亦为 `origin/main`）为 `69b625447da3a0067b9e801ab09f47d0768de130`。
- 比较该目标与父提交，差异是 README 使用说明、此目录的 CI 证据，以及 `scripts/smoke_music_ci_recovery.py` 的真实浏览器/MIDI 烟测；没有修改 `frontend/src/`、Python 应用或测试实现、Python 依赖文件、`frontend/package*.json`、Maven 配置或 `.github/workflows/`。
- 因而本轮目标提交**没有实现、依赖或 CI 配置修复差异**。慢练 MIDI 导出早已在祖先提交 `18a4f19` 实现；pytest 导入文件冲突所需的测试包标记在祖先提交 `38b537779714448bee6ad3bebdf9d0426c9ff2c4` 加入。本轮是文档、回归检查和证据补全，不应描述为本轮修复了官方失败作业。

## GitHub Actions 作业与提交对应

公开 Actions 摘要中能核实的两次运行如下，二者都不是补审前目标提交 `769433b8`：

| Run | 事件 / 提交 | 官方摘要中的作业结果 | 与本轮目标关系 |
| --- | --- | --- | --- |
| `#194` / `50419404579` | PR `#84`，`eb9a24daeb52e00f663a6be7fa8cbe02860a3ea0` | `CI / python`、`CI / frontend` 失败 | 不同提交；不得将其标作 `769433b8` 的失败 |
| `#197` / `50437590572` | 推送 `main`，`69b625447da3a0067b9e801ab09f47d0768de130` | `CI / python`、`CI / java`、`CI / frontend`、`pages` 成功 | 目标的父提交 / 基线，不是目标本身 |

Run `#194` 摘要只显示 Python 作业退出码 `2` 以及前端缺少导出项的注释；这不是原始步骤日志，也不能证明首个有效失败步骤或根因。当前未取得这两个失败作业的原始日志、Actions runner 的真实环境明细或首个有效错误。`gh` 未认证，CLI 请求提示需登录；匿名 API 请求被限流。对应尝试输出见 `gh-auth-status.raw.txt`、`gh-run-list.raw.txt`、`gh-check-runs.raw.txt`。`first-actionable-error.txt` 和 `pytest-eb9a24d-repro.txt` 是对失败提交的**本地** pytest 复现，不是官方错误日志；不得相互替代。

本轮没有可验证的、对应于提交 `769433b8` 的官方 Actions 作业结果。推送补审提交后仍应单独检查其 Actions；若受权限限制无法读取，应保留该缺口，不以相邻提交或本地重跑结果代称官方通过。

## 精确 CI 命令本地重放

命令逐项来自 `.github/workflows/ci.yml`。Python 按官方依赖文件 `agent/requirements-dev.txt` 安装，前端命令在官方工作目录 `frontend/` 执行。最终重放环境与每条命令退出码见 `reproduction/final-workflow-environment.txt`、`reproduction/final-workflow-status.tsv`，完整串行输出见 `reproduction/final-workflow-replay.log`。重放采用 Python 3.12 虚拟环境和短临时目录；这是本地 Linux 容器，不是 GitHub 的 `ubuntu-latest` runner。

状态文件逐项记录 Python 安装、pytest、Ruff、Maven、前端依赖安装、Playwright 安装、Vitest、两种构建、Playwright E2E 和工作流中的前端烟测。`pages` 依赖 GitHub 部署环境，未在本地执行，不计作通过。较早探索性重放文件（如 `reproduction/workflow-status.tsv`）包含不同环境/临时目录的尝试；最终判断只看 `final-workflow-status.tsv` 与其同轮日志，不混用旧失败状态。

## 慢练导出烟测

新增脚本 `scripts/smoke_music_ci_recovery.py` 在官方 `frontend/` 目录执行 `npm ci` 及两种官方生产构建，以真实 Chromium 打开构建产物；它导入内存生成的 format-1 MIDI（含两个不同速度事件、Piano 与 Bass），从 UI 下载 `50%`、`100%` 和 `125%` 版本，并用仓库 MIDI 解析器独立核验：

- 两个速度事件都按相同比例缩放；
- 所有 MIDI 事件顺序、非速度事件、音符音高、起止 tick、力度不变；
- 100% 下载文件与源 MIDI 字节相同，测试前后源文件 SHA-256 相同；
- 125% 导出前取消 Bass 轨仍保留原轨道，证明慢练导出不受所选声部筛选影响。

实际执行 stdout/stderr、浏览器 evidence、构建日志、截图和下载 MIDI 应归档在 `reproduction/practice-midi-smoke/`；摘要中的每项断言与 MIDI SHA-256 检查结果也保留于该处。截图和下载产物均来自生成的测试 fixture，不包含用户文件。

## 可复现命令

```sh
python3.12 -m venv /tmp/mcr2-venv
/tmp/mcr2-venv/bin/python -m pip install -r agent/requirements-dev.txt
python scripts/smoke_music_ci_recovery.py
```

获取本轮待审提交对基线的完整差异：

```sh
git diff --no-ext-diff 69b625447da3a0067b9e801ab09f47d0768de130...HEAD
```
