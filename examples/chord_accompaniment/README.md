# 为已有旋律快速配和弦

本示例使用仓库原创作品[《雨后小径》](../track_mix/after-rain.music.json)。作品为 C 大调、4/4 拍、92 BPM，共四小节，包含“旋律一 · 雨滴”“旋律二 · 远山回声”和“低音 · 脚步”三条轨道。旋律一从 C5 开始，已有低音轨保留不动，适合试听新和弦与原编曲的配合。

## 在工作站中操作

1. 在工作站点击“打开作品”，载入 `examples/track_mix/after-rain.music.json`。
2. 在“和弦伴奏”面板中选择 C 大调、C3 附近音区和“柱式和弦”；按小节填写 `C`、`Am`、`F`、`G`。
3. 点击“生成并试听”。新建的“钢琴和弦伴奏”轨会与作品中的旋律及原有低音共同播放。
4. 把节奏改成“分解和弦”，并将第 4 小节改成 `G7`，点击“重新生成轨道”。这会更新已有伴奏轨，不会增加重复轨道。也可以清空任一小节使该小节休止，或点击“删除和弦伴奏轨”移除整轨。
5. 选中伴奏轨后，可在钢琴卷帘中编辑和删除具体音符。试听满意后点击“保存作品”；刷新页面并点击“重新打开作品”，会恢复和弦输入、节奏设置以及编辑后的伴奏音符。
6. 导出 MIDI 后，文件保留原有三条轨道，并包含生成的和弦伴奏轨。

调性和节奏型用于生成伴奏，生成轨道使用作品当前速度、拍号和四小节长度。所有试听在浏览器中完成，不需要 API 密钥、后端服务或外部音源。

## 端到端冒烟验证

从仓库根目录安装依赖和 Playwright Chromium 后，可执行真实 Chromium 工作站测试：

```sh
cd frontend
npm ci
npm run e2e:install
npm run test:e2e -- e2e/accompaniment.spec.mjs
```

测试通过工作站打开上面的原创示例，切换旋律轨，选择调性与节奏，生成并试听柱式伴奏；随后在卷帘中编辑音符，切换为分解和弦并修改末小节，保存、刷新、重新打开，再导出 MIDI。测试检查原旋律和原低音轨未改变、单条伴奏轨及设置已恢复，且导出的 MIDI 同时包含原轨和新伴奏轨。Playwright 报告保存在 `frontend/test-results/`。

命令行也可用同一份旋律示例生成新的多轨 MIDI：

```sh
python3 -m music_composer_agent.chord_accompaniment \
  examples/range_transpose/after-rain.mid \
  --chords "C Am F G" --style broken --out ./after-rain-with-chords.mid
```

可运行相同的离线命令并自动重新读取 MIDI，检查原轨道音符未变且新增轨包含所选和弦音：

```sh
python3 scripts/smoke_chord_accompaniment.py
```
