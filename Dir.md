# Dir.md — 代码结构总览

> 更新于 2026-12-03 · 阶段：**M0 骨架**（electron-vite + React 19 + TS + Tailwind v4 / shadcn 风格 UI）
> 需求与技术方案以 [docs/方案.md](docs/方案.md) 为准；本文只描述「现在代码里有什么」。

## 一句话架构

```
渲染进程 (React)  ──window.api──▶  preload (contextBridge)  ──IPC──▶  主进程 (Electron/Node)
   pages / stores                    src/preload                      ipc.ts → system.ts / tasks.ts
                                                                         └─ proc.ts 调外部程序 (resources/bin)
                  ◀────────────── tasks:update 广播 ───────────────────
三端共享的类型与 IPC 通道名：src/shared/types.ts
```

M0 验收点（方案 §13）：应用内能跑通 `ffmpeg -version` / `yt-dlp --version` 并显示结果 —— 由「设置」页的组件检查 + 编码自检完成。

## 目录树

```
bilibili-Cut/
├── 目标.md                  最初的产品想法草稿（流程：下载→翻译→人工校对→烧字幕→biliup 投稿）
├── README.md                开发命令速查
├── Dir.md                   本文件
├── docs/
│   └── 方案.md              需求与技术方案定稿（页面、工作区结构、字幕流程、里程碑 M0–M7、风险）
├── package.json             依赖与脚本（dev / build / typecheck / lint / build:mac / fetch-bin）
├── package-lock.json
├── electron.vite.config.ts  三端构建配置；别名 @shared、@renderer；渲染端挂 React + Tailwind 插件
├── electron-builder.yml     打包配置：mac arm64 dmg、不公证；resources/bin 作为 extraResources 拷进 Contents/Resources/bin
├── components.json          shadcn/ui CLI 配置（new-york 风格，别名指向 @renderer/*）
├── tsconfig.json            引用 node / web 两个子配置
├── tsconfig.node.json       主进程 + preload + shared 的 TS 配置
├── tsconfig.web.json        渲染进程 + shared 的 TS 配置
├── eslint.config.mjs        ESLint flat config（TS + React + hooks + refresh + prettier）
├── .prettierrc.yaml / .prettierignore / .editorconfig   格式化规则
├── .gitignore               忽略 node_modules、out、dist、resources/bin 等
├── .vscode/                 推荐插件、调试主进程的 launch 配置、编辑器设置
├── build/                   打包用资源：应用图标 icns/ico/png、mac entitlements
├── resources/
│   ├── icon.png             运行时图标
│   └── bin/                 外部程序（git 忽略，由 fetch-bin 下载）：yt-dlp、ffmpeg、ffprobe、biliup
├── scripts/
│   └── fetch-binaries.mjs   下载外部程序到 resources/bin
└── src/
    ├── shared/types.ts
    ├── main/      index.ts  ipc.ts  bin.ts  proc.ts  system.ts  tasks.ts
    ├── preload/   index.ts  index.d.ts
    └── renderer/
        ├── index.html
        └── src/   main.tsx  App.tsx  env.d.ts
                   assets/main.css
                   components/ui/button.tsx  card.tsx
                   lib/utils.ts
                   pages/SettingsPage.tsx  WorkspacesPage.tsx
                   stores/tasks.ts
```

## 各文件功能

### scripts/

| 文件                 | 功能                                                                                                                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch-binaries.mjs` | `npm run fetch-bin`。用系统 `curl`（走代理、带重试）下载 macOS arm64 的 yt-dlp（latest）、ffmpeg/ffprobe（martin-riedl 构建）、biliup（v0.2.4），解压 zip / tar.xz、`chmod 755`、去掉 quarantine 属性。默认跳过已存在的，`--force` 全部重下。版本固定在文件顶部 `SOURCES`。 |

### src/shared/

| 文件       | 功能                                                                                                                                                                                                                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts` | 三端共用的**类型 + 常量**（不能引用 Node/DOM）。包括：`TOOL_NAMES`/`ToolStatus`/`ToolsReport`/`FfmpegCapabilities`（外部程序检查）；`TaskKind`（download/translate/export/upload/selftest）、`TaskStatus`、`TaskInfo`（后台任务）；`BiliCutApi`（暴露给渲染进程的 API 形状）；`IPC`（通道名常量，集中防拼错）。 |

### src/main/（主进程）

