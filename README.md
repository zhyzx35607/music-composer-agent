# 音乐编曲智能体

音乐编曲智能体是一套开源的离线编曲引擎和浏览器音乐工作站。你可以载入旋律、编辑音符、生成伴奏、检查乐理，并将作品导出为标准 MIDI 或 `music_json`。浏览器使用 Web Audio 合成试听，不需要 API 密钥、服务端或 SoundFont。

[打开在线工作站](https://zhyzx35607.github.io/music-composer-agent/#/workstation)

## 快速开始

需要 Node.js 22 或更高版本。在仓库根目录运行：

```sh
cd frontend
npm ci
npm run dev
```

打开 <http://localhost:3000/#/workstation>。在工作站中载入 MIDI 旋律，在钢琴卷帘中选择声部并添加、移动、调整音长或删除音符；可以设置网格吸附、编辑力度、撤销和重做。使用“保存作品”和“重新打开”在当前浏览器中保存或恢复项目。MIDI 可用于其他音序器，`music_json` 可继续编辑或分析。示例目录 [examples/piano_roll](examples/piano_roll/) 包含原创旋律和 MIDI 往返检查。

### 按自己的音域试听移调

在工作站打开自写的四小节 MIDI 示例 [examples/piano_roll/short-melody.mid](examples/piano_roll/short-melody.mid)，在音域移调面板选择旋律轨并填写自己的舒适音域，例如 C4–G5。面板会显示该轨的最低音、最高音和落在目标音域之外的音符数，并列出能让整段旋律落入目标范围的半音偏移。若旋律跨度本身比目标音域宽，面板会说明整体移调无法完全解决，同时仍允许手动试听任意偏移。

使用工作站播放器分别试听原版和移调版。移调只改变所选旋律轨的音高，节奏、力度及轨道信息保持不变，鼓轨默认不移动。满意后可另存为新作品或导出 MIDI；原作品不会被覆盖。这个原创示例还包含伴奏轨和速度变化，适合在导出后重新导入，检查多轨与时间信息是否保留。更多示例信息见 [examples/piano_roll/README.md](examples/piano_roll/README.md)。

在工具栏打开“和弦谱”，可创建主歌、副歌等段落、编辑歌词，并将和弦标记放在歌词位置。A4 预览支持长谱分页，也可以下载 PDF 或 ChordPro 文件。和弦谱与作品一同保存在当前浏览器中。“导入作品和弦”会创建不带歌词的草稿，不会覆盖编曲。示例乐谱位于 [examples/chord_sheets/after_the_rain.cho](examples/chord_sheets/after_the_rain.cho)。

### 为现有旋律添加鼓组

1. 载入已有 MIDI 旋律，或打开示例目录的 `original_melody.mid`，这是一段八小节、104 BPM 的原创旋律。首版支持全曲 4/4 拍作品。
2. 在“鼓组伴奏”面板选择流行、摇滚或轻节奏，设置起止小节、力度与音量。小节从 1 开始，范围包含起止两端。流行使用稳定的底鼓与八分镲，摇滚增加切分底鼓与 Crash 镲，轻节奏使用边击与四分镲。
3. 点击“试听鼓型”，从所选起始小节一起播放旋律与鼓伴奏。鼓点跟随作品顶部的速度设置，调整作品 BPM 后可再次试听。
4. 满意后点击“加入作品”。后续点击“重新生成鼓轨”会更新带本功能标记的目标鼓轨。加入的鼓轨可在“逐轨混音”中单独静音、独奏或调节音量，并随“保存作品”一起恢复。
5. 点击“导出 MIDI”可获得包含原曲与标准 MIDI 第 10 通道鼓轨的文件。“导出 WAV”沿用当前混音，生成可直接播放的音频。

浏览器使用现有 Web Audio 合成器实时合成本项目原创鼓声，试听、混音和 WAV 导出均可离线完成。内置音色、合成实现、八小节旋律与三种节奏采用项目 MIT 许可。完整示例与操作说明见示例目录。[MIT 许可](LICENSE) · [鼓组示例](examples/drum_accompaniment/)

外部 MIDI 播放器需要 GM 兼容鼓组音色。浏览器内置音色已可直接使用，可选的服务端 FluidSynth 渲染则需要自行提供 GM 兼容 `.sf2` 文件。FluidSynth 软件采用 LGPL 许可，各 SoundFont 素材按其自身公开许可使用，详情见许可声明。[音源与第三方许可](THIRD_PARTY_NOTICES.md)

在仓库根目录运行以下烟测，检查三鼓型生成、指定范围、目标轨替换、工程重开与 MIDI 数据。

```sh
python3 scripts/smoke_drum_accompaniment.py
```

浏览器验收会启动真实工作站，检查流行与摇滚试听、改速同步、轨道保留、混音及 MIDI/WAV 导出。首次运行先在 `frontend` 中执行 `npm run e2e:install` 安装 Chromium，再运行以下命令。

```sh
cd frontend
npm run test:e2e -- e2e/drum-accompaniment.spec.mjs
```

也可以在仓库根目录用命令行为第 2–7 小节添加摇滚鼓点，并保存工程和多轨 MIDI。`--pattern` 还支持 `pop`（流行）与 `light`（轻节奏）。

```sh
mkdir -p .tmp/drum-accompaniment-examples
python3 -m music_composer_agent drum-accompaniment examples/drum_accompaniment/original_melody.mid \
  --pattern rock --bpm 108 --intensity 100 --volume 0.8 \
  --start-bar 2 --end-bar 7 \
  --project-out .tmp/drum-accompaniment-examples/after-rain-rock.drum.json \
  --midi-out .tmp/drum-accompaniment-examples/after-rain-rock.mid
```

### 按小节添加钢琴和弦

在工作站载入旋律后，使用“和弦伴奏”面板选择调性和 C2 至 C5 音区，并为每个小节填写 C、Am、F、G 等大三、小三或属七和弦。选择“柱式和弦”或“分解和弦”后点击“生成并试听”，伴奏会与原旋律和鼓轨按同一拍号、小节位置播放。伴奏会加入独立钢琴轨，可在钢琴卷帘中编辑音符、在“逐轨混音”中单独静音，修改和弦后重新生成也会更新该轨而不会留下副本。保存作品后，和弦设置、音符和静音状态均可在重新打开时恢复；“导出 MIDI”包含原轨和独立伴奏轨。

运行浏览器端到端烟测可亲自填写八小节 C、Am、F、G，试听两种节奏型，保存重开并用 MIDI 读取器检查轨道、音符时间及原旋律：

```sh
cd frontend
npm run test:e2e -- --grep "按小节生成柱式与分解和弦"
```

本地命令行也可为已有 MIDI 生成和弦轨：

```sh
python -m music_composer_agent.chord_accompaniment examples/melody.mid --chords "C Am F G" --style broken --out ./melody-with-chords.mid
```

附带的原创八小节示例为 [Afterglow 多轨 MIDI](examples/chord_accompaniment/afterglow.mid)，对应和弦进行是 C、Am、F、G 循环两次；生成方式与参数见[和弦伴奏模块说明](music_composer_agent/chord_accompaniment/README.md)。

工作站也支持“添加伴奏乐队”：为每个 4/4 小节输入一个和弦，选择流行、摇滚或摇摆风格，设置速度和音量，然后试听。该功能会生成独立的贝斯、和弦和鼓轨，并可下载多轨 MIDI 和程序合成 WAV。

### 逐轨混音与 WAV 试听

打开多轨作品后，在“逐轨混音”面板查看轨道名称，分别调节音量、静音或独奏，播放时会立即采用当前设置。点击“保存作品”会将混音设置与乐谱分开保存在当前浏览器中，原始音符、速度和 MIDI 内容保持不变，重新打开作品后设置仍会恢复。点击“导出 WAV”可下载与当前音量、静音和独奏状态一致的 22.05 kHz、16-bit 单声道 PCM 音频，收件人可直接用常见音频播放器试听。

工作站在浏览器本地合成 WAV，不依赖 SoundFont、专有音源或采样数据集。基础音色包括钢琴、电钢琴、合成弦乐、合成贝斯和电子打击声，使用轻量振荡器合成而非真实乐器采样。原创三轨示例和默认混音、低音静音试听文件见 [examples/track_mix](examples/track_mix/)。

## 功能

- 离线、可复现的原创编曲和乐理分析。
- 浏览器多轨钢琴卷帘、原生音频合成、版本对比和 MIDI 导出。
- 可调整并试听的流行、摇滚和轻节奏鼓组；首版支持 4/4 拍与小节范围选择，鼓轨可保存、混音和导出。
- 为已有旋律逐小节填写和弦，生成可编辑、可静音的柱式或分解钢琴伴奏轨。
- 自动伴奏、旋律变奏、节奏录入、和弦谱与总谱导出。
- 可选 Spring Boot API，支持 SQLite 历史记录、文件上传和 AI 编曲调度。

离线生成器提供古典钢琴奏鸣曲、Lo-Fi Hip-Hop、爵士 II–V–I 摇摆、日系流行、Synthwave 和电影弦乐风格。乐理报告会检查调内音、小节时值、和弦进行、音域及声部进行。

## 架构

| 部分 | 职责 |
| --- | --- |
| [Python 编曲引擎](agent/) | 离线编曲、乐理评分、MIDI、确定性修订和 SHA-256 证据 |
| [React 浏览器工作站](frontend/) | 多轨钢琴卷帘、Web Audio 合成、版本管理与导出 |
| [Spring Boot 服务](backend/) | 可选 API、SQLite 历史记录、上传和 AI 编曲调度 |
| [MIDI 时间线库](music_backend/midi_timeline/) | MIDI 节拍、音符、量化与标准 MIDI 文件读写 |

## 命令行

安装开发依赖并从仓库根目录生成一份原创爵士编曲：

```sh
python -m pip install -r agent/requirements-dev.txt
python -m agent.generators jazz --seed 42 --output agent/gpt_music_pipeline/outputs/demo
```

命令会写出 `demo.json`、`demo.mid` 和 `demo.theory.json`。相同参数和随机种子会得到可复现的编曲。可用风格：`classical`、`lofi`、`jazz`、`jpop`、`synthwave` 和 `cinematic`。

从格式 0 或格式 1 的标准 MIDI 文件生成旋律变奏，无需云端模型或额外依赖：

```sh
python -m music_composer_agent.melody_variations examples/original-melody.mid --output melody-variations
```

输出目录包含未改动的 `original.mid`、三个 MIDI 变奏和说明音高、节奏改动的 `manifest.json`。使用 `--track N` 选择从零开始编号的输入轨道。

将 MIDI 旋律导出为带和弦、速度、拍号、调性和段落标记的乐谱。安装本地命令后可生成 MusicXML 或可打印 SVG：

```sh
python -m pip install -e .
music-composer export-leadsheet examples/melody.mid --format musicxml --out melody.musicxml --key "C major" --section 1=Intro --section 3=Bridge
music-composer export-leadsheet examples/melody.mid --format svg --out melody.svg --composer "作曲者"
```

`--track N` 选择输入旋律轨道；`--quantize` 支持每拍 4、8、16 或 32 个细分。工作站的“总谱”面板可预览当前作品，并导出相同格式。可运行 `scripts/smoke-leadsheet.sh` 检查示例导入和两种导出。

将 ChordPro 排练谱转为 PDF，或根据和弦进行创建不带歌词的草稿：

```sh
python -m music_composer_agent chord-sheets convert examples/chord_sheets/after_the_rain.cho --format pdf --out after-the-rain.pdf
python -m music_composer_agent chord-sheets draft --title "雨后" --key G --tempo 92 --chords "G D Em C" --out draft.chopro
```

ChordPro 模块也提供 `parse_chordpro`、`to_chordpro` 和 `to_pdf` 函数。运行 `python scripts/smoke-chord-sheets.py`，可检查浏览器中的编辑、重新打开、PDF 与 ChordPro 导出及往返转换。

从仓库根目录生成确定性伴奏乐队。每个和弦对应一个 4/4 小节，命令会写出 `song.mid` 和 `song.wav`：

```sh
python -m music_composer_agent.backing_band arrange examples/melody.mid --chords "C Am F G" --style pop --bpm 100 --volume 0.8 --out ./song
```

`--style` 支持 `pop`、`rock` 和 `swing`。导出的 MIDI 保留原旋律，并包含独立的 `Bass`、`Chords` 和 `Drums` 轨。WAV 使用程序合成音色，不需要 SoundFont。详见[伴奏乐队说明](music_composer_agent/backing_band/README.md)，运行 `python scripts/smoke-backing-band.py` 可生成并检查三种风格；可用 `ffplay` 播放 WAV。

查看命令行用法：

```sh
python -m music_composer_agent --help
```

## 运行完整服务

```sh
docker compose up --build --wait
```

打开 <http://localhost:8080/>。SQLite、上传文件和生成结果保存在 Docker 数据卷中。配置 `MUSIC_API_KEY`、`MUSIC_MODEL`，以及兼容服务商所需的 `MUSIC_API_BASE_URL`，即可启用可选的 AI 服务。服务端 MIDI 转 WAV 需要 General MIDI SoundFont；使用 Compose 时，可只读挂载音源并设置 `MUSIC_PLATFORM_PIPELINE_SOUNDFONT_PATH`。浏览器试听不依赖这些配置。更多信息参见[后端 API](backend/API.md)和 [SoundFont 配置说明](agent/soundfonts/README.md)。

停止完整服务并清理测试数据卷：

```sh
docker compose down --remove-orphans -v
```

## 验证

本地验证环境为 Python 3.12、Java 17 和 Node.js 22。以下命令与 GitHub Actions 中的 Python、Java 和前端检查保持一致：

```sh
python -m pip install -r agent/requirements-dev.txt
python -m pytest agent music_composer_agent
ruff check agent music_composer_agent
(cd backend && mvn test)
(cd frontend && npm ci && npm test && npm run build && VITE_DEFAULT_WORKSTATION=true npm run build)
```

CI 会在检查通过后为 `main` 分支部署浏览器工作站到 GitHub Pages；仓库已将 Pages 来源配置为 GitHub Actions。鼓组端到端烟测命令见上文。

## 许可

项目代码采用 [MIT 许可](LICENSE)。打包的第三方组件适用各自的许可条款，详见[第三方声明](THIRD_PARTY_NOTICES.md)。
