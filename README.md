# 音乐编曲工作站

音乐编曲工作站提供一个可离线使用的浏览器音乐编辑器，以及一组 Python 命令行工具。你可以导入和导出标准 MIDI，编辑多轨钢琴卷帘，制作和弦、鼓组与伴奏，按音域试听移调，检查乐理，并导出 WAV、MP3、MusicXML、SVG、简谱或 PDF。

浏览器端的编辑、试听和导出都在本机完成。试听使用 Web Audio 合成，不需要账号、网络接口密钥或 SoundFont。作品可以保存在当前浏览器，也可以导出为 MIDI 或 `.music.json` 文件后备份。

## 安装

### 必需环境

- Node.js 22.12 或更高版本
- npm（随 Node.js 一起安装）

Python 命令行工具需要 Python 3.10 或更高版本。导出 MP3 或使用伴奏乐队的 WAV 时，还需要安装 FFmpeg。需要启动可选 API 服务时，另外安装 Docker Compose。

### 安装前端依赖

在项目根目录执行以下命令：

```sh
node --version
npm --version
npm --prefix frontend ci
```

`npm ci` 会按 `frontend/package-lock.json` 安装完全一致的依赖。网络中断后恢复连接，再执行同一条命令即可。Windows PowerShell 可将 `npm` 替换为 `npm.cmd`。

### 安装 Python 工具（可选）

