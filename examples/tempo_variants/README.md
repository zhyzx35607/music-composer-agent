# 速度变体示例

`tempo-variants.music.json` 是一段原创的四小节 4/4 乐曲，包含旋律、和弦铺底和低音。作品使用每拍 480 tick，并在小节边界设置三段基础速度。

| MIDI tick | 基础速度 |
| ---: | ---: |
| 0 | 125 BPM |
| 1920（第 2 小节） | 100 BPM |
| 3840（第 3 小节） | 150 BPM |

速度导出只调整 MIDI 速度事件，音符、轨道、音色、拍号和事件 tick 保持不变。`0.75` 倍适合慢练，`1` 倍保持原速，`1.25` 倍用于加速练习。

从仓库根目录执行以下命令。生成文件放在系统临时目录，不会写入示例目录。

```sh
TEMPO_VARIANTS_DIR="${TMPDIR:-/tmp}/music-composer-tempo-variants"
mkdir -p "$TEMPO_VARIANTS_DIR"
python3 -m music_composer_agent midi-export \
  examples/tempo_variants/tempo-variants.music.json \
  --tempo-ratio 1 \
  --out "$TEMPO_VARIANTS_DIR/tempo-variants-original.mid"
python3 -m music_composer_agent midi-export \
  examples/tempo_variants/tempo-variants.music.json \
  --tempo-ratio 0.75 \
  --out "$TEMPO_VARIANTS_DIR/tempo-variants-slow-75.mid"
python3 -m music_composer_agent midi-export \
  examples/tempo_variants/tempo-variants.music.json \
  --tempo-ratio 1.25 \
  --out "$TEMPO_VARIANTS_DIR/tempo-variants-fast-125.mid"
```

脚本会调用同一个 `midi-export` 入口生成三个文件。省略 `--output-dir` 时，输出目录为系统临时目录下的 `music-composer-tempo-variants`。

```sh
python3 examples/tempo_variants/generate_example.py
```

也可以显式指定临时目录。

```sh
python3 examples/tempo_variants/generate_example.py \
  --output-dir "${TMPDIR:-/tmp}/music-composer-tempo-variants"
```
