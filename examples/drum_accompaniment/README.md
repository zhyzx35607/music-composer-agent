# 原创短旋律

`original_melody.mid` 是一段原创的四小节 C 大调旋律，速度约为 104 BPM，拍号为 4/4。它可直接用于作品编辑器的鼓组面板，也可作为命令行输入：

```bash
python -m music_composer_agent drum-accompaniment examples/drum_accompaniment/original_melody.mid \
  --pattern pop --bpm 108 --intensity 100 --volume 0.8 \
  --start-bar 2 --end-bar 3 \
  --project-out /tmp/雨后小路.drum.json --midi-out /tmp/雨后小路-鼓组.mid
```

项目 JSON 会保留原 MIDI、鼓组配置和生成的鼓点；导出的 MIDI 保留旋律轨，并以独立的第 10 通道鼓轨写入伴奏。
