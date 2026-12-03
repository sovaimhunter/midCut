# BiliCut

YouTube 视频搬运 + 中文字幕 + B 站投稿的 macOS 桌面工具。需求与技术方案见 [docs/方案.md](docs/方案.md)。

## 开发

```bash
npm install          # 安装依赖
npm run fetch-bin    # 下载 yt-dlp / ffmpeg / ffprobe / biliup 到 resources/bin
npm run dev          # 启动开发模式（热更新）
```

其他命令：

| 命令                | 作用                           |
| ------------------- | ------------------------------ |
| `npm run typecheck` | 主进程和渲染进程分别做类型检查 |
| `npm run lint`      | ESLint                         |
| `npm run format`    | Prettier 格式化                |
| `npm run build:mac` | 打包 dmg（arm64，未签名）      |

## 目录结构

```
src/
├─ shared/      主进程和渲染进程共用的类型、IPC 通道名
├─ main/        主进程
│  ├─ bin.ts      外部程序路径（开发 / 打包两种情况）
│  ├─ proc.ts     spawn 封装：逐行回调、取消、错误带输出
│  ├─ tasks.ts    后台任务队列（同种任务串行，不同种并行）
│  ├─ system.ts   组件检查、编码自检
│  └─ ipc.ts      IPC 注册
├─ preload/     把带类型的 window.api 暴露给渲染进程
└─ renderer/    React + Tailwind + shadcn/ui 风格组件
scripts/
└─ fetch-binaries.mjs  下载外部程序（版本固定在脚本里）
```

## 外部程序

| 程序             | 来源                                                               | 版本   |
| ---------------- | ------------------------------------------------------------------ | ------ |
| yt-dlp           | GitHub release `yt-dlp_macos`                                      | 最新   |
| ffmpeg / ffprobe | ffmpeg.martin-riedl.de（arm64 静态编译，带 libass + VideoToolbox） | 9.1    |
| biliup           | GitHub biliup/biliup-rs                                            | v0.2.4 |

`resources/bin/` 不进仓库，打包时由 electron-builder 的 `extraResources` 复制到 `BiliCut.app/Contents/Resources/bin`。

## 注意

- 如果 `npm install` 卡在下载 Electron，可以用 curl 手动下载 `electron-v<版本>-darwin-arm64.zip`，用 `ditto -x -k` 解压到 `node_modules/electron/dist/`，再写入 `node_modules/electron/path.txt`（内容为 `Electron.app/Contents/MacOS/Electron`）。
