# 实际代码差异

比较基线：`d638ce9..0e2f5de`（移调功能之后、本轮练习速度功能的完整差异）。

- `music_composer_agent/midi_export/cli.py`：新增 `--tempo-ratio`，默认 `1.0`；CLI 仅接受正的有限倍率，并将倍率传给 MIDI 导出核心。
- `music_composer_agent/midi_export/core.py`：导出 API 新增默认原速倍率；按倍率缩放 MIDI 的 MPQN 速度值，保留多段速度事件的 tick 位置，并检查 MIDI 速度字段范围。速度倍率不会改动音符事件、轨道、乐器或拍号。
- `scripts/smoke_practice_tempo_export.py`：改为调用已安装的 `music-composer midi-export` 命令，使用独立 `mido` 回读核验倍率后的实际 MIDI 时长，记录每条命令和验证摘要，且保留成功／失败产物；`scripts/smoke_midi_practice_tempo.py` 提供便于发现的新入口。
- `.github/workflows/ci.yml`：Python job 运行 `python scripts/smoke_midi_practice_tempo.py`，持续验证多速度、单速度、无速度作品及非法倍率。

本轮正式 CLI 命令、产物摘要和源文件防覆盖检查见 `cli-export.log`；独立 `mido` 回读明细见 `independent-reread.json`。
