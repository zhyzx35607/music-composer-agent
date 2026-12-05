# Music Composer Agent v2.0 · 音乐编曲智能体

An open-source AI arranging engine and browser piano-roll workstation. Create an original arrangement offline, inspect its theory report, edit the notes, and export the result as MIDI or `music_json`.

可离线生成原创编曲、检查乐理、用多轨钢琴卷帘编辑并导出 MIDI 或 `music_json` 的开源音乐工作站。浏览器通过 Web Audio 合成试听，无需 API Key、后端或 SoundFont。

[Open the browser workstation / 打开在线工作站](https://zhyzx35607.github.io/music-composer-agent/#/workstation)

## Quick start / 快速开始

Run the browser editor locally with Node.js 22.12 or later:

```sh
cd frontend
npm ci
npm run dev
```

Open [the workstation](http://localhost:3000/#/workstation). Use **Variations** to load a MIDI melody, choose its track, adjust transpose, swing, and rhythmic simplification, then play or download the original and three new versions. Select a track in the piano roll to add, move, resize, audition, or delete notes. Choose grid snap, edit velocity in the note inspector, and use Undo or Redo during the session. **Save project** and **Reopen project** keep your work in this browser. Export MIDI for a sequencer or `music_json` for editing and analysis. The [piano-roll example](examples/piano_roll/) includes an original melody and MIDI round-trip checks.

Choose **Chord sheet** in the workstation toolbar to add verse and chorus sections, edit lyrics, and place chord symbols at lyric positions. Its A4 preview paginates long sheets; download a PDF for rehearsal or ChordPro for other musician tools. Sheets save in this browser alongside their composition. **Import composition chords** starts a lyric-free draft and leaves the arrangement intact. The [original song example](examples/chord_sheets/after_the_rain.cho) can be imported into the editor.

Load a monophonic melody in **Variations** and use **Add a backing band** to enter one chord per four-beat bar, select pop, rock, or swing, set tempo and backing volume, then click **Arrange & play**. The workspace adds separate bass, chord, and drum tracks and downloads both multitrack MIDI and a procedural-synth WAV.

打开工作站后，选轨并在网格上添加或拖动音符，点击播放进行多轨试听。MIDI 可导入其他音序器；`music_json` 可继续编辑或做乐理分析。

## Architecture / 架构

| Layer / 层 | Responsibility / 职责 |
| --- | --- |
| [Python agent](agent/) | Offline arrangements, theory scorecards, MIDI, deterministic revisions and SHA-256 evidence / 离线编曲、乐理评分、MIDI、确定性修订及 SHA-256 证据 |
| [React + Canvas](frontend/) | Multi-track piano roll, Web Audio instruments, version branches and comparison, export / 多轨钢琴卷帘、原生音频合成、版本分支比较、导出 |
| [Spring Boot](backend/) | Optional API, SQLite history, uploads and AI-assisted orchestration / 可选的 API、SQLite 历史、上传与 AI 编曲调度 |

The offline styles are classical piano sonata, lo-fi hip-hop, jazz II–V–I swing, Japanese pop, synthwave, and cinematic strings. Theory analysis reports how well the parts fit the key, how measures add up, which chords and progressions they form, and where players may encounter range or voice-leading issues.

确定性生成器提供古典钢琴奏鸣曲、Lo-Fi Hip-Hop、爵士 II–V–I 摇摆、日系流行、Synthwave 和电影弦乐。乐理报告按声部检查调内比例、小节时值、和声功能、音域和声部进行。

## Offline CLI / 离线命令行

From the repository root, install the Python dependencies and generate an original jazz arrangement:

```sh
python -m pip install -r agent/requirements-dev.txt
python -m agent.generators jazz --seed 42 --output agent/gpt_music_pipeline/outputs/demo
```

The command writes `demo.json`, `demo.mid`, and `demo.theory.json`. Run it with the same seed and arguments to reproduce the arrangement. Available style IDs: `classical`, `lofi`, `jazz`, `jpop`, `synthwave`, and `cinematic`.

命令会生成编曲 JSON、标准多轨 MIDI 和乐理报告。同一组参数和种子可重现同一份编曲。

Create local melody variations from any format 0 or 1 Standard MIDI file (no cloud model or extra package required):

```sh
python -m music_composer_agent.melody_variations examples/original-melody.mid --output melody-variations
```

The output folder contains an unchanged `original.mid`, three MIDI variations, and a `manifest.json` describing the pitch and rhythm changes. Use `--track N` to select a zero-based input track.

Export an imported melody as quantized notation with chord symbols, tempo, meter, key, and section markers. Install the local command once, then export MusicXML or a printable SVG:

```sh
python -m pip install -e .
music-composer export-leadsheet examples/melody.mid --format musicxml --out melody.musicxml --key "C major" --section 1=Intro --section 3=Bridge
music-composer export-leadsheet examples/melody.mid --format svg --out melody.svg --composer "Composer Name"
```

`--track N` selects the zero-based melody track. `--quantize` accepts 4, 8, 16, or 32 subdivisions per quarter note. The browser workstation's Lead sheet panel previews its current composition with synchronized measure playback and exports the same notation formats locally. Run the sample import and both export checks with `scripts/smoke-leadsheet.sh`.

Convert a ChordPro rehearsal sheet to a printable PDF, or create a lyric-free draft from an existing chord progression:

```sh
python -m music_composer_agent chord-sheets convert examples/chord_sheets/after_the_rain.cho --format pdf --out after-the-rain.pdf
python -m music_composer_agent chord-sheets draft --title "After the Rain" --key G --tempo 92 --chords "G D Em C" --out draft.chopro
```

The ChordPro module also exposes `parse_chordpro`, `to_chordpro`, and `to_pdf` for scripts. Run `python scripts/smoke-chord-sheets.py` to edit and reload a sheet in the browser workspace, export both formats, and inspect the PDF and ChordPro round-trip.

Add a deterministic backing band from the repository root. Each chord fills one 4/4 bar, and the command writes both `song.mid` and `song.wav`:

```sh
python -m music_composer_agent.backing_band arrange examples/backing_band/short-melody.mid --chords "C Am F G" --style pop --bpm 100 --volume 0.8 --out ./song
```

Choose `--style pop`, `rock`, or `swing`; the exported MIDI keeps the source melody and labels the generated **Bass**, **Chords**, and **Drums** tracks. The WAV uses a bundled procedural synth, so it needs no SoundFont. See [the backing-band workflow](music_composer_agent/backing_band/README.md) and run `python scripts/smoke-backing-band.py` to arrange and inspect the example in all three styles, then play its WAV with `ffplay`.

## Full stack / 全栈运行

```sh
docker compose up --build --wait
# Open http://localhost:8080/
docker compose down --remove-orphans
```

Docker keeps SQLite, uploads and generated files in the named data volume. To use the optional AI provider, set `MUSIC_API_KEY`, `MUSIC_MODEL`, and, for a compatible provider, `MUSIC_API_BASE_URL` before starting Compose. Server WAV rendering uses FluidSynth and needs a General MIDI SoundFont. To enable it with Docker, mount the SoundFont read-only and set `MUSIC_PLATFORM_PIPELINE_SOUNDFONT_PATH` to the mounted path.

容器中的数据卷保存 SQLite、上传文件和生成结果。AI 改编可通过环境变量配置；服务端 MIDI 转 WAV 需要单独提供兼容的 SoundFont。浏览器播放无需这些配置。详见[后端 API](backend/API.md)与 [SoundFont 配置](agent/soundfonts/README.md)。

## Verification / 验证

Use Python 3.12, Java 17 with Maven, and Node.js 22:

```sh
python -m pip install -r agent/requirements-dev.txt
python -m pytest agent music_composer_agent
ruff check agent music_composer_agent
(cd backend && mvn test)
(cd frontend && npm ci && npm test && VITE_DEFAULT_WORKSTATION=true npm run build)
```

[GitHub Actions](.github/workflows/ci.yml) runs these checks and deploys the workstation to GitHub Pages when they pass on `main`. The repository's Pages source is GitHub Actions.

Project code is licensed under [MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the separate terms of bundled dependencies. / 项目代码采用 MIT 协议；第三方组件适用各自的许可条款。
