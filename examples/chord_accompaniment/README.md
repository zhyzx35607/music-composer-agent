# 为已有旋律快速配和弦

本示例使用仓库原创作品[《雨后小径》](../track_mix/after-rain.music.json)。原作品为 C 大调、4/4 拍、92 BPM，共四小节，包含“旋律一 · 雨滴”“旋律二 · 远山回声”和“低音 · 脚步”三条轨道。主旋律依次为 `C5 E5 G5 | E5 D5 C5 | A4 C5 E5 | D5 B4 C5`，竖线分隔小节；原编配和弦为 `C`、`Am`、`F`、`G`。下方演示为新生成的伴奏选择 D 大调和 `D`、`A`、`Bm`、`G`，不会移调原旋律。旋律、低音与编配数据均为项目原创内容，按仓库 MIT 许可提供，不依赖外部音乐数据集。

## 在工作站中操作

1. 在工作站点击“打开作品”，载入 `examples/track_mix/after-rain.music.json`。
2. 在钢琴卷帘左侧找到“旋律一 · 雨滴”，点击它旁边的“和弦伴奏”按钮，确认面板显示这条旋律。在面板中选择“D 大调”、`D4` 附近音区和“柱式和弦”，按小节填写 `D`、`A`、`Bm`、`G`。
3. 点击“生成并试听”。新建的“钢琴和弦伴奏”轨会与作品中的旋律及原有低音共同播放。使用顶部播放控件的“完整合奏”和“仅伴奏”切换试听；后者会静音所有旋律角色轨道，同时保留低音及其他非旋律伴奏轨。这两种模式只切换试听用的静音覆盖，不改变调性、速度、音符或伴奏节奏型。
4. 把节奏型改成“分解和弦”，并将第 4 小节改成 `Dm`，点击“重新生成轨道”。这会更新已有伴奏轨，不会增加重复轨道。对分解伴奏也分别切换“完整合奏”和“仅伴奏”试听。清空任一小节可使该小节休止；点击“删除和弦伴奏轨”可移除整轨。
5. 选中伴奏轨后，可在钢琴卷帘中编辑和删除具体音符。试听满意后点击“保存作品”，再刷新页面并点击“重新打开作品”，确认和弦输入、节奏设置以及编辑后的伴奏音符恢复，且作品中仍只有一条生成的和弦轨。
6. 点击“导出伴奏 MIDI”，下载原有低音与生成的和弦伴奏，不包含两条旋律轨。需要保留旋律与全部伴奏时，点击顶部“导出 MIDI”。

调性和节奏型用于生成伴奏，生成轨道使用作品当前速度、拍号和四小节长度。所有试听在浏览器中完成，不需要 API 密钥、后端服务或外部音源。

### 完整合奏、仅伴奏与 MIDI 导出

- “完整合奏”播放旋律与伴奏；“仅伴奏”只在试听中静音所有 `role=melody` 轨道，仍播放低音及其他非旋律伴奏轨。两种模式仅改变静音覆盖，不改调性、速度、音符或伴奏节奏型。
- “仅伴奏”与逐轨“独奏”不同：前者保留所有非旋律轨，后者可只听选中的钢琴和弦轨。两种试听模式都不改变 MIDI 导出的轨道范围。
- “导出伴奏 MIDI”会排除所有 `role=melody` 轨道，并保留低音与其他非旋律伴奏。本例文件包含标题信息轨、“低音 · 脚步”和“钢琴和弦伴奏”；只有后两条含音符，标题信息轨保存速度和拍号等元数据。
- “导出 MIDI”保留原有三条音符轨及新生成的和弦轨，另有标题信息轨。两种导出都保留作品速度 92 BPM 和 4/4 拍号。

## 从干净环境运行端到端烟测

需要 Python 3.10 或更高版本（含 `venv`）、Node.js 22.12 或更高版本以及 npm。以下为 Linux 或 macOS 的终端命令，均从仓库根目录执行。Python 安装在独立虚拟环境中，不修改系统 Python；Linux 首次安装 Chromium 时，`--with-deps` 会安装所需系统库，可能需要管理员权限。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
npm --prefix frontend ci
npm --prefix frontend run e2e:install -- --with-deps
export TMPDIR="$(mktemp -d)"
python scripts/smoke_accompaniment_solo.py
```

烟测会启动真实 Chromium 和工作站，打开上面的原创示例，以 D 大调生成 `D`、`A`、`Bm`、`G` 柱式和弦，再将第 4 小节改成 `Dm` 并生成分解和弦；两种编配都会试听“完整合奏”和“仅伴奏”。随后在钢琴卷帘中编辑伴奏音符，保存、刷新、重新打开作品，再实际下载三份 MIDI。验证会重新读取文件，检查速度、拍号、轨道名称、每个音符的音高、起始位置、时值、力度和通道，并确认两条原旋律及原低音未被改写，且只有一条生成的和弦轨。

所有烟测产物保留在 `$TMPDIR/accompaniment-solo-smoke-*/`，不会把 MIDI 或浏览器追踪写入仓库：

- `workstation-block-accompaniment.mid`：柱式和弦伴奏，包含低音与和弦轨，不含旋律。
- `workstation-broken-accompaniment.mid`：保存、重开后的分解伴奏，保留编辑后的音符与原有低音，不含旋律。
- `workstation-full-ensemble.mid`：完整作品，包含两条原旋律、原有低音与编辑后的和弦轨。
- `summary.json`：三份 MIDI 的轨道名、音符数、速度和拍号核对摘要。
- `playwright.log` 与 `playwright-artifacts/`：真实浏览器日志及失败时的追踪；失败时另有 `failure.txt`。

如需单独运行此文件中的全部浏览器用例，可在同一终端执行：

```sh
npm --prefix frontend run test:e2e -- e2e/accompaniment.spec.mjs \
  --output "$TMPDIR/accompaniment-e2e-artifacts"
```

## 离线命令行生成

也可使用另一份仓库原创 MIDI 示例，在已激活的虚拟环境中生成新的多轨 MIDI；以下输出沿用上一步创建的临时目录：

```sh
python -m music_composer_agent.chord_accompaniment \
  examples/range_transpose/after-rain.mid \
  --chords "C Am F G" --style broken --out "$TMPDIR/after-rain-with-chords.mid"
```

可运行相同的离线命令并自动重新读取 MIDI，检查原轨道音符未变且新增轨包含所选和弦音：

```sh
python scripts/smoke_chord_accompaniment.py
```
