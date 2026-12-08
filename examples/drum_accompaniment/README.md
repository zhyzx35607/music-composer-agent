# 八小节原创旋律与鼓组

`original_melody.mid` 是一段八小节、4/4 拍、104 BPM 的原创旋律。示例脚本会为它分别生成流行、摇滚和轻节奏三个独立的多轨 MIDI 文件；每份文件都保留原旋律，并添加标准 MIDI 第 10 通道鼓轨。

在仓库根目录运行以下命令，可把 MIDI 文件生成到临时目录，不会改写仓库里的示例：

```sh
python3 examples/drum_accompaniment/generate_examples.py --output-dir /tmp/drum-accompaniment-examples
```

在浏览器工作站中打开“鼓组伴奏”面板，选择鼓型、设置力度和音量，并填写包含首尾两端的小节范围，点击“试听鼓型”。满意后点击“保存鼓轨”，即可在轨道混音中静音或调节音量，也可以使用工作站现有的 MIDI 和 WAV 导出。

命令行可单独生成一种鼓型。下面的命令为第 2–7 小节添加摇滚鼓点，并同时保存可继续处理的工程 JSON 和包含原旋律的多轨 MIDI：

```sh
python3 -m music_composer_agent drum-accompaniment examples/drum_accompaniment/original_melody.mid \
  --pattern rock --bpm 108 --intensity 100 --volume 0.8 \
  --start-bar 2 --end-bar 7 \
  --project-out /tmp/after-rain-rock.drum.json --midi-out /tmp/after-rain-rock.mid
```

鼓点只使用标准 MIDI 音符编号（底鼓 36、军鼓 38、闭镲 42、开镲 46、Crash 镲 49），鼓轨使用 MIDI 通道 10。浏览器工作站用 Web Audio 合成本项目原创鼓声；内置合成音色、合成实现与原创节奏均按项目 [MIT 许可](../../LICENSE)提供，试听、混音和导出 WAV 无需下载 SoundFont、安装音源或连接在线服务。MIDI 文件保存音符数据；若外部播放器没有 GM 鼓音色，需要在播放器中另配兼容音色库。仓库未附带 SoundFont；只有使用可选的服务端 FluidSynth 将 MIDI 渲染为 WAV 时，才需要用户提供 GM 兼容 `.sf2` 文件。FluidSynth 软件采用 LGPL 许可，SoundFont 素材适用其自身许可，不属于项目 MIT 素材。

旋律、节奏型与生成脚本均为本项目原创，并按仓库 [MIT 许可](../../LICENSE)提供。
