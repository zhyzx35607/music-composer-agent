# 旋律移调示例

[`雨后散步.mid`](雨后散步.mid) 是一段原创四小节 MIDI，速度为 96 BPM，含两条轨道：第 0 轨“雨后散步·旋律”与第 1 轨“雨后散步·钢琴和弦伴奏”。钢琴伴奏不是鼓轨，整小节和弦依次为 C、Am、F、G。旋律为：

```text
C4 E4 G4 A4 | G4 E4 D4 C4 | E4 G4 A4 C5 | B4 A4 G4 C4
```

竖线分隔小节。旋律共有 16 个四分音符，最低音为 C4（MIDI 60），最高音为 C5（MIDI 72）。将目标音域设为 D4–D5（MIDI 62–74）时，有 3 个音符超出目标音域，整体升高 `+2` 半音可让旋律完整落入该音域；钢琴伴奏保持不变。

## 在工作站试听并另存

1. 打开浏览器工作站，点击“导入 MIDI”并选择 `雨后散步.mid`；在轨道选择对话框中选中“雨后散步·旋律”，然后点击“在工作站中编辑选中轨道”。
2. 在“音轨移调与对比试听”面板选择“雨后散步·旋律”轨，将舒适音域最低音和最高音分别设为 MIDI 音高 `62` 和 `74`（D4–D5）。面板应显示移调前音域 C4–C5、超出目标音域 3 个音符，并提供 `+2` 半音候选。
3. 选择 `+2` 半音，分别点击“试听原版”和“试听移调版”进行对比；移调只改变所选旋律轨的音高，节奏、力度及钢琴伴奏保持不变。
4. 点击“另存为独立版本”可在版本树中保留移调作品；也可点击“导出移调 MIDI”直接下载。原始作品不会被改写。

移调量只要让任一音符超出 MIDI 音高范围 `0–127`，工作站就会阻止试听、另存和导出，不会截断音符。

## 命令行烟测

在仓库根目录运行以下命令，先分析示例旋律，再将第 0 轨升高两个半音并另存为独立 MIDI。轨道编号从 `0` 开始：

```sh
python3 -m music_composer_agent range-transpose examples/melody_transpose/雨后散步.mid \
  --track 0 --target-low 62 --target-high 74
python3 -m music_composer_agent range-transpose examples/melody_transpose/雨后散步.mid \
  --track 0 --target-low 62 --target-high 74 --semitones 2 \
  --out .tmp/melody-transpose/雨后散步-D4-D5.mid
```

## 重新生成示例

在仓库根目录运行以下命令可重新生成 MIDI 文件：

```sh
python3 examples/melody_transpose/generate_example.py
```

生成器、旋律与和弦伴奏均为项目原创内容，并按仓库 MIT 许可提供。
