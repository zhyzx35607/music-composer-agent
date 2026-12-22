# MIDI 练习循环示例

`create_demo.py` 会生成一份精简的四小节、4/4 拍合成乐谱，包含指挥轨、旋律轨和伴奏轨。旋律中安排了位于第 2–3 小节之前、跨越边界以及落在边界上的音符，用于验证包含式小节范围与边界裁剪。

生成示例乐曲，并截取旋律轨（轨道 1）的第 2–3 小节，循环三次、每轮间隔一小节：

```sh
python examples/practice_loop/create_demo.py "$TMPDIR/practice-loop-source.mid"
python -m music_composer_agent practice-excerpt "$TMPDIR/practice-loop-source.mid" \
  --start-bar 2 --end-bar 3 --track 1 --repeat 3 --rest-bars 1 \
  --output "$TMPDIR/practice-loop.mid"
```

端到端冒烟脚本会生成这份合成乐曲、调用正式 CLI，并重新读取导出的 MIDI 进行检查：

```sh
python scripts/smoke_music_practice_loop.py
```
