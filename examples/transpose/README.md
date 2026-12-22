# 半音移调三轨示例（含鼓轨）

`transpose-demo.mid` 是仓库原创的四小节标准 MIDI 示例。文件采用格式 1 和每四分音符 480 tick，含两条有音高轨道和一条鼓轨，适合直接试用 `range-transpose` 命令。示例没有录音、采样或第三方歌曲素材，按仓库根目录的 MIT 许可证提供。

| 轨道 | 内容 | 原始音高范围 |
| --- | --- | --- |
| 0 | `晴天小路·旋律`，每拍一个四分音符 | C4–A4，MIDI 60–69 |
| 1 | `晴天小路·和弦铺底`，每小节一个三和弦 | F2–G3，MIDI 41–55 |
| 2 | `晴天小路·鼓组`，MIDI 通道 10（零基通道 9），每拍闭合踩镲并交替使用底鼓、军鼓 | 鼓音符保持原编号 |

从仓库根目录运行生成脚本可以重新创建 MIDI 文件。脚本只使用仓库自带的 MIDI 编解码器。

```sh
python examples/transpose/generate_example.py
```

使用命令行导出移调后的副本时，请为 `--out` 指定不同于源文件的路径。`+2` 会把两条有音高轨道都升高两个半音，`-3` 会把它们都降低三个半音，鼓轨保持原音高，`0` 会生成保持原音高的独立副本。音符的时序、时值、力度、轨道、速度和拍号都会保留。

```sh
mkdir -p build/transpose
python -m music_composer_agent range-transpose examples/transpose/transpose-demo.mid \
  --semitones +2 --out build/transpose/transpose-plus-2.mid
python -m music_composer_agent range-transpose examples/transpose/transpose-demo.mid \
  --semitones -3 --out build/transpose/transpose-minus-3.mid
python -m music_composer_agent range-transpose examples/transpose/transpose-demo.mid \
  --semitones 0 --out build/transpose/transpose-original-pitch.mid
```

如果已经用 `python -m pip install -e .` 安装项目，可将命令开头的 `python -m music_composer_agent` 换成 `music-composer`。输出文件的第一组音高可用于快速核对结果。

| 文件 | 旋律第一音 | 和弦第一音 | 鼓轨 |
| --- | --- | --- | --- |
| 原始文件或 `0` 副本 | C4（60） | C3（48） | 保持通道 10 鼓音符 |
| `+2` 副本 | D4（62） | D3（50） | 保持通道 10 鼓音符 |
| `-3` 副本 | A3（57） | A2（45） | 保持通道 10 鼓音符 |

所有移调结果都必须落在 MIDI 音高 `0` 到 `127` 之间。若任意有音高音符会越界，命令会报错并保留源文件，不会截断音高；请减小半音数后再次导出。全曲模式会移调所有非鼓轨，命名鼓轨和 MIDI 通道 10 的鼓音符保持不变。
