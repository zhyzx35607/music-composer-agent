# 按小节和弦伴奏

本模块可离线为现有标准 MIDI 作品添加独立钢琴和弦轨。每个和弦占一个小节，支持大三、小三、属七、大七和弦；节奏型有柱式和弦、分解和弦两种。原有旋律、鼓和其他 MIDI 轨道会保留。

从仓库根目录运行，按原旋律长度自动填入 C 大调默认和弦进行：

```sh
python -m music_composer_agent.chord_accompaniment examples/melody.mid --key "C major" --style block --out afterglow.mid
```

也可以逐小节指定八小节和弦，并选择分解和弦：

```sh
python -m music_composer_agent.chord_accompaniment examples/melody.mid --chords "C Am F G C Am F G" --style broken --octave 4 --out afterglow-broken.mid
```

`--meter` 支持 4/4、3/4、6/8 等常见拍号；`--octave` 可选 C2 至 C5。Python 接口为 `generate_notes`、`add_chord_track` 和 `compose_midi`。调性用于生成未指定和弦时的 I–V–vi–IV（大调）或 i–VI–iv–V7（小调）默认进行；显式和弦允许使用调外和弦。

浏览器工作站提供相同的本地生成方式：打开已有旋律，在“和弦伴奏”中选择调性和音区，填写每小节和弦，切换两种节奏型并试听；生成的钢琴轨可继续在钢琴卷帘中编辑、单独静音、随作品保存和导出为多轨 MIDI。无需在线生成服务或音乐数据集。

原创八小节试听示例见 [`examples/chord_accompaniment/afterglow.mid`](../../examples/chord_accompaniment/afterglow.mid)，使用 C、Am、F、G 循环两次。该 MIDI 含原旋律、鼓轨和独立和弦伴奏轨。
