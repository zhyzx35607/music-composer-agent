# 音乐创作智能体 - 前端

基于 React + TypeScript + Tailwind CSS 的音乐创作平台前端。

## 技术栈

- **框架**: React 19
- **构建工具**: Vite 8
- **类型系统**: TypeScript
- **样式**: Tailwind CSS
- **HTTP 客户端**: Axios

## 开发

```bash
npm run dev
```

前端服务将在 `http://localhost:3000` 启动。打开 `http://localhost:3000/#/workstation` 可使用钢琴卷帘工作站。

在“和弦伴奏”面板中选择调性和钢琴音区，按旋律小节填写和弦后，可选择柱式或分解节奏并与现有轨道试听。生成轨道可在钢琴卷帘继续编辑、在逐轨混音中单独静音；保存并重新打开作品会恢复和弦输入设置与轨道，导出的 MIDI 保留原旋律和鼓轨。

运行原浏览器功能冒烟测试需要安装 Playwright Chromium：

```bash
npm run e2e:install
npm run test:e2e
```

和弦伴奏端到端烟测会播放八小节示例、切换两种节奏型、保存并重开作品，再解析导出的 MIDI 核对原旋律与和弦音符：

```bash
npm run test:e2e -- --grep "按小节生成柱式与分解和弦"
```

## 与后端对接

后端 API 地址: `http://localhost:8080`

已配置代理：
- `/api/*` → `http://localhost:8080/api/*`
- `/outputs/*` → `http://localhost:8080/outputs/*`

## 项目结构

```
frontend/
├── src/
│   ├── components/       # UI 组件
│   │   ├── Header.tsx
│   │   ├── RequirementInput.tsx
│   │   ├── ParameterSelectors.tsx
│   │   ├── GenerateButton.tsx
│   │   ├── CompositionPlan.tsx
│   │   ├── CaptionDisplay.tsx
│   │   ├── AudioPlayer.tsx
│   │   ├── DownloadButtons.tsx
│   │   ├── HistoryList.tsx
│   │   └── FeedbackInput.tsx
│   ├── types/           # TypeScript 类型定义
│   │   └── api.ts
│   ├── services/        # API 服务层
│   ├── hooks/           # 自定义 Hook
│   ├── App.tsx          # 根组件
│   ├── main.tsx         # 入口
│   └── index.css        # 全局样式
├── vite.config.ts
├── tailwind.config.js
├── tsconfig.json
└── package.json
```

## 功能列表

- [x] 中文需求输入
- [x] 音乐参数选择（风格、情绪、速度、乐器）
- [x] 音乐生成（真实 AI 管线 / Mock 降级）
- [x] 作曲方案展示
- [x] 英文 caption 展示
- [x] 音频播放器
- [x] MIDI/WAV 下载
- [x] 历史版本列表
- [x] 反馈修改输入
- [x] AI 版权合规检测
- [x] 区块链版权存证

## 开发进度

当前阶段：前后端联调完成，全链路可运行

- [x] 基础框架搭建
- [x] 页面组件开发
- [x] 10 个 API 全部对接
- [x] 合规检测 & 版权存证
- [x] 对接智能体管线（自动降级 Mock）
- [x] 完整链路测试（10 个接口实测通过）