| 文件        | 功能                                                                                                                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`  | 入口。创建 1280×820 主窗口（hiddenInset 标题栏），外链交给系统浏览器，开发态加载 dev server、生产态加载打包后的 html；启动时 `registerIpc()`。                                                                                                                                                             |
| `ipc.ts`    | 注册全部 `ipcMain.handle`：检查组件、启动编码自检（入队 `selftest` 任务）、在访达中显示、列出/取消任务；并把 `taskQueue` 的 `update` 事件广播给所有窗口。                                                                                                                                                  |
| `bin.ts`    | 外部程序路径解析：开发态 `<项目>/resources/bin`，打包后 `Contents/Resources/bin`；`toolPath(name)`。                                                                                                                                                                                                       |
| `proc.ts`   | 通用子进程封装 `run(cmd, args, opts)`：收集 stdout/stderr，按行回调（兼容 ffmpeg 的 `\r` 进度行），支持 `AbortSignal`（SIGTERM），非 0 退出抛 `ProcessError`（带完整输出便于错误归类）。                                                                                                                   |
| `system.ts` | ① `checkTools()`：并行探测四个程序的版本 + ffmpeg 能力（libass 字幕滤镜、delogo、hevc/h264 VideoToolbox）。② `encodeSelfTest()`：用 lavfi 生成 5 秒 1080p 测试画面+音频，烧一段中文 ASS 字幕，`hevc_videotoolbox` 编码，解析 `-progress` 汇报进度——一次验证 libass、中文字体、硬编、进度解析和 TaskQueue。 |
| `tasks.ts`  | `TaskQueue`（EventEmitter 单例 `taskQueue`）：**同一种 kind 串行、不同 kind 并行**；任务有 queued/running/done/error/canceled 状态，runner 通过 `TaskContext.report()` 汇报进度/消息/产物，`cancel()` 走 AbortController；任何变化 emit `update`。                                                         |

### src/preload/

| 文件         | 功能                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`   | 按 `BiliCutApi` 实现 `window.api`（`system.*`、`tasks.*`），用 `ipcRenderer.invoke` / 订阅 `tasks:update`；只暴露封装后的 API，不暴露 ipcRenderer。 |
| `index.d.ts` | 给渲染进程声明全局 `window.api: BiliCutApi`。                                                                                                       |

### src/renderer/（渲染进程，React）

| 文件                                       | 功能                                                                                                                                                                                   |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`                               | 页面壳，带 CSP（允许 `file:`/`blob:` 媒体，为后续视频预览准备）。                                                                                                                      |
| `src/main.tsx`                             | React 挂载入口，引入全局样式。                                                                                                                                                         |
| `src/App.tsx`                              | 根布局：左侧可拖动侧边栏（工作区 / 设置）+ 右侧内容区，用本地 state 切页（暂无路由库）；启动时 `initTaskSync()`。                                                                      |
| `src/env.d.ts`                             | Vite 客户端类型声明。                                                                                                                                                                  |
| `src/assets/main.css`                      | Tailwind v4 入口 + shadcn 命名的主题变量（亮/暗色，额外加了 `--success`），以及 `drag`/`no-drag` 窗口拖拽工具类。                                                                      |
| `src/components/ui/button.tsx`、`card.tsx` | shadcn/ui 风格基础组件（cva 变体）。                                                                                                                                                   |
| `src/lib/utils.ts`                         | `cn()`：clsx + tailwind-merge 合并类名。                                                                                                                                               |
| `src/stores/tasks.ts`                      | zustand 任务仓库 `useTasks`（按 id 存 `TaskInfo`）；`initTaskSync()` 先拉全量再订阅增量。                                                                                              |
| `src/pages/SettingsPage.tsx`               | 设置页：**组件卡**（四个外部程序的版本/错误 + ffmpeg 能力 + bin 目录，可重新检查）和**编码自检卡**（启动自检任务，显示进度条、完成后「在访达中显示」、错误信息）。这是 M0 的验收界面。 |
| `src/pages/WorkspacesPage.tsx`             | 工作区页占位：空状态 +「新建」按钮（禁用，M1 实现）。                                                                                                                                  |

## 现状与下一步

- 已有：构建/打包链路、外部程序下载与路径解析、子进程封装、类型化 IPC、TaskQueue、设置页验收界面。
- 未有：工作区（project.json、目录结构、下载/断点恢复）、剪辑、翻译、字幕编辑、智能体、导出、投稿——对应方案 M1–M7。
- 仓库已 `git init` 但**还没有任何提交**（所有文件均为 untracked）。

## M3 翻译（新增）

| 文件 | 功能 |
| --- | --- |
| `src/shared/subtitle.ts` | `Word`/`WordsFile`/`Cue`/`CuesFile`、设置与词表类型、`cueWarnings()`（超字数/超时长/过短/重叠/空译文） |
| `src/main/subtitle/vtt.ts` | VTT → 逐词序列：去滚动重复、内联时间戳、`[Music]`/`>>`/实体处理；人工字幕按 cue 当词组 |
| `src/main/subtitle/batch.ts` | 按 ~300 词分批（分界选句末/停顿）、对半拆、segments 覆盖校验、JSON 提取、由词编号生成 Cue |
| `src/main/subtitle/prompt.ts` | 默认翻译 Prompt（LOL 术语）、断句限制、自定义 Prompt、按需带词表、前后各 50 词上下文 |
| `src/main/subtitle/translate.ts` | 翻译任务：words.json → 并发翻译 → 校验重试 2 次 → 仍失败对半拆 → current.json；进度存 `subtitles/translate.state.json` 可续跑 |
| `src/main/llm/client.ts` | OpenAI 兼容模型（Vercel AI SDK v7）、测试连接 + 工具调用检测、错误归类 |
| `src/main/settings.ts` | `userData/settings.json`（API Key 用 safeStorage 加密）、`userData/glossary.json` |
| `src/main/csv.ts` | 词表 CSV 导入导出 |
| `src/main/ipc-translate.ts` | 设置 / 词表 / 翻译的 IPC |
| `src/renderer/src/components/settings/*` | 设置页：大模型、翻译、全局词表三张卡片 |
| `src/renderer/src/components/translate/TranslatePanel.tsx` | ③ 翻译步骤内容区，只依赖 `workspaceDir` |
| `src/renderer/src/pages/TranslateDebugPage.tsx` | 临时入口（选文件夹），M1 合并后删除 |
| `vitest.config.mts`、`*.test.ts` | `npm test`：VTT 解析、分批校验、CSV、翻译任务集成测试（假模型） |
