# 音源与第三方许可

## 浏览器内置合成音色

浏览器工作站使用 Web Audio 振荡器和程序生成的噪声合成钢琴、贝斯、弦乐与鼓声。鼓组试听和 WAV 导出复用该合成器，可直接在浏览器离线使用。内置音色算法、实现代码和原创节奏按本仓库 MIT 许可提供。[MIT 许可](LICENSE)

## FluidSynth

仓库在以下目录包含 Windows x64 版 FluidSynth 运行时，用于可选的服务端 MIDI 渲染。

```text
agent/tools/fluidsynth/fluidsynth-v2.5.6-win10-x64-cpp11/
```

FluidSynth 按 GNU 宽通用公共许可证（LGPL）分发。软件与源代码由其上游项目提供。[源码仓库](https://github.com/FluidSynth/fluidsynth) · [官方网站](https://www.fluidsynth.org/)

运行时附带的依赖动态库分别遵循各自上游项目的许可。

## SoundFont 与外部 MIDI 播放

外部 MIDI 播放器需要 GM 兼容音色库才能呈现预期乐器。可选的 FluidSynth 渲染需要自行提供 General MIDI 兼容 `.sf2` 文件，并遵守该文件所附的许可。请从音源发布方核对许可、署名和再分发要求。

浏览器内置程序合成音色由项目 MIT 许可覆盖，另行获取的 SoundFont 则由其发布方授权。

