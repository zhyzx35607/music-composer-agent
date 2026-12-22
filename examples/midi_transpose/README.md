# MIDI 半音移调示例

`transpose-demo.mid` 是四小节原创标准 MIDI 示例，采用格式 1 和每四分音符 480 tick。旋律轨包含 16 个四分音符，音域为 C4–C5（MIDI 60–72）；和弦轨每小节演奏一个三和弦；鼓轨使用 MIDI 第 10 通道（内部编号 `9`）。示例不含录音、采样或第三方歌曲素材。

从仓库根目录运行生成脚本，可重新创建 MIDI 文件：

```sh
python examples/midi_transpose/generate_example.py
```

从仓库根目录运行以下命令，可将示例整体升高两个半音，并写入独立输出文件：

```sh
mkdir -p build/midi-transpose
python -m music_composer_agent range-transpose examples/midi_transpose/transpose-demo.mid \
  --semitones +2 --out build/midi-transpose/transpose-demo-plus-2.mid
```

`--semitones` 接受正数、负数或 `0`，`--out` 指定新 MIDI 文件的路径。全曲模式会移调非鼓音符，鼓轨保持不变；输出路径不能覆盖源文件，超出 MIDI 音高 0–127 的移调会报错而不会截断音符。命令完成后，可在支持标准 MIDI 的编曲软件中打开 `build/midi-transpose/transpose-demo-plus-2.mid`。
