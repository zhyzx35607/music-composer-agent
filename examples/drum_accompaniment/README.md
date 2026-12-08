# 八小节原创旋律与鼓组

`original_melody.mid` 是一段八小节、4/4 拍、104 BPM 的原创旋律，共 32 个音符。三个伴奏示例均包含这段旋律和标准 MIDI 第 10 通道鼓轨。

| 文件 | 鼓型与听感 |
| --- | --- |
| `pop_drums.mid` | 流行，稳定底鼓、第二与第四拍军鼓、八分闭镲，偶数小节末尾开镲 |
| `rock_drums.mid` | 摇滚，切分底鼓、第二与第四拍军鼓、八分闭镲，每四小节起点加入 Crash 镲 |
| `light_drums.mid` | 轻节奏，底鼓、第二与第四拍边击、四分闭镲 |

## 在工作站试听并加入作品

1. 按根目录说明启动工作站，载入本目录的 `original_melody.mid`。
2. 在“鼓组伴奏”中选择流行，范围设为第 1–8 小节，调整力度和音量，点击“试听鼓型”。播放会从起始小节开始，旋律与临时鼓轨一起发声。
3. 切换摇滚或轻节奏再次试听，也可将范围设为第 2–7 小节，听取起止位置和节奏差异。首版支持全曲 4/4 拍，小节编号从 1 开始，包含范围两端。
4. 调整作品顶部的 BPM，鼓组面板会显示跟随作品速度，再次试听即可核对同步。
5. 点击“加入作品”，鼓轨随即参与作品播放。修改设置后点击“重新生成鼓轨”，更新本功能标记的目标鼓轨。
6. 在“逐轨混音”中调节鼓轨音量、静音或独奏。使用“保存作品”保留工程，使用“导出 MIDI”或“导出 WAV”获取文件。

## 重新生成示例

在仓库根目录执行以下命令，将四个 MIDI 文件写入工作区的临时目录。

```sh
python3 examples/drum_accompaniment/generate_examples.py --output-dir .tmp/drum-accompaniment-examples
```

命令行可为第 2–7 小节添加摇滚鼓点，并同时保存工程 JSON 和包含原旋律的多轨 MIDI。`--pattern` 还支持 `pop` 与 `light`。

```sh
mkdir -p .tmp/drum-accompaniment-examples
python3 -m music_composer_agent drum-accompaniment examples/drum_accompaniment/original_melody.mid \
  --pattern rock --bpm 108 --intensity 100 --volume 0.8 \
  --start-bar 2 --end-bar 7 \
  --project-out .tmp/drum-accompaniment-examples/after-rain-rock.drum.json \
  --midi-out .tmp/drum-accompaniment-examples/after-rain-rock.mid
```

## 音符与音源许可

鼓点采用 General MIDI 打击乐映射，第 10 通道对应程序中的通道编号 9。

| MIDI 音符 | 鼓声 |
| --- | --- |
| 36 | 底鼓 |
| 37 | 边击 |
| 38 | 军鼓 |
| 42 | 闭镲 |
| 46 | 开镲 |
| 49 | Crash 镲 |

浏览器复用现有 Web Audio 合成器，直接合成上述鼓声，实时试听和 WAV 导出均可离线运行。内置程序合成音色、合成实现、旋律、节奏型与示例脚本均为本项目原创，按仓库 MIT 许可提供。[MIT 许可](../../LICENSE)

外部 MIDI 播放器需具备 GM 兼容鼓组音色。可选的服务端 FluidSynth 渲染需自行提供 GM 兼容 `.sf2` 文件，FluidSynth 软件采用 LGPL 许可，SoundFont 素材适用其自身许可。[音源与第三方许可](../../THIRD_PARTY_NOTICES.md)

## 验证

在仓库根目录运行 Python 烟测，可检查鼓型差异、范围、力度、工程重开、目标轨替换与 MIDI 导出。

```sh
python3 scripts/smoke_drum_accompaniment.py
```

在已安装前端依赖和 Playwright Chromium 的环境中，运行真实工作站验收。该流程试听流行和摇滚，调整作品速度，检查轨道保留并导出 MIDI 与非静音 WAV。

```sh
cd frontend
npm run test:e2e -- e2e/drum-accompaniment.spec.mjs
```

Playwright 产物写入 `frontend/test-results/`。