需要使用 MIDI 转换、移调、伴奏或乐谱导出命令时，可创建独立的虚拟环境：

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r agent/requirements-dev.txt
python -m pip install -e .
```

Windows PowerShell 的激活命令是 `.venv\Scripts\Activate.ps1`。不使用 Python 工具时，可以跳过这一步。

## 启动

### 浏览器工作站

在项目根目录执行：

```sh
npm --prefix frontend run dev -- --host 127.0.0.1 --port 3000
```

看到 Vite 输出本地地址后，打开 <http://localhost:3000/#/workstation>。页面显示钢琴卷帘和“播放作品”按钮后即可开始编辑。停止服务使用 `Ctrl+C`。

首次打开会载入八小节示例《Afterglow》。你可以在钢琴卷帘中单击空白处添加音符，拖动音符调整音高和位置，在右侧修改力度与时值，再使用“播放作品”“保存作品”和“导出 MIDI”。“打开作品”可载入通过“导出 JSON”得到的 `.music.json` 文件，“导入 MIDI”可载入 `.mid` 或 `.midi` 文件。

浏览器还提供以下功能：

- 选中单轨或全部有音高轨道移调，并比较原版与移调版
- 按小节循环试听、节拍器、节拍对齐、撤销和重做
- 生成和弦建议、钢琴和弦伴奏、伴奏乐队与鼓组
- 保存独立版本并在版本树中恢复
- 预览和导出简谱、总谱、和弦谱、MIDI、WAV、MP3、SVG、MusicXML 或 PDF

### 端到端实测路径

端到端测试会自行启动临时 Vite 服务，不需要先启动上面的开发服务器。首次运行先安装 Chromium：

```sh
npm --prefix frontend run e2e:install
npm --prefix frontend run test:e2e -- e2e/song-section-markers.spec.mjs
```

该测试会在真实 Chromium 中添加、编辑、保存、恢复并导出段落标记。通过时终端会显示 `1 passed`。失败时查看 `frontend/test-results/` 中的截图、日志和 `trace.zip`，这些文件不需要加入版本控制。

Linux 缺少浏览器系统库时，可以运行：

```sh
npm --prefix frontend run e2e:install -- --with-deps
```

### 可选 API 服务

浏览器工作站不依赖 API。需要文件上传、历史记录或服务端生成时，在项目根目录执行：

```sh
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/api/health
```

健康检查返回 `"healthy":true` 后，可打开 <http://localhost:8080/>。需要网络模型的功能时，通过运行环境配置服务商地址、模型和密钥。浏览器本地试听仍然不需要这些配置。

停止服务并保留数据卷：

```sh
docker compose down --remove-orphans
```

## 故障恢复

### 依赖安装失败或完整性校验错误

确认 Node.js 版本满足要求后，删除损坏的依赖目录并重新安装。不要删除锁文件：

```sh
rm -rf frontend/node_modules
npm cache verify
npm --prefix frontend ci
```

Windows PowerShell 可运行 `Remove-Item -Recurse -Force frontend/node_modules`，然后执行 `npm.cmd --prefix frontend ci`。

### 3000 端口被占用

改用其他端口启动，不必停止不确定来源的进程：

```sh
npm --prefix frontend run dev -- --host 127.0.0.1 --port 3001
```

随后打开 <http://localhost:3001/#/workstation>。Linux 或 macOS 可以用 `lsof -nP -iTCP:3000 -sTCP:LISTEN` 查看占用进程，Windows PowerShell 可以用 `Get-NetTCPConnection -LocalPort 3000 -State Listen` 查看。

### 页面显示旧代码或 Vite 缓存异常

停止开发服务器，删除 Vite 缓存后重新启动：

```sh
rm -rf frontend/node_modules/.vite
npm --prefix frontend run dev -- --host 127.0.0.1 --port 3000
```

浏览器中保存的作品位于站点本地存储。恢复时先不要清除站点数据，可以用无痕窗口打开同一个地址来判断是否为缓存问题。

### Playwright 测试端口被占用

测试默认使用 4173 端口，可临时指定其他端口：

```sh
PLAYWRIGHT_PORT=4174 npm --prefix frontend run test:e2e -- e2e/song-section-markers.spec.mjs
```

Windows PowerShell 可运行：

```powershell
$env:PLAYWRIGHT_PORT = '4174'
npm.cmd --prefix frontend run test:e2e -- e2e/song-section-markers.spec.mjs
```

### API 服务健康检查失败

先查看容器状态和最近日志，再重新构建服务：

```sh
docker compose ps
docker compose logs --tail=200 composer
docker compose down --remove-orphans
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/api/health
```

浏览器工作站仍可在没有 API 的情况下离线编辑和试听。只有确认服务数据可以丢弃时，才使用带 `-v` 的 `docker compose down`，因为该选项会删除数据卷。

## 导入 MIDI 并继续编辑

点击“导入 MIDI”并选择文件。轨道选择窗口会显示轨道名称、音符数量、音域、鼓轨标记和基础速度。选中要编辑的轨道后点击“在工作站中编辑选中轨道”，其他轨道会保留。

可用示例 [examples/range_transpose/after-rain.mid](examples/range_transpose/after-rain.mid) 试用多轨导入。编辑完成后使用“保存作品”更新浏览器中的工作副本，使用“保存版本”创建独立版本。需要跨设备备份时，导出 MIDI 或 `.music.json` 文件。

## 移调和音域检查

在“音轨移调与对比试听”面板中选择一条有音高轨道，或选择全部有音高轨道。设置舒适音域后，面板会显示最低音、最高音、超出音符数和可行的半音偏移。鼓轨不会移调。若移调后音符超出 MIDI 的 0–127 范围，试听、另存和导出会被阻止，原作品不会被截断。

可用 [examples/melody_transpose/雨后散步.mid](examples/melody_transpose/雨后散步.mid) 试用旋律与和弦伴奏的整体移调。

## 命令行示例

完成 Python 工具安装并激活虚拟环境后，可以运行以下命令：

```sh
# 将 MIDI 旋律导出为 MusicXML
python -m music_composer_agent export-leadsheet examples/melody.mid \
  --format musicxml --out melody.musicxml

# 分析音域并导出移调后的 MIDI
python -m music_composer_agent range-transpose \
  examples/melody_transpose/雨后散步.mid --track 0 \
  --target-low 60 --target-high 72 --semitones 2 \
  --out .tmp/雨后散步-升调.mid

# 将作品导出为 WAV 或 MP3
python -m music_composer_agent audio-export \
  examples/track_mix/after-rain.music.json --format wav \
  --out after-rain.wav

# 查看全部命令
python -m music_composer_agent --help
```

命令行输出文件建议放在 `.tmp/` 或其他临时目录中，以免覆盖示例文件。使用 `ffplay` 可以试听 WAV，使用常见 DAW 或 MIDI 播放器可以打开导出的 MIDI。

## 项目目录

| 目录 | 内容 |
| --- | --- |
| `frontend/` | React 浏览器工作站、单元测试和 Playwright 测试 |
| `music_composer_agent/` | Python 音乐创作、MIDI、伴奏和导出工具 |
| `music_backend/` | MIDI 时间线与标准 MIDI 文件读写 |
| `backend/` | 可选的 Spring Boot API 服务 |
| `examples/` | MIDI、`music.json`、和弦谱和节奏示例 |

## 许可

项目代码采用 [MIT 许可](LICENSE)。打包的第三方组件适用各自许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。
