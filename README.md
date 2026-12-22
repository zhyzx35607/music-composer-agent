# 音乐编曲智能体

音乐编曲智能体提供离线编曲工具和浏览器音乐工作站。你可以导入 MIDI、编辑多轨音符、按自己的音域试听移调、制作伴奏、检查乐理，并导出 MIDI、WAV、MP3、MusicXML、SVG 或 PDF。保存的 `.music.json` 多轨作品可通过命令行导出 MusicXML，交给制谱软件继续编辑与打印。工作站可按完整作品或当前小节循环范围生成可试听、可分享的音频文件。浏览器工作站可直接在本机运行，试听由 Web Audio 合成，不需要 API 密钥、后端服务或 SoundFont。

[打开在线工作站](https://zhyzx35607.github.io/music-composer-agent/#/workstation)

## 快速开始

本地运行工作站需要 Node.js 22.12 或更高版本及 npm。在仓库根目录执行以下命令安装前端依赖并启动开发服务器：

```sh
npm ci --prefix frontend
npm run dev --prefix frontend
```

打开 <http://localhost:3000/#/workstation> 进入工作站。首次打开会载入内置的八小节原创示例《Afterglow》，默认选中旋律轨；点击顶部“导入 MIDI”并选择 `.mid` 或 `.midi` 文件，即可载入自己的 MIDI。钢琴卷帘可用于编辑和试听；点击“保存作品”可将工作副本保存在当前浏览器，点击“导出 MIDI”可下载标准 MIDI 文件。点击“打开作品”可载入通过“导出 JSON”下载的 `.music.json` 文件。之后重新启动时，在仓库根目录再次运行 `npm run dev --prefix frontend` 即可。

钢琴卷帘还支持网格吸附、撤销和重做；作品可在之后重新打开继续编辑，也可以导出标准 MIDI 或 `.music.json` 文件。前端的编辑、试听和导出都在浏览器本地完成。

### 安装 Python 命令行

命令行工具要求 Python 3.10 或更高版本及 `venv`、`pip`。在仓库根目录的 POSIX shell 中创建并激活虚拟环境，再安装本地项目。

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -e .
music-composer --help
```

安装完成后，可用原创双轨示例生成第一份 MusicXML 乐谱。

```sh
music-composer export-musicxml "examples/musicxml_export/纸上回声.music.json" \
  --out ".tmp/musicxml-export/纸上回声.musicxml"
```

在 MuseScore 等支持 MusicXML 的制谱软件中打开生成文件，即可查看、编辑和打印乐谱。后续运行命令时，先在仓库根目录执行 `. .venv/bin/activate` 激活已有环境。输入要求、参数与烟测命令见本文的[多轨作品 MusicXML 导出](#多轨作品-musicxml-导出)。

### 导出完成的乐曲到 DAW

1. 在工作站创作乐曲，或通过“打开作品”“重新打开作品”“导入 MIDI”载入已有作品，完成编辑并试听。
2. 点击工作站顶部“导出 MIDI”，下载标准 `.mid` 文件。文件保留各轨音符、速度（BPM）和拍号；若使用“段落编排”，会按当前编曲时间线的段落顺序展开导出。
3. 在 DAW 中打开或导入该 `.mid`，即可继续编辑、编曲，或将文件分享给他人。

空乐曲或没有可导出音符时，工作站会显示中文提示而不会下载空文件；请先添加音符或打开有音符的作品。MIDI 保存的是演奏数据，不是录音，实际音色取决于 DAW 使用的乐器或音源。需要备份乐谱数据时，可同时点击“导出 JSON”保存 `.music.json` 文件；段落编排等编辑设置请用“保存作品”保留在当前浏览器。

从仓库根目录运行以下命令，可验证真实工作站顶部入口的 MIDI 下载、文件内容和空乐曲提示。脚本需要先安装前端依赖，并会使用已有 Chromium 自动启动本地工作站：

```sh
npm ci --prefix frontend
python scripts/smoke_midi_export.py
```

### 导入已有 MIDI 继续编辑

在工作站点击“导入 MIDI”并选择 `.mid` 或 `.midi` 文件。“检测到 MIDI 轨道”列表会显示轨道名称、音符数、音域（音名与 MIDI 音高范围）以及鼓轨标记；列表同时显示文件的基础速度 BPM。没有名称的轨道会按顺序编号。选中要继续创作的旋律轨道后，点击“在工作站中编辑选中轨道”，即可将它载入钢琴卷帘；文件中的其他轨道也会保留，所选轨道会成为当前编辑轨。你可以像编辑新作品一样修改音符、调整速度，点击“播放作品”试听完整编曲，也可以继续添加和弦或鼓组伴奏、导出 MIDI。导入和试听在浏览器本地进行，文件不会上传。

完成修改后，点击顶部“保存版本”可将当前乐谱另存为独立版本；版本会显示在“版本树”中，并保存在当前浏览器。刷新或重新启动工作站后，在版本树中选中该版本并点击“恢复到编辑器”，即可继续创作。顶部“保存作品”则用于更新当前浏览器中可通过“重新打开作品”载入的工作副本；它不会替代版本树中的独立版本。需要在其他设备打开或长期备份时，请点击“导出 MIDI”或“导出 JSON”下载完整作品。

可以用项目自写的[多轨 MIDI 示例《雨天散步》](examples/range_transpose/after-rain.mid)试用导入流程。示例含旋律、和弦铺底和鼓点轨道，适合比较轨道信息并选择旋律继续编辑。

### 选择原始 MIDI 轨道下载练习伴奏

已有多轨 MIDI 时，不必重新生成伴奏：可以保留和弦、低音、鼓等轨道，去掉准备自己演奏的主旋律，再下载一份练习用 MIDI；也可以只保留一个声部单独练习。文件解析、轨道选择和下载均在浏览器本地完成，不会上传文件，也不会覆盖原文件。

首次从源码启动时，需要 Node.js 22.12 或更高版本及 npm。在仓库根目录执行以下命令；npm 缓存放在 `TMPDIR` 下，前端依赖仍安装到项目的 `frontend/node_modules/`：

```sh
export TMPDIR="${TMPDIR:-/tmp}"
export npm_config_cache="$TMPDIR/music-composer-npm-cache"
npm ci --prefix frontend
npm run dev --prefix frontend
```

打开开发服务器打印的本地地址，并进入 `/#/workstation` 工作站页面。点击顶部“导入 MIDI”，选择 `.mid` 或 `.midi` 文件，在弹出的“检测到 MIDI 轨道”对话框上方找到“选择原始声部，下载伴奏 MIDI”面板。轨道列表提供名称、乐器和音符数，可同时勾选多条轨道；没有名称的轨道会使用编号。按要保留的声部勾选后，直接点击“下载所选声部 MIDI”下载新文件，无需先载入编辑器。下方用于选择钢琴卷帘编辑轨的单选项与下载多选无关；点击“在工作站中编辑选中轨道”后，原始声部下载面板仍会保留在工作站顶部。至少保留一条有音符的轨道；“清空选择”后会显示中文提示并禁用下载按钮，不会下载空文件。列表按 MIDI 原始轨道显示，不会自动拆开同一原轨中的多件乐器。

不含音符的全局信息轨无需手动选择：全曲速度及其变化、拍号及其变化等全局事件会自动保留，所选轨道的音符与原有 MIDI 事件按原始时序保留。选择不会改变原 MIDI 文件，也不会删除工作站中的其他轨道。

#### 按小节截取并下载 MIDI 练习片段

导入 MIDI 后，可在同一个“选择原始声部，下载伴奏 MIDI”面板中填写“起始小节”和“结束小节”，预览显示的截取范围，再从上方轨道列表勾选要保留的一条或多条原始轨道，点击“下载小节片段 MIDI”。小节编号从 1 开始，起止小节均包含在内；范围必须是文件中的整数小节，结束小节不能早于起始小节。空值、越界或倒置范围会显示简体中文提示，并禁用片段下载。

导出会将所选范围的起点重新定位为新 MIDI 的第 0 拍，保留所选轨道及其音符相对时序，并裁切跨越片段边界的音符；原文件中的速度、拍号和相关轨道信息也会保留。下载的是独立 MIDI 文件，不会修改源文件，也不需要先把轨道载入钢琴卷帘。此入口针对导入文件；与工作站顶部“练习选段”不同，它不设置重复次数或轮间隔。

从仓库根目录运行以下命令，可通过真实浏览器导入合成 MIDI、下载片段，并解析导出文件核对小节边界、所选轨道、音符时序、速度和拍号：

```sh
python scripts/smoke_midi_section_export.py
```

两个操作示例都可使用仓库原创的 [examples/range_transpose/after-rain.mid](examples/range_transpose/after-rain.mid)：

1. **去掉主旋律，制作练习伴奏：** 导入示例，取消“雨天散步 - 旋律”（16 个音符），保留“和弦铺底”（12 个音符）和“轻节奏鼓轨”（32 个音符），再点击“下载所选声部 MIDI”。下载文件保留和弦与鼓点，适合自己演奏或演唱主旋律；全局信息自动保留。
2. **单独导出声部：** 在同一面板点击“清空选择”，只勾选“雨天散步 - 旋律”，再点击“下载所选声部 MIDI”。下载文件只有这条旋律声部及必要的全局信息，可交给教师、导入 DAW 或单独练习；也可以改为只勾选鼓轨或其他声部，无需重新导入原文件。

#### 按比例调整速度并下载练习版本

1. 点击工作站顶部“导入 MIDI”，选择 `.mid` 或 `.midi` 文件；导入和解析均在浏览器本地进行，文件不会上传。
2. 在“选择原始声部，下载伴奏 MIDI”面板的“练习速度”中输入 `25`–`300` 之间的整数百分比，或点击常用比例 `50%`、`75%`、`100%`、`125%`、`150%`。`100%` 是原速，`50%` 是半速，`125%` 是原速的 1.25 倍。
3. 点击“下载练习版本”下载按所选比例调整速度的 MIDI。该版本保留原文件的全部轨道与音符，不受上方原始声部勾选影响；导出时只按比例调整 MIDI 速度事件，音符及其 MIDI 时间位置保持不变，也不会修改源文件。

如果原文件没有显式速度事件，导出会以 MIDI 默认的 120 BPM 为基准应用所选比例。速度比例不同于轨道筛选：如需仅导出所选原始声部，请使用“下载所选声部 MIDI”；SMPTE 时间码 MIDI 不支持非原速速度缩放。

#### 按小节预览并下载练习片段

需要练习原始作品中的一段时，在工作站打开作品并点击顶部“练习选段”。填写起始和结束小节（小节编号从 1 开始，首尾小节都包含在片段内），再勾选一条或多条要练习的轨道；也可设置重复次数和轮间隔小节。将重复次数设为 `1`、间隔设为 `0` 可只练习一次所选片段。点击“试听练习 MIDI”可预览，点击“导出练习 MIDI”会下载独立 MIDI 文件，不会修改源作品。导出保留作品的速度、拍号及所选音符的音高、力度、时序和时值；跨越片段边界的音符会截在所选范围内。所选轨道在该范围内没有音符时，面板会提示并禁用试听与导出。

从仓库根目录运行以下命令，可验证片段生成逻辑、面板状态和真实 MIDI 导出：

```sh
PYTHONPATH=. pytest -q music_composer_agent/practice_excerpt/tests/test_core.py music_composer_agent/tests/test_practice_excerpt_cli.py
npm test --prefix frontend -- src/test/daw/practiceExcerpt.test.ts src/test/daw/PracticeExcerptPanel.test.tsx
python scripts/smoke_midi_section_export.py
```

#### 练习速度 MIDI 命令行烟测

从仓库根目录运行以下命令。需要 Python 3.10 或更高版本，以及项目可编辑安装和 `mido` 独立 MIDI 读取器。脚本调用已安装的 `music-composer midi-export` 命令，核对多速度、单速度和无显式速度事件作品在不同倍率下的 MIDI 结构与实际时长；时长校验容许速度事件 MPQN 整数舍入误差。成功和失败时都会保留测试输入、MIDI 输出、精确命令及标准输出／错误、验证摘要；可指定空目录存放证据。

```sh
python3 -m pip install -e . "mido>=1.3,<2"
python3 scripts/smoke_midi_practice_tempo.py
# 或将证据保存到指定的空目录：
export TMPDIR="${TMPDIR:-/tmp}"
python3 scripts/smoke_midi_practice_tempo.py --artifacts-dir "$TMPDIR/practice-tempo-evidence"
```

请区分以下入口，避免把试听或编辑操作误认为原始轨道筛选：

- **原始轨道下载：** 筛选导入文件里的原始 MIDI 轨道，下载不包含之后的钢琴卷帘编辑、移调、生成伴奏、段落编排或混音设置；它不是人声消除，也不会自动生成缺少的伴奏声部。
- **“逐轨混音”的静音／独奏：** 控制工作站试听与 WAV／MP3 音频混音，不等于从原始 MIDI 中去掉某条轨道。
- **“音轨移调与对比试听”及“导出移调 MIDI”：** 用于试听和下载移调后的乐谱；需要保留后续音符编辑或新增伴奏时，使用工作站顶部“导出 MIDI”等对应的编辑后导出入口。

#### 原始轨道下载浏览器烟测

从仓库根目录在 POSIX shell 中执行以下命令。需要 Python 3.10 或更高版本、Node.js 22.12 或更高版本及 npm；浏览器驱动使用前端依赖中的 `@playwright/test`，MIDI 下载结果由 Python 标准库独立解析校验，无需另外安装 Python 包，也不需要 API 密钥、后端服务或 SoundFont。

```sh
export TMPDIR="${TMPDIR:-/tmp}"
export PYTHONDONTWRITEBYTECODE=1
export npm_config_cache="$TMPDIR/music-composer-npm-cache"
npm ci --prefix frontend
```

已安装 Playwright Chromium 时，请保留现有 `PLAYWRIGHT_BROWSERS_PATH` 环境变量，复用浏览器缓存，无需重复下载。只有首次使用且尚未安装 Chromium 的环境，才执行以下命令；未指定过缓存位置时，浏览器会安装到 `TMPDIR` 下。Linux 还需具备 Chromium 所需系统库，缺失时应先按 Playwright 的启动错误提示补齐。

```sh
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$TMPDIR/music-composer-playwright}"
npm run e2e:install --prefix frontend
```

然后运行真实浏览器烟测，无需另开终端启动 Vite：

```sh
python3 scripts/smoke_selected_track_accompaniment.py
```

烟测会自动启动并停止临时工作站，在导入对话框中先下载伴奏与鼓轨，再载入旋律轨道编辑，并确认编辑轨选择不会改变下载选择；随后实际勾选轨道并下载 MIDI。脚本独立解析下载内容，检查所选声部、被排除声部、全局速度和拍号，以及原文件未修改。截图、下载的 MIDI、日志与验证摘要保留在 `TMPDIR` 下，实际证据目录由脚本打印；可按打印路径打开截图和 MIDI，核对页面入口与下载结果。

## 音轨或全曲移调并对比试听

打开在线工作站或本地工作站并载入、导入作品后，在页面中找到“音轨移调与对比试听”面板。可以只移调选中的有音高轨道（例如旋律或低音），也可以一次移调全部有音高的非鼓轨；鼓轨始终保持不变。面板会显示移调前后的最低音、最高音和超出目标音域的音符数，并列出可行偏移量及移调后的音域。舒适音域以 MIDI 音高表示，范围为 0–127（C4 = 60）。如果移调会让音符超出 0–127，面板会列出轨道名称、音符位置和越界前后的音高，并阻止试听移调版、另存和导出，不会截断音符。移调保留节奏、力度和未选轨道。使用项目原创的四小节多轨 MIDI [examples/melody_transpose/雨后散步.mid](examples/melody_transpose/雨后散步.mid)：

示例含 16 音旋律与一条非鼓的钢琴和弦伴奏轨。旋律为 `C4 E4 G4 A4 | G4 E4 D4 C4 | E4 G4 A4 C5 | B4 A4 G4 C4`，竖线分隔小节。旋律音域为 C4–C5（MIDI 60–72），伴奏和弦依次为 C、Am、F、G。

1. 在工作站导入示例，并在 MIDI 轨道选择对话框中选中“雨后散步·旋律”；打开后在“音轨移调与对比试听”面板继续选择这条轨道。若要连同伴奏一起移调，可选择“全部有音高轨道（鼓轨保持不变）”。
2. 将舒适音域最低音、最高音设为 D4–D5（MIDI 音高 62–74）。面板应显示旋律移调前为 C4–C5、3 个音符超出目标音域，并列出 `+2` 半音候选，移调后为 D4–D5。
3. 将目标音域缩窄为 E4–G4（MIDI 音高 64–67）。旋律跨度为 12 半音，目标音域跨度为 3 半音，无法仅靠整体移调让所有音符落入其中；仍可手动输入偏移量试听。
4. 选择偏移量后点击“试听原版”和“试听移调版”对比；满意时点击“另存为独立版本”，新版本会出现在版本树中，原作品保持不变。也可点击“导出移调 MIDI”下载。
5. 要让旋律和钢琴伴奏一起降调，可选择全部有音高轨道并输入负半音数，例如 `-2`；选中的有音高轨道会移调，鼓轨（如有）保持不变。

### 命令行：全曲升降半音并导出 MIDI

在仓库根目录的 POSIX shell 中执行以下命令。需要 Python 3.10 或更高版本及 `venv`、`pip`；安装后的 `music-composer` 可直接将全部非鼓音符升降半音，无需浏览器、API 密钥、后端服务或 SoundFont。这里使用项目原创、按仓库 MIT 许可证提供的[多轨 MIDI 示例《雨天散步》](examples/range_transpose/README.md)，其中包含旋律、和弦和鼓轨。

```sh
export TMPDIR="${TMPDIR:-/tmp}"
cli_dir="$(mktemp -d "$TMPDIR/music-composer-cli-XXXXXX")"
python3 -m venv "$cli_dir/venv"
. "$cli_dir/venv/bin/activate"
python3 -m pip install -e .

out_dir="$(mktemp -d "$TMPDIR/music-score-transpose-XXXXXX")"
music-composer range-transpose examples/range_transpose/after-rain.mid \
  --semitones +2 --out "$out_dir/after-rain-plus-2.mid"
music-composer range-transpose examples/range_transpose/after-rain.mid \
  --semitones -3 --out "$out_dir/after-rain-minus-3.mid"
printf '导出的 MIDI 目录：%s\n' "$out_dir"
```

`+2` 表示升高两个半音，`-3` 表示降低三个半音；`0` 可导出原音高的独立副本。鼓通道（MIDI 第 10 通道，内部编号 `9`）保持原音高，其他音符的起止时间、力度、轨道、乐器、速度和拍号保持不变。必须指定不同于源文件的 `--out` 路径；若任一音符超出 MIDI 音高 `0–127`，命令会报错并提示减小移调幅度，不会截断音高或覆盖源文件。

也可以先用正式作品生成入口创建一首新作品，再为演唱或演奏另存升降调版本。保持上面的虚拟环境启用，并在仓库根目录复制运行：

```sh
generated_dir="$(mktemp -d "$TMPDIR/music-generated-score-XXXXXX")"
python -m agent.generators jazz --seed 42 --bars 4 --output "$generated_dir/after-rain"
music-composer range-transpose "$generated_dir/after-rain.mid" \
  --semitones +2 --out "$generated_dir/after-rain-plus-2.mid"
music-composer range-transpose "$generated_dir/after-rain.mid" \
  --semitones -3 --out "$generated_dir/after-rain-minus-3.mid"
printf '原作与升降调 MIDI 均保存在：%s\n' "$generated_dir"
```

生成器会同时写入 MIDI、作品 JSON 和乐理分析文件；两次移调均以原始 MIDI 为输入，分别生成 `+2` 与 `-3` 半音的独立文件，不会覆盖原作。此结构核对用于验证 MIDI 数据，不代表音频试听验收。

保持上述虚拟环境启用，在仓库根目录运行生成作品到升降调导出的端到端烟测：

```sh
python scripts/smoke_midi_transpose.py
```

脚本会先通过正式生成入口创建含旋律、伴奏和鼓点的 MIDI，再调用正式的 `music-composer range-transpose` 命令导出升调和降调版本。随后独立回读文件，核对非鼓音高偏移、鼓轨不变、音符时序与力度、速度、乐器及原 MIDI 字节均保留。产物、实际命令和验证摘要保存在 `TMPDIR` 下；这是 MIDI 结构检查，不代表音频试听验收。

如需额外覆盖原始示例的 `+2`、`-3` 和 `0` 半音导出，可继续运行：

```sh
python3 scripts/smoke_score_transpose.py
```

### 命令行：指定音轨和目标音域

也可在仓库根目录运行以下命令，分析示例并仅移调指定轨道；轨道编号从 0 开始：

```sh
track_out_dir="$(mktemp -d "${TMPDIR:-/tmp}/music-track-transpose-XXXXXX")"
python3 -m music_composer_agent range-transpose examples/melody_transpose/雨后散步.mid \
  --track 0 --target-low 62 --target-high 74
python3 -m music_composer_agent range-transpose examples/melody_transpose/雨后散步.mid \
  --track 0 --target-low 62 --target-high 74 --semitones 2 \
  --out "$track_out_dir/雨后散步-D4-D5.mid"
```

完整算法烟测命令会检查音域分析、窄音域限制、移调 MIDI 重新导入，以及力度、节奏、伴奏轨和原文件保持情况：

```sh
python3 scripts/smoke_range_transpose.py
```

如需检查速度变化的 MIDI 往返，可另打开 [examples/piano_roll/short-melody.mid](examples/piano_roll/short-melody.mid)。

## 整首作品或指定轨道整体转调

整体转调适合直接改变作品调性，或让指定旋律与已有和弦伴奏一起升降音高。在工作站打开作品后，使用整体转调工具选择整首作品或一条旋律轨，再按半音调整，或选择目标调。操作前会显示原调和目标调。点击“试听转调结果”检查效果；点击“撤销预览”会停止试听并恢复原作。确认后应用转调并点击“保存作品”，之后可重新打开、继续编辑或导出 MIDI。移调保留音符的时值和力度，鼓轨不受影响。

可用原创作品[《雨后小径》](examples/track_mix/after-rain.music.json)试用。示例为 C 大调并带有 `C`、`Am`、`F`、`G` 和弦进行。先在“和弦伴奏”面板生成“钢琴和弦伴奏”轨并保存，再选择整首作品，以 `+2` 半音预览并应用；作品调性会变为 D 大调，和弦进行会同步变为 `D`、`Bm`、`G`、`A`。再次打开原始示例后，也可改用目标调操作，例如转到 E 大调，再试听、保存并导出 MIDI。

真实工作站的 Chromium 冒烟测试会导入该示例，试听并撤销预览、确认应用升半音，分别下载移调前后的 MIDI，再回读文件逐轨核对音高、时序、力度和鼓轨。测试报告、MIDI 文件、浏览器跟踪和失败截图会保留在临时产物目录中：

```sh
npm ci --prefix frontend
bash scripts/smoke_transpose_song.sh
```

## 工作站功能

### 工作站草稿

在工作站点击“保存草稿”，可将当前创作保存到草稿历史；从列表打开草稿可继续编辑，也可删除不再需要的草稿。草稿保存在当前浏览器本地，与“保存作品”维护的普通工作副本分开存放、互不覆盖；更换浏览器或清除站点数据不会保留这些草稿。每条草稿会保存乐谱内容、速度、调性、歌曲段落标记和生成设置。尚无记录时，草稿历史会显示“暂无草稿”。

重新打开草稿后，仍可预览标记段落，并导出整曲 MIDI 或单独导出段落 MIDI。运行工作站草稿恢复烟测：

```sh
python scripts/smoke_draft_resume.py
```

### 歌曲段落标记与移调

在工作站的“歌曲段落标记”面板中填写段落名称和起止小节，点击“添加段落”创建标记。点击段落可选中并跳转到起始位置；选中后可在“段落移调”区域设置 1–12 个半音，并试听原段或升降预览。点击“生成降低候选”或“生成升高候选”后，工作站会生成并试听一个独立候选；确认前不会修改编辑器中的乐谱。满意后点击“确认并保存为新版本”，候选会另存为独立版本；也可点击“丢弃候选”，原乐谱保持不变。如果候选生成后原乐谱发生变化，候选会过期，需丢弃并重新生成。

段落移调作用于起音位于标记范围内的所有非鼓音符，段落范围包含起点、不包含终点；音符的节奏、时值和力度，以及鼓轨不受影响。若移调结果超出 MIDI 音高 0–127，界面会提示越界音符并拒绝生成候选，不会截断音高或部分修改乐谱。确认后的版本可在版本树中选择并恢复到编辑器；要导出段落 MIDI，点击对应段落行中的“MIDI”按钮；要导出整曲 MIDI，点击工作站顶部工具栏的“导出 MIDI”按钮。首次运行测试前，在仓库根目录执行 `npm ci --prefix frontend` 安装前端依赖；移调逻辑与草稿快照的前端单元测试命令为：

```sh
npm test --prefix frontend -- src/test/daw/sectionTranspose.test.ts src/test/daw/drafts.test.ts
```

### 段落旋律变体

在工作站打开作品，在“段落变奏”面板的“变奏轨道”中选择含音符的非鼓轨，并设置起始、结束小节（两端均包含）。可设置摇摆比例（50–75%）和简化网格（1/16、1/8 或 1/4 音符），点击“生成 3 个段落变奏”；候选包含移调、摇摆和节奏简化。点击“摇摆候选”或“简化候选”选中方案，再点“试听所选段落”与原段落比较；生成和试听都不会修改作品。满意后点“确认应用段落变奏”，只替换所选轨道和小节范围内的内容；需要恢复时点工作站顶部的“撤销”。

应用后，点击顶部“保存作品”更新当前浏览器中的工作副本，之后可点“重新打开作品”继续编辑。若要另存独立副本，在“独立草稿”区域输入名称并点“另存为草稿”；草稿保存在当前浏览器，不覆盖“保存作品”。点击顶部“导出 MIDI”可下载包含已应用变奏的完整作品。

起始小节和结束小节须为作品范围内的整数，结束小节不能早于起始小节。段落变奏只能用于包含音符的有音高轨道，鼓轨不支持此功能，所选范围还须至少包含一个音符。输入无效时，生成按钮会停用并显示相应提示，例如“请输入 1–N 之间的起止小节，结束小节不能早于起始小节。”或“所选小节没有音符，请选择其他范围。”修改轨道、范围或变奏设置后，需要重新生成候选。

在仓库根目录运行以下命令，可用组件单测和真实工作站烟测检查候选生成、试听、应用、保存、重新打开及 MIDI 导出：

```sh
npm ci --prefix frontend
export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"
npm test --prefix frontend -- src/test/daw/SectionVariationPanel.test.tsx
python scripts/smoke_rhythm_variants.py
```

烟测会启动真实工作站并复用 Playwright Chromium 缓存；首次使用时需在前端依赖安装后准备 Chromium（Linux 可执行 `npx --prefix frontend playwright install chromium`）。烟测会在临时目录内运行浏览器，并验证变奏候选可生成、展示、试听和应用，以及保存重开和 MIDI 导出结果。

### 和声变体

在钢琴卷帘上方的“小节循环”区设置起始和结束小节（两端均包含）；这段范围用于和声变体生成与试听，无需开启循环播放。选中范围内有音符的有音高旋律轨，在“和声变体”面板点击“生成方案”，最多可生成 3 个候选。逐个点击“试听”与原旋律比较；生成和试听不会修改作品。满意后点击“应用此方案”，和声音符会作为独立的“和声变体”音轨加入作品，不会替换原旋律；如需恢复，可点击顶部“撤销”。

要在当前浏览器保存已应用的变体，点击“保存作品”，之后可用“重新打开作品”恢复。也可在“独立草稿”区域输入名称并点击“另存为草稿”；草稿会保存乐谱和相关编曲设置，不覆盖“保存作品”，之后可从草稿列表重新打开继续编辑。点击“导出 MIDI”会导出包含和声变体音轨的作品。

### 段落编排

在工作站打开“段落编排”面板，填写段落名称、起始小节和小节数，点击“创建段落”加入歌曲时间线。对已有段落可点击“重复”添加关联重复，或点击“关联副本”插入仍与原段共享内容的实例；需要单独修改时点击“独立副本”，再用“编辑内容”编辑副本，修改不会影响原段。使用“上移”“下移”调整歌曲顺序，点击时间线中的段落可跳转试听，“移除”只会从编排中移除该实例。

“播放编曲”、普通 MIDI 导出和“导出编曲 MIDI”都会按当前时间线顺序展开段落。点击“保存作品”会把段落内容、关联关系和排列顺序保存到当前浏览器；之后点击“重新打开作品”可恢复同一编排并继续编辑。首次运行前，在仓库根目录执行 `npm ci --prefix frontend` 安装前端依赖；使用预装 Chromium 时，将 `PLAYWRIGHT_BROWSERS_PATH` 设为当前用户的缓存目录（例如 `export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"`），无需安装浏览器。然后从仓库根目录运行真实工作站烟测：

```sh
python scripts/smoke_section_arrangement.py
```

此烟测在真实工作站中创建独立副本并将其下移，分别编辑原段和副本以核对内容互不影响，再保存并重开作品。它还会独立检查导出 MIDI 中各段落的顺序和音符内容；CI 会运行同一烟测。

### 选中乐段循环试听

在“歌曲段落标记”列表中，点击段落行旁的“循环试听<段落名>”即可立即循环试听该段。播放期间可在钢琴卷帘上方的“小节循环”区拖动起止边界或填写小节编号来调整范围，修改会立即生效；小节编号从 1 开始，首尾小节均包含在范围内。再次点击“循环已开启”停止循环后，若仍在播放，会从当前位置继续向后播放整曲；点击“恢复整曲播放”则关闭循环并从头播放。循环试听只控制播放范围，不会修改乐谱内容。导出音频时可选择完整作品或当前循环区间；循环区间只导出一遍，不会重复播放多轮。

应用段落变奏或其他音符编辑后，请点击“保存作品”。保存作品会保存乐谱、循环起止小节及循环启用状态，之后点击“重新打开作品”可恢复已保存的作品。需要长期备份或在其他设备使用时，可导出 MIDI 或 JSON 文件。

真实工作站的 Chromium 冒烟测试会导入短旋律，在 Web Audio 实际播放中确认循环至少回到起点两次，检查暂停、退出循环、无效范围提示，以及保存后重开恢复第 2 至第 3 小节和循环启用状态：

```sh
python scripts/smoke_section_loop.py
```

首次运行前，请在 `frontend` 目录执行 `npm ci`，并运行 `npx playwright install chromium` 安装 Chromium。

### 常用节奏型

在钢琴卷帘选择音轨，在“个人节奏型”面板设置包含首尾小节的范围，命名并保存即可。节奏型只记录范围内音符的起点和时值，不保存音高或力度；它保存在当前浏览器，可跨作品复用，清除浏览器站点数据会一并删除。

应用时选择节奏型和目标范围。目标范围内的音符数须与节奏型相同，范围也须足以容纳节奏型，否则无法应用。工具按音符起点顺序对应，只替换目标音符的起点和时值，保留其音高、力度及其他属性。可先试听，再继续编辑并按需保存作品或导出 WAV、MIDI；节奏型单独保存在浏览器中，不会写入作品或导出文件。

可以用项目原创的[四小节 MIDI 示例](examples/piano_roll/short-melody.mid)试用：

1. 按“快速开始”启动工作站，点击“导入 MIDI”，选择 `examples/piano_roll/short-melody.mid`，再选中旋律轨并点击“在工作站中编辑选中轨道”。
2. 在面板把起始和结束小节都设为 `1`，输入名称“短旋律-第1小节”，点击“命名并保存当前范围节奏”。
3. 选择该节奏型，把起止小节都设为 `2`，点击“应用到范围”再点“试听范围”。示例的前两小节音符数相同；应用后第二小节音符的音高和力度保持不变。
4. 可继续编辑并保存作品，或导出 WAV、MIDI；节奏型仍保存在当前浏览器中，可供其他作品复用。

### 跟拍节拍器

练习时先在工作站打开或导入作品，在播放控制区设好作品 BPM 和拍号，再开启“节拍器”。“每小节拍数”会随拍号同步，也可手动设为 1–12 拍；“强拍声音”可选高音或木鱼音，第一拍会突出显示，后续拍较轻。点击播放后跟着强弱拍数拍；暂停、继续以及播放中切换节拍器或调整设置，都会与旋律同步，并从当前拍接续。节拍器只参与试听，速度沿用作品当前 BPM，不会改写音符或 MIDI 等导出文件。

首次运行浏览器烟测时，先安装前端依赖和 Chromium；之后直接执行测试即可。测试会导入示例旋律，在播放、暂停和继续期间切换节拍器与强拍声音、调整速度和拍号，并检查音符及 MIDI 导出未改变：

```sh
cd frontend
npm ci
npm run e2e:install
npm run test:e2e -- e2e/metronome.spec.mjs
```

### 旋律节拍对齐与试听

在工作站打开一份作品并选中要整理的旋律轨，在钢琴卷帘工具栏点击“节拍对齐”，再从“对齐网格”选择八分音符或十六分音符。工具按作品当前 BPM 将所选轨的音符起点移至最近网格线，同时保留音高、力度和时值，并显示将移动的音符数量。点击“试听原版”和“试听对齐版”比较，取消预览可点击“取消”。确认后点击“应用对齐”，再点“保存作品”保存修改。重新打开作品即可继续编辑或导出 MIDI，其他轨道保持原样。

可打开 [轻微偏拍旋律样例](examples/quantize_preview/轻微偏拍旋律.music.json) 试用。样例速度为 100 BPM，包含轻微偏拍的旋律和一条和弦参照轨。选择八分或十六分网格时都会移动 15 个旋律音符。试听两版后先取消，确认起点仍与原样例一致，再次预览并应用，保存后重新打开作品核对旋律与和弦轨。详细步骤见[节拍对齐样例说明](examples/quantize_preview/README.md)。

### 简谱预览与打印

在工作站点击“打开作品”，载入 [原创示例《窗沿的晴光》](examples/numbered_score/窗沿的晴光.music.json)，再点击顶部“导出简谱”。选择“窗沿的晴光”旋律轨、主音和页面尺寸，并可修改简谱标题；页面支持 A3、A4、A5、Letter 和 Legal。生成预览后，可下载自包含 HTML、导出 SVG，或用浏览器打印并另存为 PDF。对于已生成或历史列表中有真实 MIDI 的作品，也可在作品详情中点击“简谱预览”，直接载入该作品。

首版支持单声部旋律、4/4 拍、全音符、二分音符、四分音符、八分音符、十六分音符及附点，可显示休止符、升降记号、八度点和跨小节延音。重叠音符、三连音等无法准确表示的节奏会提示小节与拍点并阻止导出；鼓轨和非 4/4 拍作品暂不支持。主音按大调音阶决定数字与升降记号，只改变记谱，不会移调或修改原作品音符。

原创示例首轨共两小节，第 1 小节从高音升 1、低八度 1 开始，随后休止 1 拍，再以 3 延音 2 拍跨入第 2 小节；第 2 小节先延音 2 拍，再奏附点升 4（1.5 拍）与降 3（0.5 拍）。两小节各为 4 拍，合计 8 拍。

也可从命令行导出示例，轨道编号从 0 开始：

```sh
mkdir -p .tmp/numbered-score
python3 -m music_composer_agent export-numbered-score examples/numbered_score/窗沿的晴光.music.json \
  --track 0 --tonic C --title "窗沿的晴光" --page-size A4 \
  --format html --out .tmp/numbered-score/窗沿的晴光.html
```

运行真实工作站的 Chromium 浏览器冒烟测试，检查编辑器轨道选择、简谱预览、HTML/SVG 文件下载内容和打印窗口：

```sh
cd frontend
npm ci
npm run e2e:install
npm run test:e2e -- e2e/numbered-score.spec.mjs
```

Playwright 会自动启动 Vite 并导入仓库内的原创示例，无需启动后端或配置 API。测试会在编辑器中选择轨道、核对原创首轨两个小节的音符、休止与时值，下载并解析自包含 HTML/SVG，再离线打开确认无需网络资源。它也会实际调用 Chromium 打印、核对打印样式并生成 PDF；下载文件和 PDF 保存在 `frontend/test-results/`。系统打印对话框和实体打印机不属于无界面测试范围。错误输入会验证重叠音符、不支持时值和非节拍线起点的中文位置提示阻止导出，切换到有效轨道后可恢复。

也可运行精简的命令行冒烟检查，逐小节核对总拍数与记谱要素，并实际导出自包含 HTML、SVG，检查页面声明与 SVG 结构：

```sh
python3 scripts/smoke_numbered_score.py
```

逐小节的音符与时值核对表、命令行 HTML/SVG 示例见[简谱原创示例说明](examples/numbered_score/README.md)。

### 和弦谱

在工具栏打开“和弦谱”，创建主歌、副歌等段落，编辑歌词并将和弦标记放到对应位置。A4 预览支持长谱分页，可下载 PDF 或 ChordPro。和弦谱会随作品保存在当前浏览器中；“导入作品和弦”会创建不带歌词的草稿，不会覆盖编曲。示例：[examples/chord_sheets/after_the_rain.cho](examples/chord_sheets/after_the_rain.cho)。

### 鼓组伴奏

导入 MIDI 旋律，或打开 [原创鼓组示例](examples/drum_accompaniment/original_melody.mid)。示例为八小节、104 BPM；当前鼓组生成功能面向全曲 4/4 拍作品。

在“鼓组伴奏”面板选择流行、摇滚或轻节奏，设置起止小节、力度和音量，再试听所选小节。流行节奏使用稳定底鼓与八分镲，摇滚节奏加入切分底鼓与 Crash 镲，轻节奏采用边击与四分镲。满意后点击“加入作品”；重新生成会更新带有本功能标记的鼓轨。鼓轨可以在“逐轨混音”中单独静音、独奏或调节音量。

导出 MIDI 会保留原曲并加入标准 MIDI 第 10 通道鼓轨；导出 WAV 会采用当前混音。浏览器使用 Web Audio 实时合成本项目的原创鼓声，不需要外部音源。内置鼓声音色、合成实现、八小节旋律和三种节奏采用项目 MIT 许可。详见[鼓组示例与说明](examples/drum_accompaniment/)和[第三方许可](THIRD_PARTY_NOTICES.md)。外部 MIDI 播放器需要 GM 兼容鼓组音色；可选的服务端 FluidSynth 渲染需要自行提供 GM 兼容 `.sf2` 文件。

运行鼓组命令行示例，在第 2 至第 7 小节添加摇滚鼓点并导出工程与 MIDI：

```sh
mkdir -p .tmp/drum-accompaniment-examples
python3 -m music_composer_agent drum-accompaniment examples/drum_accompaniment/original_melody.mid \
  --pattern rock --bpm 108 --intensity 100 --volume 0.8 \
  --start-bar 2 --end-bar 7 \
  --project-out .tmp/drum-accompaniment-examples/after-rain-rock.drum.json \
  --midi-out .tmp/drum-accompaniment-examples/after-rain-rock.mid
```

`--pattern` 还支持 `pop`（流行）和 `light`（轻节奏）。命令行烟测会检查三种鼓型、小节范围、鼓轨替换、工程重新打开和 MIDI 内容：

```sh
python3 scripts/smoke_drum_accompaniment.py
```

浏览器端到端烟测会启动真实工作站，检查试听、改速、轨道保留、混音以及 MIDI/WAV 导出。首次运行先安装 Playwright Chromium：

```sh
cd frontend
npm run e2e:install
npm run test:e2e -- e2e/drum-accompaniment.spec.mjs
```

### 歌曲段落标记、试听与 MIDI 导出

打开或导入作品后，在“歌曲段落标记”面板填写段落名称和起止小节，再点击“添加段落”。小节编号从 1 开始，起止小节都包含在段落中；添加后可重命名、调整范围或删除标记。点击段落名称可跳到起始位置，“试听”会单独播放该段落；“MIDI”会下载仅包含该段落的独立 MIDI 文件。段落边界上的长音会截在段落范围内，不会延伸到段落之外。导出段落不会修改当前作品；“导出段落清单”可另存标记名称与小节范围。点击“保存作品”后，标记会随作品保存在当前浏览器中；导出的 `.music.json` 文件也会包含标记。

如果所选段落范围内没有音符，点击“MIDI”会显示“所选段落没有可导出的音符。”且不会下载文件；无效范围或导出失败也会显示错误提示，不会修改原作品。运行真实工作站段落 MIDI 导出烟测，可验证下载文件的可读性、音符范围、速度、拍号、轨道与乐器信息，以及导出前后作品未改变：

```sh
python scripts/smoke_section_midi_export.py
```

烟测需要 Python 3.10+、Node.js/npm 和 Playwright 可用的 Chromium；可通过 `PLAYWRIGHT_BROWSERS_PATH` 指定已有浏览器缓存（例如 `~/.cache/ms-playwright`）。脚本不会下载浏览器；前端依赖和烟测产物会放在临时目录中。

运行真实工作站的 Chromium 冒烟测试，检查段落标记的添加、编辑、保存与恢复、清单导出和 JSON 导出：

```sh
cd frontend
npm ci
npm run e2e:install
npm run test:e2e -- e2e/song-section-markers.spec.mjs
```

### 选中段落移调

先在“歌曲段落标记”面板添加段落，再从列表中选择要处理的段落。“段落移调”区会显示段落名称、范围和当前半音偏移。输入 1–12 的整数半音数，点击“试听降低预览”或“试听升高预览”进行比较；点击“试听原段”可回听原段。随后点击“生成降低候选”或“生成升高候选”，工作站会生成并试听对应候选；生成和试听都不会修改编辑器中的乐谱。

候选卡片显示段落和半音变化。满意后点击“确认并保存为新版本”将候选保存为独立版本；点击“丢弃候选”则放弃它。若原乐谱在候选生成后发生变化，候选会标记为过期，确认按钮不可用，需先丢弃再重新生成。段落范围按音符起音计算，包含起点、不包含终点；移调只影响范围内的非鼓音符音高，节奏、时值、力度和鼓轨保持不变。若任何目标音高超出 MIDI 0–127，界面会提示越界音符并拒绝生成候选，不会截断音符或部分修改乐谱。保存的新版本可从版本树恢复到编辑器后继续编辑或导出 MIDI。

真实浏览器烟测会启动本地工作站，试听原段和移调候选，验证确认前编辑器乐谱不变，并检查候选另存为新版本、版本及 MIDI 导出结果；还会检查段落外音符与鼓轨未变，以及越界时的提示和拒绝行为。首次可用 `--bootstrap` 安装缺失的前端依赖，`--artifacts-dir` 指定日志、下载、trace 与证据的保存目录：

```sh
python3 scripts/smoke_section_transpose.py --bootstrap --artifacts-dir "$(mktemp -d)"
```

移调、恢复及草稿持久化逻辑的前端单元测试命令如下：

```sh
npm test --prefix frontend -- src/test/daw/sectionTranspose.test.ts src/test/daw/drafts.test.ts
```

### MIDI 练习片段

在工作站打开 [原创多轨示例《雨天散步》](examples/range_transpose/after-rain.mid)，点击顶部“练习选段”打开面板，选择起止小节和要练习的轨道。小节编号从 1 开始，起始和结束小节都包含在选段内；两者须为作品范围内的整数，结束小节不能早于起始小节。轨道复选框列出作品中的源轨道，可勾选一条或多条有音符的轨道；没有音符的轨道不可选。若只需导出一次所选段落，将“重复次数”设为 `1`、“间隔小节”设为 `0`，然后点击“试听练习 MIDI”预听，或点击“导出练习 MIDI”下载独立 MIDI 文件。面板会显示预计练习长度；无效小节范围会显示中文提示“请输入作品范围内的有效小节。”，所选轨道在该范围内没有音符时会提示“所选轨道在该范围内没有音符，请调整范围或轨道。”并禁用试听和导出。各轨道与每小节音符见[练习片段示例说明](examples/practice_excerpt/README.md)。

示例 MIDI 为 4/4 拍、96 BPM，包含旋律、和弦铺底和轻节奏鼓轨。选择第 2–3 小节和“雨天散步 - 旋律”轨，设置重复 4 次、间隔 1 小节，可练习 `G4 E4 D4 C5 | C4 E4 G4 A4`。每轮两小节，三处轮间休息各一小节，预计总长为 11 小节。导出会保留所选轨道音符的音高、力度、相对时序及时值，以及作品的速度、拍号和轨道音色；起止边界上的长音会截在选段内，因此不会延伸进下一轮。导出只生成新文件，不会改动源作品。

命令行也可导出相同片段，参数说明与示例见下方“命令行工具”中的“MIDI 练习片段”。

浏览器烟测会在真实工作站载入 [两小节旋律示例](examples/piano_roll/short-melody.mid)，选择一条轨道并截取两小节，设重复 4 次和一小节间隔，再试听、导出、重新导入并检查 MIDI 内容及原作品未变：

```sh
cd frontend
npm run test:e2e -- e2e/piano-roll.spec.mjs --grep '截取两小节练习四次'
```

### 和弦伴奏与伴奏乐队

#### 用 MIDI 快速生成和弦伴奏

首次试用可从仓库根目录启动本地工作站（需要 Node.js 22.12 或更高版本）：

```sh
cd frontend && npm ci && npm run dev
```

打开 <http://localhost:3000/#/workstation>，点击“导入 MIDI”并选择 [四小节旋律示例](examples/piano_roll/short-melody.mid)。在检测到的轨道中选中命名旋律轨，点击“在工作站中编辑选中轨道”；载入后，在左侧音轨列表中点击该旋律轨旁的“和弦伴奏”按钮。

在“和弦伴奏”面板选择 C 大调、C3 附近音区和“柱式和弦”，按小节填写 `C`、`Am`、`F`、`G`，再点击“生成并试听”。满意后点击顶部“导出 MIDI”，下载的文件会保留导入的 MIDI 轨道并加入“钢琴和弦伴奏”轨。导入、生成、试听和导出都在浏览器本地完成，无需 API 密钥、后端服务或外部音源。

若想从仓库根目录直接生成可试听的 WAV 和可编辑的多轨 MIDI，可用以下伴奏乐队命令。需要 Python 3.10+ 和 `ffplay`（随 FFmpeg 提供）；不需要安装 Python 第三方依赖、API 密钥或 SoundFont：

```sh
python3 -m music_composer_agent.backing_band arrange examples/melody.mid \
  --chords "C Am F G" --style pop --out ./first-arrangement
ffplay -nodisp -autoexit ./first-arrangement.wav
```

输出为 `first-arrangement.mid` 和 `first-arrangement.wav`。MIDI 保留原旋律并加入贝斯、和弦与鼓轨；WAV 为本地程序合成。若只需要钢琴和弦伴奏轨，下面的“命令行工具”示例可导出 MIDI，但不生成 WAV。

#### 为旋律推荐和弦

若作品已有歌曲段落标记，可在“歌曲段落标记”面板点击目标段落的名称或小节范围；“和弦建议”面板会自动同步该段落的起始和结束小节，也可手动调整范围。试听建议不会修改作品；点击“放弃建议”可结束试听并取消当前方案的选择。只有点击“应用为伴奏轨”才会将和弦写入作品，之后可按常规流程保存。

在工作站打开[原创四小节示例《雨后小径》](examples/track_mix/after-rain.music.json)，按以下步骤生成和弦伴奏：

1. 在“和弦建议”面板选择“旋律一 · 雨滴”轨。示例调性会自动选为 C 大调；作品调性不在支持列表中时，请在面板中选择合适的调性。
2. 本例未带歌曲段落标记，手动设置起始和结束小节为第 1 至第 4 小节。其他作品若已有段落标记，可点击目标段落名称或范围自动同步小节范围。小节编号从 1 开始，首尾都包含在范围内。
3. 点击“生成和弦建议”，查看按旋律匹配度排序的四种和弦走向并选中一组。点击“试听建议”可试听所选旋律和建议伴奏在指定范围内的效果；试听不会修改作品。如不采用该方案，点击“放弃建议”结束试听并取消当前方案的选择。
4. 选择柱式或分解节奏以及 C2–C5 伴奏音区，再点击“应用为伴奏轨”。和弦会写入可编辑的独立钢琴轨，可以在钢琴卷帘中继续编辑，也可在逐轨混音中单独调节音量或静音。再次应用方案会替换这条伴奏轨；若要撤销应用，点击工作站顶部的“撤销”。
5. 点击工作站顶部的“保存作品”，将修改保存到当前浏览器。之后点击“重新打开作品”，即可恢复已保存的伴奏轨。
6. 若要另存一个命名版本，在“独立草稿”中输入名称并点击“另存为草稿”。草稿与“保存作品”分开存储；之后可在草稿列表点击“重新打开”恢复该草稿。
7. 点击顶部“导出 MIDI”下载包含伴奏轨的完整作品。若只需伴奏，可使用“导出伴奏 MIDI”。

建议会结合所选旋律轨在指定小节内的音符与调性生成候选。保存伴奏后原旋律及其他轨道的音符保持不变。整个流程在浏览器本地运行，不需要后端服务或 API 密钥。

运行真实浏览器冒烟测试，检查生成候选、试听、保存并重新打开作品后伴奏轨仍存在，以及原旋律保持不变：

```sh
cd frontend
npm run e2e:install
npm run test:e2e -- e2e/chord-suggestions.spec.mjs
```

也可从仓库根目录运行端到端烟测；它会启动本地工作站，检查试听不改动作品、应用后可撤销与重做，并解析导出的 MIDI 确认伴奏轨存在：

```sh
python scripts/smoke_chord_progression_preview.py
```

也可从命令行查看候选，并将选中的方案写入新的多轨 MIDI；轨道编号从 1 开始，示例中的旋律轨编号为 2：

```sh
python3 -m music_composer_agent chord-suggestions examples/range_transpose/after-rain.mid \
  --key "C major" --track 2 --start-bar 1 --end-bar 4 --choice 2 \
  --style broken --out ./after-rain-with-chords.mid
```

#### 从旋律轨道生成和弦伴奏

可打开仓库原创作品[《雨后小径》](examples/track_mix/after-rain.music.json)试用。它是 C 大调、4/4 拍、92 BPM 的四小节作品，包含两条旋律和一条低音；主旋律“旋律一 · 雨滴”依次为 `C5 E5 G5 | E5 D5 C5 | A4 C5 E5 | D5 B4 C5`，竖线表示小节分界。

1. 在工作站顶部点击“打开作品”，选择 `examples/track_mix/after-rain.music.json`。
2. 在钢琴卷帘左侧找到“旋律一 · 雨滴”，点击轨道旁的“和弦伴奏”按钮；工作站会选中这条旋律并显示“和弦伴奏”面板。
3. 选择“D 大调”、`D4` 附近音区和“柱式和弦”，再按小节填写 `D`、`A`、`Bm`、`G`。留空表示该小节休止；本例每小节一个和弦。这里选择的调性只用于新生成的伴奏，不会移调原有旋律。
4. 点击“生成并试听”，即可听到新建的“钢琴和弦伴奏”轨与旋律及作品其他轨道共同播放。使用顶部播放控件中的“完整合奏”和“仅伴奏”切换试听范围；“仅伴奏”会静音所有旋律角色轨道，并保留低音等其他伴奏轨。两种模式只改变试听用的静音覆盖，不会改变调性、速度、音符或伴奏节奏型。
5. 将节奏型切换为“分解和弦”，把第 4 小节改为 `Dm`，再点击“重新生成轨道”，即可更新现有伴奏而不增加重复轨。柱式和分解伴奏都可分别切换“完整合奏”与“仅伴奏”试听；清空任一小节则表示该小节休止。
6. 点击“导出伴奏 MIDI”下载原有低音与新生成的和弦伴奏；它会排除所有 `role=melody` 轨道，并保留低音及其他非旋律伴奏轨。文件另有一条不含音符的标题与速度、拍号信息轨。若作品没有任何可导出的非旋律音轨，工作站会提示“作品中没有可导出的伴奏音轨。”试听模式不会改变导出的轨道范围；若要连同旋律导出完整作品，可使用顶部“导出 MIDI”。
7. 点击顶部“保存作品”，再点击“重新打开作品”，确认生成的伴奏轨仍在作品中。和弦设置、节奏型及编辑后的伴奏音符都会随作品保存；选中伴奏轨后，也可在钢琴卷帘中继续编辑，或点击“删除和弦伴奏轨”移除整条轨道。

完整操作步骤见[和弦伴奏示例说明](examples/chord_accompaniment/README.md)。

从干净环境运行端到端烟测，需要 Python 3.10 或更高版本（含 `venv`）、Node.js 22.12 或更高版本及 npm。以下为 Linux 或 macOS 的终端命令，均从仓库根目录执行；Linux 首次安装 Chromium 时，`--with-deps` 还会安装浏览器所需的系统库，可能需要管理员权限：

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
npm --prefix frontend ci
npm --prefix frontend run e2e:install -- --with-deps
export TMPDIR="$(mktemp -d)"
python scripts/smoke_accompaniment_solo.py
```

烟测在真实 Chromium 工作站中打开《雨后小径》，以 D 大调生成 `D`、`A`、`Bm`、`G` 柱式伴奏，再将第 4 小节改为 `Dm` 并生成分解伴奏；两种模式都会切换“完整合奏”与“仅伴奏”试听。随后编辑伴奏音符、保存并重新打开作品，再检查两次伴奏 MIDI 下载和一次完整作品 MIDI 下载。它会核对音符的音高、起始时间、时值、速度、拍号，以及原旋律和原有低音是否保持不变，并检查无伴奏时的提示。下载文件、验证摘要 `summary.json`、浏览器日志和失败追踪均保留在 `$TMPDIR/accompaniment-solo-smoke-*/`，不必把生成文件写进仓库。“仅伴奏”只在试听时静音所有旋律角色轨道，保留低音等其他非旋律轨道，不会改变作品设置或导出轨道范围；若要只听钢琴和弦轨，可另用逐轨“独奏”。脱敏真实入口核查记录见 [docs/evidence/accompaniment-solo-smoke.json](docs/evidence/accompaniment-solo-smoke.json) 和 [docs/evidence/accompaniment-solo-smoke.log](docs/evidence/accompaniment-solo-smoke.log)。

也可以从命令行生成和弦轨：

```sh
python -m music_composer_agent.chord_accompaniment examples/melody.mid \
  --chords "C Am F G" --style broken --out "$TMPDIR/melody-with-chords.mid"
```

#### 伴奏乐队

“添加伴奏乐队”可以为每个 4/4 小节输入一个和弦，选择流行、摇滚或摇摆风格，生成独立的贝斯、和弦和鼓轨，并试听或下载多轨 MIDI 和程序合成 WAV。详细说明见[伴奏乐队文档](music_composer_agent/backing_band/README.md)。

### 逐轨混音与 WAV/MP3 导出

“逐轨混音”面板可分别调节音量、静音或独奏，播放时立即应用设置。混音状态与乐谱分开保存在当前浏览器，重新打开作品后仍可恢复。编辑器顶部点击“导出音频”，设置文件名并选择 WAV 或 MP3，即可生成混合音频。导出范围可设为“全部作品”或“当前循环区间”，也可选择“指定时间范围”并填写起止时间。生成后可在对话框中直接试听，再下载文件。点击“分别导出全部轨道”还可按同一格式与范围批量生成各轨道音频，文件名会包含轨道名称。生成结果详情提供“导出 WAV”和“导出 MP3”入口，会将对应作品载入工作站并打开导出对话框。导出使用作品当前速度、乐器与逐轨混音设置，不会覆盖作品数据或 MIDI 文件。

使用逐轨导出时，先在工作站打开或导入多轨作品，再按以下步骤操作：

1. 点击编辑器顶部的“导出音频”。
2. 设置文件名和 WAV 或 MP3 格式。选择“全部作品”可导出整首；也可选择“当前循环区间”导出当前小节片段，或选择“指定时间范围”并填写起止时间。
3. 点击导出并使用弹出的播放器试听；满意后下载。若要分轨混音，点击“分别导出全部轨道”，即可按选定格式与范围生成独立音轨。
4. 分轨文件名包含作品名和轨道名，可直接导入数字音频工作站进行混音。

可导入原创多轨 MIDI 示例 [《雨天散步》](examples/range_transpose/after-rain.mid)，将旋律、和弦铺底和鼓点分别导出为 WAV 或 MP3。轨道同名时文件名会附加轨道序号以避免冲突。

在作品详情点击“导出 WAV”后，可选择导出全曲或按秒指定起止范围，并设置是否包含可用伴奏轨。生成完成后，详情页会提供音频试听和 WAV 下载。这样分享时只需发送 WAV，收听者可用普通播放器播放，不必另行配置 MIDI 音源。可用原创多轨示例 [《雨后小径》](examples/track_mix/after-rain.music.json)检查旋律、节拍和和弦伴奏的渲染效果。

运行真实 Chromium 冒烟测试，可检查作品详情载入原创示例、伴奏轨渲染、范围时长、WAV 试听与下载：

```sh
cd frontend
npm ci
npm run e2e:install
npm run test:e2e -- e2e/audio-preview-export.spec.mjs
```

音频由浏览器在本地合成，不依赖 SoundFont、采样数据集或后端服务。WAV 为 22.05 kHz、16 位单声道 PCM；支持钢琴、电钢琴、合成弦乐、合成贝斯和电子打击声。可打开原创三轨示例 [examples/track_mix/after-rain.music.json](examples/track_mix/after-rain.music.json)，试听旋律与伴奏，再分别导出完整混音及单独轨道；示例和试听文件说明见 [examples/track_mix](examples/track_mix/)。

可用真实 Chromium 工作站对示例进行试听，并检查 WAV、MP3 下载与 FFprobe 音频信息（需安装 FFmpeg/FFprobe）：

```sh
cd frontend
npm ci
npm run e2e:install
npm run test:e2e -- e2e/track-mix.spec.mjs
```

## 更多功能

- 离线生成可复现的原创编曲，并提供乐理分析。
- 多轨钢琴卷帘、节奏录入、旋律变奏和版本对比。
- 按小节生成可编辑的钢琴和弦伴奏，以及流行、摇滚、摇摆伴奏乐队。
- 导出 MIDI、WAV、MusicXML、SVG、ChordPro 和 PDF。
- 可选 Spring Boot API，提供 SQLite 历史记录、文件上传和 AI 编曲调度。

离线生成器包含古典钢琴奏鸣曲、Lo-Fi Hip-Hop、爵士 II–V–I 摇摆、日系流行、Synthwave 和电影弦乐风格。乐理报告可检查调内音、小节时值、和弦进行、音域及声部进行。

## 项目组成

| 部分 | 职责 |
| --- | --- |
| [Python 编曲引擎](agent/) | 离线编曲、乐理评分、MIDI、确定性修订和 SHA-256 证据 |
| [React 浏览器工作站](frontend/) | 多轨钢琴卷帘、Web Audio 合成、作品管理与导出 |
| [Spring Boot 服务](backend/) | 可选 API、SQLite 历史记录、上传和 AI 编曲调度 |
| [MIDI 时间线库](music_backend/midi_timeline/) | 节拍、音符、量化与标准 MIDI 文件读写 |

## 命令行工具

### 速度倍率导出

需要制作慢练或加速版本时，可以用 `music-composer midi-export` 为已有的 `music.json`、`.mid` 或 `.midi` 文件设置速度倍率。导出只调整 MIDI 速度事件，保留音符的起止 tick、音高、力度、轨道和拍号，也不会修改源文件。`0.5` 表示半速，`1.25` 表示原速的 1.25 倍。

#### 安装

要求 Python 3.10 或更高版本。在仓库根目录创建并激活虚拟环境，再以可编辑方式安装项目：

```sh
export TEMPO_WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/music-practice-tempo.XXXXXX")"
python3 -m venv "$TEMPO_WORKDIR/.venv"
. "$TEMPO_WORKDIR/.venv/bin/activate"
python -m pip install -e .
```

#### 一键生成练习版本

下面的命令会从四小节原创三轨乐曲生成 0.75 倍速和 1.25 倍速两个文件，输出目录会自动创建：

```sh
TEMPO_OUTPUT="$TEMPO_WORKDIR/exports"
music-composer midi-export \
  examples/tempo_variants/tempo-variants.music.json \
  --tempo-ratio 0.75 \
  --out "$TEMPO_OUTPUT/tempo-variants-slow.mid"
music-composer midi-export \
  examples/tempo_variants/tempo-variants.music.json \
  --tempo-ratio 1.25 \
  --out "$TEMPO_OUTPUT/tempo-variants-fast.mid"
printf '练习版本目录：%s\n' "$TEMPO_OUTPUT"
```

#### CLI 用法

```sh
music-composer midi-export INPUT \
  --tempo-ratio RATIO \
  --out OUTPUT
```

- `INPUT` 支持 `music.json`、`.mid` 和 `.midi` 文件。
- `--tempo-ratio` 接受大于 `0` 的有限数字，省略时使用 `1.0` 原速。没有显式速度事件时以 120 BPM 为基准，倍率缩放后的速度必须在 MIDI 可表示范围内。
- `--out` 可省略。MIDI 输入默认写入输入目录的 `<原文件名主干>-tempo.mid`，`music.json` 输入默认按作品标题生成 `.mid` 文件。输出目录会自动创建，输出路径不能覆盖输入文件。

无效倍率（例如 `0`、负数或 `nan`）会提示“速度比例必须是大于 0 的有限数字”，并且不会生成输出文件。更多示例和一键生成三个速度版本的脚本见 `examples/tempo_variants/README.md`。

完成导出后，可以运行速度倍率烟测，核对真实 MIDI 的音符、事件 tick、速度和播放时长：

```sh
python3 -m pip install "mido>=1.3,<2"
python scripts/smoke_music_tempo_variants.py
```

### 安装依赖并导出已有整曲 MIDI

以下 Bash 命令均从仓库根目录执行。推荐用虚拟环境隔离 Python 依赖，并将环境和导出文件放在 `TMPDIR` 下，避免写入源码目录：

```sh
export TMPDIR="${TMPDIR:-/tmp}"
MUSIC_WORKDIR="$(mktemp -d "$TMPDIR/music-composer-midi.XXXXXX")"
python -m venv "$MUSIC_WORKDIR/.venv"
. "$MUSIC_WORKDIR/.venv/bin/activate"
python -m pip install -r agent/requirements-dev.txt
```

`agent/requirements-dev.txt` 包含项目声明的运行依赖、pytest 和 Ruff。首次安装依赖需要可访问软件源；以下已有作品的浏览和转换不调用模型，也不需要 API 密钥、后端服务或 SoundFont。

无需先生成新作品：在浏览器工作站点击“打开作品”，选择仓库已有的 [examples/track_mix/after-rain.music.json](examples/track_mix/after-rain.music.json)，即可浏览、编辑和试听《雨后小径》的完整多轨乐谱。在上述已激活虚拟环境的终端中执行：

```sh
python -m agent.gpt_music_pipeline.music_json_to_midi \
  examples/track_mix/after-rain.music.json "$MUSIC_WORKDIR/after-rain.mid"
```

命令将已有 JSON 乐谱的全部音轨写入真实的标准 MIDI 文件，并打印输出路径。随后在 DAW 中打开 `$MUSIC_WORKDIR/after-rain.mid` 即可继续编曲和试听；也可回到浏览器工作站，点击“导入 MIDI”打开该文件。转换过程在本机离线完成，不会上传乐谱。

### 离线编曲

在仓库根目录、已按前文安装依赖并激活虚拟环境的终端中，先创建临时工作目录，再生成一份固定随机种子的爵士编曲：

```sh
MUSIC_WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/music-composer-midi.XXXXXX")"
python -m agent.generators jazz --seed 42 --bars 4 --output "$MUSIC_WORKDIR/generated/jazz"
SCORE_PATH="$MUSIC_WORKDIR/generated/jazz.json"
```

生成器成功时不打印日志，会创建 `generated/jazz.json`、`generated/jazz.mid` 和 `generated/jazz.theory.json`；相同参数和种子会得到相同结果。先读取这次生成的乐谱，并确认三份产物都非空：

```sh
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
print("已生成：jazz.json、jazz.mid、jazz.theory.json（均非空）")
print(f"已读取：{score['title']}；风格={score['style']}；轨道={len(score['tracks'])}；音符={note_count}")
PY
```

将同一个 `SCORE_PATH` 交给项目已有的正式 MIDI 导出入口，不使用样例或另造的 JSON 替代：

```sh
python -m music_composer_agent midi-export \
  "$SCORE_PATH" \
  --out "$MUSIC_WORKDIR/exports/jazz.mid"
```

以上命令在 2026-12-20 本地验证的关键输出如下，临时目录以 `<工作目录>` 代替；生成、读取与导出命令的退出码均为 0：

```text
已生成：jazz.json、jazz.mid、jazz.theory.json（均非空）
已读取：Late Train Swing；风格=jazz；轨道=4；音符=124
已导出 MIDI 到 <工作目录>/exports/jazz.mid
```

前文生成的 `"$SCORE_PATH"` 也可以直接交给 `midi-export`。需要从已有 `music.json`、`.mid` 或 `.midi` 制作慢练、加速版本时，请参阅[速度倍率导出](#速度倍率导出)小节。速度练习只调整 MIDI 速度事件，移调请使用 `range-transpose --semitones`。

导出命令会自动创建目标目录。可将 `$MUSIC_WORKDIR/exports/jazz.mid` 导入 DAW 或浏览器工作站，继续编辑音符和轨道。可用生成风格为 `classical`、`lofi`、`jazz`、`jpop`、`synthwave` 和 `cinematic`。

运行以下端到端烟测可在临时目录实际生成乐曲、导出指定路径的 MIDI，并重新读取文件核对轨道和音符：

```sh
python scripts/smoke_generated_midi_export.py
```

CI 还会运行恢复烟测：通过正式离线生成器创建乐谱、生成器 MIDI 和乐理 JSON，先读取校验生成结果，再把同一路径交给 `python -m music_composer_agent midi-export` 正式入口，并回读比较两份 MIDI 的轨道、音符、速度、拍号、通道和音色等元数据：

```sh
python scripts/smoke_ci_ruff_recovery.py
```

成功时包含以下输出（4 条乐器轨；MIDI 另有 1 条元信息轨），不需要模型 API、浏览器或远端 CI 绿灯来代替文件核验：

```text
Read generated score: jazz.json; Late Train Swing; 4 tracks; 124 notes.
已导出 MIDI 到 <临时目录>/exports/jazz.mid
CI recovery smoke passed: generated score, theory, and MIDI; verified 4 tracks and 124 notes through the packaged MIDI export CLI.
```

### 旋律变奏

从格式 0 或格式 1 的标准 MIDI 文件生成旋律变奏，不调用云端模型：

```sh
python3 -m music_composer_agent.melody_variations examples/original-melody.mid --output melody-variations
```

输出目录包含原始 `original.mid`、三个 MIDI 变奏和记录音高、节奏变化的 `manifest.json`。可用 `--track N` 选择从零开始编号的输入轨道。

### MIDI 练习片段

从原创多轨示例中截取第 2–3 小节的旋律轨，重复四次并在每轮之间留一小节：

```sh
music-composer practice-excerpt examples/range_transpose/after-rain.mid \
  --start-bar 2 --end-bar 3 --track 1 --repeat 4 --rest-bars 1 \
  --output .tmp/practice-excerpt/after-rain-bars-2-3.mid
```

`--start-bar` 和 `--end-bar` 是从 1 开始编号的包含式范围，结束小节也会截入；结束小节不能早于起始小节。必须至少指定一次 `--track`，轨道编号从 0 开始；重复指定该参数可选择多个轨道。`--repeat` 设置重复次数（默认 `4`），`--rest-bars` 设置轮间休息小节数（默认 `0`）。必填的 `--output`（也可写作 `--out`）指定独立 MIDI 文件路径，不能覆盖输入文件；输出只编排所选轨道，并保留对应的全局速度、拍号和调性信息。

运行合成 MIDI 冒烟测试，验证练习循环命令：

```sh
python scripts/smoke_music_practice_loop.py
```

### 多轨作品 MusicXML 导出

`music-composer export-musicxml` 读取工作站顶部“导出 JSON”下载的 `.music.json` 作品，将各轨道导出为 MusicXML 乐谱。生成文件可交给 MuseScore 等支持 MusicXML 的制谱软件继续编辑、排版与打印。

先按快速开始安装 Python 命令行，在仓库根目录、已激活的虚拟环境中运行以下命令。

```sh
music-composer export-musicxml "examples/musicxml_export/纸上回声.music.json" \
  --out ".tmp/musicxml-export/纸上回声.musicxml"
```

也可将输入路径换成自己从工作站导出的作品。

```sh
music-composer export-musicxml "我的作品.music.json" --out "我的作品.musicxml"
```

| 参数 | 用法 |
| --- | --- |
| `INPUT.music.json` | 必填，UTF-8 编码的作品 JSON 文件 |
| `--out FILE.musicxml` | 输出文件路径，省略时在当前目录按作品标题生成 `.musicxml` 文件名 |
| `--help` | 查看简体中文帮助 |

同一虚拟环境中也可以通过 `python3 -m music_composer_agent export-musicxml` 调用此入口。样例与检查命令见[原创 MusicXML 示例](examples/musicxml_export/)。

### 总谱导出

安装本地命令后，可将 MIDI 旋律导出为包含和弦、速度、拍号、调性与段落标记的 MusicXML 或 SVG：

```sh
python3 -m pip install -e .
music-composer export-leadsheet examples/melody.mid --format musicxml --out melody.musicxml --key "C major" --section 1=主歌 --section 3=桥段
music-composer export-leadsheet examples/melody.mid --format svg --out melody.svg --composer "作曲者"
```

`--track N` 选择旋律轨道；`--quantize` 支持每拍 4、8、16 或 32 个细分。工作站的“总谱”面板也可预览并导出相同格式。运行 `sh scripts/smoke-leadsheet.sh` 可检查示例导入与导出。

### 和弦谱与伴奏乐队

将 ChordPro 排练谱转为 PDF，或根据和弦进行创建无歌词草稿：

```sh
python3 -m music_composer_agent chord-sheets convert examples/chord_sheets/after_the_rain.cho --format pdf --out after-the-rain.pdf
python3 -m music_composer_agent chord-sheets draft --title "雨后" --key G --tempo 92 --chords "G D Em C" --out draft.chopro
```

ChordPro 模块也提供 `parse_chordpro`、`to_chordpro` 和 `to_pdf` 函数。运行 `python3 scripts/smoke-chord-sheets.py` 可检查编辑、重新打开、PDF/ChordPro 导出及往返转换。

每个和弦对应一个 4/4 小节，生成包含原旋律、贝斯、和弦与鼓的 MIDI，以及程序合成 WAV：

```sh
python3 -m music_composer_agent.backing_band arrange examples/melody.mid \
  --chords "C Am F G" --style pop --bpm 100 --volume 0.8 --out ./song
```

`--style` 支持 `pop`、`rock` 和 `swing`。运行 `python3 scripts/smoke-backing-band.py` 可检查三种风格；WAV 可用 `ffplay` 播放。

### 导出 WAV 或 MP3 音频

可将 `music.json` 作品导出为 WAV 或 MP3。默认导出完整作品并包含伴奏轨；也可指定从作品起点计算的秒数范围。下例分别导出完整 MP3 和 0–8 秒的 WAV 片段：

```sh
python3 -m music_composer_agent audio-export examples/track_mix/after-rain.music.json \
  --format mp3 --filename after-rain.mp3
python3 -m music_composer_agent audio-export examples/track_mix/after-rain.music.json \
  --format wav --range loop --start 0 --end 8 --out after-rain-intro.wav
```

`--out` 和 `--filename` 可互换；`--range loop` 需要同时提供 `--start` 与 `--end`，两者单位都是秒，区间从作品开头起算。可用 `--no-accompaniment` 排除和弦、低音或鼓组等伴奏轨。命令行导出 MP3 需要安装支持 `libmp3lame` 的 FFmpeg；WAV 和 MP3 文件可用常见播放器试听。

查看命令行帮助：

```sh
python3 -m music_composer_agent --help
```

## 运行完整服务

如需启动包含 API 的完整服务，在仓库根目录运行：

```sh
docker compose up --build --wait
```

然后打开 <http://localhost:8080/>。SQLite 数据、上传文件和生成结果保存在 Docker 数据卷中。设置 `MUSIC_API_KEY`、`MUSIC_MODEL` 和兼容服务商需要的 `MUSIC_API_BASE_URL` 可启用 AI 服务。服务端 MIDI 转 WAV 需要 GM SoundFont；使用 Compose 时可只读挂载 `.sf2` 文件，并设置 `MUSIC_PLATFORM_PIPELINE_SOUNDFONT_PATH`。浏览器试听不依赖这些配置。更多信息见[后端 API 说明](backend/API.md)和 [SoundFont 配置](agent/soundfonts/README.md)。

停止服务并清理容器、网络及数据卷：

```sh
docker compose down --remove-orphans -v
```

## 检查与测试

CI 使用 Python 3.12、Java 17 和 Node.js 22。以下命令与仓库 GitHub Actions 工作流中的检查一致：

```sh
python -m pip install -r agent/requirements-dev.txt
python -m pytest agent music_composer_agent
ruff check agent music_composer_agent
python scripts/smoke_generated_midi_export.py
python scripts/smoke_ci_ruff_recovery.py
(cd backend && mvn test)
(cd frontend && npm ci && npm test && npm run build && VITE_DEFAULT_WORKSTATION=true npm run build)
```

检查通过后，CI 会为 `main` 分支将浏览器工作站部署到 GitHub Pages。鼓组和和弦伴奏的浏览器端到端烟测命令见前文。

### 本轮 Ruff 恢复的修复边界

2026-12-20 使用本机 Ruff 0.12.12，在原失败提交 `e8a7802f950c19ec258a8ebe38402143ccb10db7` 的真实源码上执行 `ruff check agent music_composer_agent`，退出码为 1，首条违规为：

```text
UP038 Use `X | Y` in `isinstance` call instead of `(X, Y)`
   --> agent/gpt_music_pipeline/revision_plan.py:707:43
```

根因是 `agent/.ruff.toml` 已启用 `UP` 规则并以 Python 3.12 为目标，但数值判断仍使用 `isinstance(value, (int, float))`。对应修复是改为 `isinstance(value, int | float)`；`validate_music_json.py:167:39` 的同类违规也作相同修复，布尔值排除与有限数检查不变。这两行在本轮基线 `9b0da31` 中就已修复，可用 `git diff e8a7802 9b0da31 -- agent/gpt_music_pipeline/revision_plan.py agent/gpt_music_pipeline/validate_music_json.py` 直接复查，并非本轮四文件差异中新造的业务改动。原云端完整日志与 Ruff 版本仍未取得，因此以上是**本地历史源码复现的首条诊断**，不能冒称原云端首条错误。

`pyproject.toml` 的唯一新增行是 `addopts = ["--import-mode=importlib"]`，位于 `[tool.pytest.ini_options]` 下，用于避免多个目录中的 `tests/test_core.py` 被 pytest 作为同名模块导入。它不是 Ruff 修复，也没有新增 Ruff 配置、降低规则、增加忽略或排除目录；工作流的 `ruff check agent music_composer_agent` 及 `agent/.ruff.toml` 均未改变。

四个交付文件的实际完整差异可用以下命令复查（以本轮任务前的 `9b0da31` 为基线，包含上一轮提交和本轮补证）：

```sh
git diff 9b0da31 HEAD -- .github/workflows/ci.yml README.md pyproject.toml scripts/smoke_ci_ruff_recovery.py
```

本轮的[完整四文件补丁、生成读取导出记录与本地 CI 结果](evidence/ci-ruff-recovery-round2/README.md)独立归档；下方 2026-12-14 的旧证据包不代表本轮执行结果。

### Ruff 与整曲 MIDI 本地核验

在仓库根目录运行以下一键检查，无需预先手动安装 Python 依赖：

```sh
bash scripts/smoke_ruff_midi_recovery.sh
```

脚本会创建隔离虚拟环境，使用 `python -m pip install -r agent/requirements-dev.txt` 安装声明依赖，执行 Ruff 检查，再将已有的 `examples/track_mix/after-rain.music.json` 转为整曲 MIDI，并重新读取导出文件进行核验。虚拟环境和 MIDI 产物位于 `${TMPDIR:-/tmp}` 下，实际路径由脚本打印；如需指定存放位置，可在运行前设置 `TMPDIR`。可将打印出的 `.mid` 路径交给 DAW 打开，核对完整作品。脚本结果仅代表本次本地核验。

2026-12-14 的完整本地 CI 日志、Ruff 分版本复现、实际 MIDI 文件及中文步骤差异见[核验证据包](evidence/ci-ruff-midi-recovery/README.md)。其中单独说明了原失败云端日志因访问限制尚未取得，不能用本地复现冒充原运行日志。

## 许可

项目代码采用 [MIT 许可](LICENSE)。打包的第三方组件适用各自许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)。

## 移调后 MIDI 导出恢复验证

在工作站的“音轨移调与对比试听”面板，选择当前有音高轨道，或选择“全部有音高轨道（鼓轨保持不变）”，再按半音升降。鼓轨不会参与移调。若移调会让任何音符超出 MIDI 音高 0–127，面板会列出越界音符，并阻止试听移调版、另存为独立版本和导出移调 MIDI，不会截断音符。

要导出未移调的乐谱，点击“恢复原音高”将移调量归零，再点击“导出移调 MIDI”。下载文件会保留原有音高、节奏、力度、速度及轨道元数据；只有当前选择的有音高轨道会按非零移调量改变音高，其他轨道和鼓轨保持不变。

本节的浏览器烟测会从正式工作站页面导入示例 MIDI，分别执行升调、降调、恢复原音高和越界操作，再实际下载 MIDI 文件。脚本会独立解析下载文件，逐轨逐音符核对音高、起始时间、时值、力度、速度、轨道名称、程序、通道、鼓轨以及相关拍号等元数据；它不会直接调用前端导出函数，也不会用音符数量或截图代替内容比对。

首次运行时，在仓库根目录安装前端依赖，然后执行烟测命令：

```sh
npm ci --prefix frontend
export TMPDIR="$(mktemp -d "${TMPDIR:-/tmp}/transpose-export-recovery.XXXXXX")"
python scripts/smoke_transpose_export_recovery.py
```

脚本会复用 `PLAYWRIGHT_BROWSERS_PATH` 指向的 Chromium 缓存，日志、脱敏后的 JSON 摘要和关键截图写入 `$TMPDIR`。若需先单独运行前端开发服务器，可执行 `npm run dev --prefix frontend`；烟测脚本会自行启动并在结束时停止临时服务器。

## 离线半音移调 CLI 示例

仓库提供一个离线命令，用于把标准 MIDI 全曲的非鼓轨升高或降低指定的半音数，并将结果保存为独立文件。处理在本机完成，不需要浏览器、API 密钥或音源。命令需要同时提供 `--semitones` 和 `--out`，输出路径不能覆盖输入文件。`0` 会生成保持原音高的副本。

[examples/transpose/transpose-demo.mid](examples/transpose/transpose-demo.mid) 是四小节原创三轨 MIDI 示例，采用格式 1 和每四分音符 480 tick。它包含旋律轨 `晴天小路·旋律`，音高范围为 C4–A4（MIDI 60–69），和弦轨 `晴天小路·和弦铺底`，音高范围为 F2–G3（MIDI 41–55），以及 MIDI 通道 10（零基通道 9）的鼓轨 `晴天小路·鼓组`。详细说明见 [examples/transpose/README.md](examples/transpose/README.md)。

另一个可复现的移调示例见 [examples/midi_transpose/README.md](examples/midi_transpose/README.md)；它沿用本节的命令语法和鼓轨保持规则。

从仓库根目录运行以下命令，可以重新生成示例并分别导出升高两个半音、降低三个半音和保持原音高的副本：

```sh
python examples/transpose/generate_example.py
mkdir -p build/transpose
python -m music_composer_agent range-transpose examples/transpose/transpose-demo.mid \
  --semitones +2 --out build/transpose/transpose-plus-2.mid
python -m music_composer_agent range-transpose examples/transpose/transpose-demo.mid \
  --semitones -3 --out build/transpose/transpose-minus-3.mid
python -m music_composer_agent range-transpose examples/transpose/transpose-demo.mid \
  --semitones 0 --out build/transpose/transpose-original-pitch.mid
```

导出结果保留轨道、音符时序、时值、力度、速度和拍号。原始文件中旋律轨和和弦轨的第一音分别是 C4（60）和 C3（48）。`+2` 版本的第一音为 D4（62）和 D3（50），`-3` 版本的第一音为 A3（57）和 A2（45），`0` 版本保留原始音高。全曲模式会移调所有非鼓轨，鼓轨中的通道 10 音符保持原音高。若任意结果超出 MIDI 音高 0 到 127，命令会失败并提示减小移调幅度，不会截断音符或覆盖输入文件。
