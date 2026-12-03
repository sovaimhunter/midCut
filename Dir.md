# Dir.md — 代码结构总览

> 更新于 2026-12-03 · 阶段：**M1–M7 已合并**（electron-vite + React 19 + TS + Tailwind v4 / shadcn 风格 UI）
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
| `index.html`                               | 页面壳，带 CSP（图片和媒体允许 `bilicut-media:` 协议）。                                                                                                                               |
| `src/main.tsx`                             | React 挂载入口，引入全局样式。                                                                                                                                                         |
| `src/App.tsx`                              | 根布局：左侧可拖动侧边栏（工作区 / 设置）+ 右侧内容区，用本地 state 切页（暂无路由库）；启动时 `initTaskSync()`。                                                                      |
| `src/env.d.ts`                             | Vite 客户端类型声明。                                                                                                                                                                  |
| `src/assets/main.css`                      | Tailwind v4 入口 + shadcn 命名的主题变量（亮/暗色，额外加了 `--success`），以及 `drag`/`no-drag` 窗口拖拽工具类。                                                                      |
| `src/components/ui/button.tsx`、`card.tsx` | shadcn/ui 风格基础组件（cva 变体）。                                                                                                                                                   |
| `src/lib/utils.ts`                         | `cn()`：clsx + tailwind-merge 合并类名。                                                                                                                                               |
| `src/stores/tasks.ts`                      | zustand 任务仓库 `useTasks`（按 id 存 `TaskInfo`）；`initTaskSync()` 先拉全量再订阅增量。                                                                                              |
| `src/pages/SettingsPage.tsx`               | 设置页：**组件卡**（四个外部程序的版本/错误 + ffmpeg 能力 + bin 目录，可重新检查）和**编码自检卡**（启动自检任务，显示进度条、完成后「在访达中显示」、错误信息）。这是 M0 的验收界面。 |
| `src/pages/WorkspacesPage.tsx`             | 工作区页占位：空状态 +「新建」按钮（禁用，M1 实现）。                                                                                                                                  |

## M1 新增（工作区 + 素材）

| 文件                                                 | 功能                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/project.ts`                              | `project.json` 的 zod schema（`ProjectSchema`）和推导类型 `Project`/`StepState`/`SourceInfo`。StepState 比方案多了 `queued`（排队，重启后自动恢复）和 `paused`（用户暂停，不自动恢复）。渲染进程只 `import type`，不打包 zod。                                                                                                                                                                                                          |
| `src/shared/types.ts`                                | 新增 `AppError`、`Settings`、`WS_FILES`（工作区内固定文件路径）、`mediaUrl()`、`workspaces.*`/`settings.*` API 和 IPC 通道。                                                                                                                                                                                                                                                                                                            |
| `src/main/settings.ts`                               | 应用设置（`userData/settings.json`）：工作区根目录（默认 `~/Movies/BiliCut`）、浏览器 cookies、代理。                                                                                                                                                                                                                                                                                                                                   |
| `src/main/fsutil.ts`                                 | `writeJsonAtomic`（先写临时文件再 rename）、`nonEmptyFile`。                                                                                                                                                                                                                                                                                                                                                                            |
| `src/main/workspaces.ts`                             | `WorkspaceStore`：扫描根目录加载工作区、新建（目录名 `日期-标题slug-videoId`）、`update()` 改内存并广播、按工作区串行落盘；进度类更新用 `lazy` 合并写盘；退出前 `flushAll()`。                                                                                                                                                                                                                                                          |
| `src/main/ytdlp.ts`                                  | yt-dlp 封装：链接解析 `parseVideoId`、公共参数（**用 Electron 自身当 JS 运行时**：`--js-runtimes node:<execPath>` + `ELECTRON_RUN_AS_NODE=1`；自带 ffmpeg；代理）、**浏览器 cookies 缓存**（第一次用 `--cookies-from-browser` 读并 `--cookies` 存到 `userData/cookies/<浏览器>.txt`，12 小时内复用，避免每次调用都弹钥匙串授权；要求验证身份时或换浏览器时清掉）、`fetchInfo`（`-J`）、选英文字幕（人工优先，自动字幕优先 `en-orig`）。 |
| `src/main/source.ts`                                 | ① 素材流水线：新建工作区时先 `-J` 读元数据（链接错误、要验证身份等问题在弹窗里就报出来），然后入队 `download` 任务：封面+字幕 → 原片（`bv*+ba/b` 合并成 mkv，`.part` 续传，多个流合成一条进度）→ 720p H.264 预览代理（写 `.part.mp4` 后改名，硬编失败退回 libx264）。每个阶段产物已存在就跳过，所以继续/重试/重启恢复都是重跑一遍。`resumeInterrupted()` 启动时恢复 queued/running 的任务。                                             |
| `src/main/errors.ts`                                 | 方案 §12 的错误归类：yt-dlp 输出 → `AppError{code,message,hint,raw}`。                                                                                                                                                                                                                                                                                                                                                                  |
| `src/main/media.ts`                                  | 自定义协议 `bilicut-media://local/<id>/<相对路径>`，只能读工作区内文件，支持 Range（视频可拖动）。                                                                                                                                                                                                                                                                                                                                      |
| `src/main/tasks.ts`                                  | 新增 `findActive`、`cancel(id, reason)`（reason 区分用户暂停 / 应用退出）、`cancelAndWait`、`shutdown()`。                                                                                                                                                                                                                                                                                                                              |
| `src/main/index.ts`                                  | 注册媒体协议；启动后自动恢复中断的下载；`before-quit` 时先终止子进程、写完状态再退出（被中断的任务保持 running，下次启动接着跑）。                                                                                                                                                                                                                                                                                                      |
| `src/renderer/src/stores/nav.ts` / `workspaces.ts`   | 页面路由（列表 / 工作区 / 设置）；工作区仓库（全量拉取 + 订阅 `workspaces:update`）。                                                                                                                                                                                                                                                                                                                                                   |
| `src/renderer/src/pages/WorkspacesPage.tsx`          | 首页工作区列表：封面、时长、状态（下载中 xx% / 已暂停 / 出错 / 素材已就绪）、进度条、更新时间。                                                                                                                                                                                                                                                                                                                                         |
| `src/renderer/src/pages/WorkspacePage.tsx`           | 工作区：顶栏（返回、打开文件夹、删除→废纸篓），左侧 6 步步骤栏（目前只有 ① 可用），右侧步骤内容。                                                                                                                                                                                                                                                                                                                                       |
| `src/renderer/src/components/SourceStep.tsx`         | ① 素材页：元数据、四项产物清单、进度、暂停/继续/重试、错误提示（带「去设置」「查看详情」）、预览播放器。                                                                                                                                                                                                                                                                                                                                |
| `src/renderer/src/components/NewWorkspaceDialog.tsx` | 新建弹窗：粘贴链接 → 读取信息 → 跳到工作区；已存在时可直接打开。                                                                                                                                                                                                                                                                                                                                                                        |
| `src/renderer/src/components/ui/*`                   | 新增 `input`、`dialog`、`progress`；`ErrorNotice`、`Cover`。                                                                                                                                                                                                                                                                                                                                                                            |
| `src/renderer/src/pages/SettingsPage.tsx`            | 新增「工作区目录」「下载（浏览器登录状态、代理）」两张卡。                                                                                                                                                                                                                                                                                                                                                                              |

## M2 新增（剪辑）

| 文件                                          | 功能                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/cuts.ts`                          | 删除区间纯函数（主进程/渲染进程共用）：`normalizeCuts`（截到片长、丢掉 <0.1 秒的、排序、合并重叠）、`totalCut`/`finalDuration`、`cutAt`、`toFinalTime`/`mapSpan`/`keptSegments`（方案 §7.4 的时间换算，M6 导出直接用）、`cutLabel`。                                                                                                                                                      |
| `src/shared/project.ts`                       | `CutSchema` 加了 `id`（老数据自动补）和 `category`（SponsorBlock 类别）；新增 `sponsorBlock` 字段（没有 = 还没查过，进入剪辑页自动预填一次）。                                                                                                                                                                                                                                            |
| `src/main/cut.ts`                             | `getPeaks`：ffmpeg 把预览音轨解码成 8 kHz PCM 流式读入，每秒 50 个峰值，缓存到 `source/peaks.json`（没有音轨给平线）。`setCuts`：整理后保存，区间变了就把已导出的成片标成 `stale`。`fetchSponsorBlock`：用视频 id 的 SHA-256 前缀查询（sponsor / selfpromo / interaction），走独立 session，按设置里的代理或系统代理；重新查询只替换 SponsorBlock 来源的区间，手动的不动。`completeCut`。 |
| `src/renderer/src/components/CutStep.tsx`     | ② 剪辑页：视频预览、播放控制、「预览成片」（播放时逐帧跳过删除区间）、I/O 标记起止、缩放、区间列表（时间输入框、用播放位置作为起止、跳到、删掉）、SponsorBlock 状态和重新查询、原片/删除/成片时长、确认剪辑。本地先改、300 ms 后按顺序保存。快捷键：空格、←/→（Shift 5 秒）、I、O、Delete、Esc。                                                                                          |
| `src/renderer/src/components/CutTimeline.tsx` | wavesurfer.js v7 波形时间轴（预计算峰值 + 绑定 `<video>`），Regions 插件：空白处拖动新建、拖边缘改起止、拖中间平移；Timeline 刻度。                                                                                                                                                                                                                                                       |
| `src/renderer/src/lib/time.ts`                | `formatTime`（`3:12.4`）/`parseTime`（`3:12.4`、`1:02:03`、`192.4`）。                                                                                                                                                                                                                                                                                                                    |

## M4 新增（字幕编辑）

| 文件                                           | 功能                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/subtitle.ts`                       | `Cue`/`Word`/版本历史的 zod schema（历史索引格式和 M5 一致）；`current.json`/`words.json` 兼容读取（数组、`{cues}`、`{version,cues}`）；时间格式化/解析；校验（顺序、重叠、字数、时长、空中文）；编辑纯函数：改文字、改时间、微调、插入、删除、合并、拆分（有逐词时间戳时英文按词边界切）、查找替换预览。 |
| `src/shared/styles.ts`                         | 字幕样式预设，**直接取自 M6**，保证预览和导出一致。所有尺寸（含 `style.marginV`）按 1080 高度定义。                                                                                                                                                                                                       |
| `src/main/subtitles.ts`                        | 字幕读写：`current.json`、`history/index.json` + `vNNN.json` 快照、写盘串行化；保存后把 ⑤ 导出标成「需要更新」；临时功能「用英文 VTT 生成字幕行」（M3 合并后可删）。                                                                                                                                      |
| `src/renderer/src/stores/subtitleEditor.ts`    | 编辑器状态：选择、编辑中的单元格、撤销/重做栈（按单次操作）、300ms 自动保存、停 3 秒存版本快照（标签汇总这段时间的操作）、回到任意版本。                                                                                                                                                                  |
| `src/renderer/src/stores/player.ts`            | 预览视频的播放状态与控制（seek / toggle），播放时每帧更新时间。                                                                                                                                                                                                                                           |
| `src/renderer/src/lib/subtitleActions.ts`      | 工具栏和快捷键共用的编辑操作。                                                                                                                                                                                                                                                                            |
| `src/renderer/src/components/SubtitleStep.tsx` | ④ 字幕页：工具栏、快捷键、样式/位置、空状态、完成校对。                                                                                                                                                                                                                                                   |
| `src/renderer/src/components/subtitle/*`       | `VideoPane`（视频 + 可拖动字幕浮层）、`CueTable`（虚拟滚动表格 + 行内编辑）、`CueTrack`（字幕块轨道：拖边缘/平移/吸附/缩放，标出删除区间）、`FindReplace`、`HistoryDialog`。                                                                                                                              |
| `src/renderer/src/pages/SettingsPage.tsx`      | 字幕超长提示的上限用「设置 → 翻译」里的 `translate.maxChars`（和翻译断句共用）。                                                                                                                                                                                                                          |

## M7 新增（投稿）

| 文件                                                                 | 功能                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/project.ts`                                              | 新增 `UploadDraftSchema`（账号、标题、分区、标签、简介、自制/转载、来源、封面、定时发布）；`Project` 加 `upload`、`uploadedAt`。                                                                                                                          |
| `src/shared/upload.ts`                                               | 投稿规则：`UPLOAD_LIMITS`（标题 80、简介 2000、标签 ≤12 个且每个 ≤20 字、定时 2 小时–15 天）、`validateDraft()`、`splitTags()`、默认分区 171（电子竞技）。                                                                                                |
| `src/shared/types.ts`                                                | 新增 `BiliAccount`、`QrLoginStart/Poll`、`BiliCategory`、`UploadPrefs`、`UploadPrep`、`WS_FILES.final/uploadCover`、`accounts.*`/`upload.*` API 和 IPC 通道。                                                                                             |
| `src/main/bili.ts`                                                   | 直连 B 站接口（Node fetch，不走 YouTube 代理）：TV 端扫码登录（签名同 biliup）、`nav` 读昵称头像/判断登录有效、创作中心分区树，拉不到时用内置常用分区。                                                                                                   |
| `src/main/accounts.ts`                                               | 账号存储 `userData/accounts/`：`<mid>.json`（biliup cookies，权限 600）、`<mid>.avatar.jpg`、`index.json`（昵称等）；扫码登录、列表（可联网检查登录状态）、删除。                                                                                         |
| `src/main/biliup.ts`                                                 | 纯函数：拼 biliup 参数（统一 `--key=value`）、解析进度 / BV 号 / B 站错误信息、去 ANSI。                                                                                                                                                                  |
| `src/main/upload.ts`                                                 | ⑥ 投稿：草稿保存、偏好（上次的账号/分区/标签，`userData/upload-prefs.json`）、封面（选图片或从原片截帧 → `upload/cover.jpg`）、`upload` 任务（提交前校验、先检查登录、`script` 伪终端跑 biliup 拿进度、成功写 BV 号）、取消、启动时把中断的上传标成错误。 |
| `src/main/errors.ts`                                                 | `classifyError` 可传规则集；新增 `BILIUP_RULES`。                                                                                                                                                                                                         |
| `src/renderer/src/components/UploadStep.tsx`                         | ⑥ 投稿页：头像切换账号、成片检查（导出过期时提醒）、表单（自动保存草稿）、封面面板（换图片 / 从视频截取 / 用原封面）、提交和进度、取消、错误、成功（BV 号和链接）、重复投稿确认。                                                                         |
| `src/renderer/src/components/LoginDialog.tsx`                        | 扫码登录弹窗：二维码、已扫码待确认、过期刷新、成功。                                                                                                                                                                                                      |
| `src/renderer/src/components/AccountsCard.tsx` / `AccountAvatar.tsx` | 设置页的 B 站账号卡（添加、删除、过期提示）；头像。                                                                                                                                                                                                       |
| `src/renderer/src/stores/accounts.ts`                                | 账号仓库。                                                                                                                                                                                                                                                |

## M6 新增（导出）

| 文件                                         | 功能                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/timeline.ts`                     | 剪辑时间换算（方案 §7.4）：`normalizeCuts`、`keptSegments`、`outputDuration`、`mapTime`、`remapCues`。纯函数，M2 算成片时长也可以用。          |
| `src/shared/subtitle.ts`                     | `Cue` / `subtitles/current.json` 的 zod schema。                                                                                               |
| `src/shared/styles.ts`                       | 字幕样式预设（尺寸按 1080 高度定义）。                                                                                                         |
| `src/main/ass.ts`                            | 生成 ASS：样式、Alignment/MarginV、PlayRes = 原片分辨率、文字转义。                                                                            |
| `src/main/exportPlan.ts`                     | 拼 ffmpeg 参数：trim/atrim + concat、subtitles 滤镜（两层转义）、编码器、码率估算。                                                            |
| `src/main/export.ts`                         | 导出任务：检查输入和成片是否过期（`inspectExport`）、ffprobe、写 final.ass、编码进度和剩余时间、取消、硬件编码失败时退回软件编码、启动时恢复。 |
| `src/renderer/src/components/ExportStep.tsx` | ⑤ 导出页：输入概况、开始/取消/重新导出、进度、过期提示、成片播放。                                                                             |

## M3 新增（翻译）

| 文件                                                       | 功能                                                                                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/subtitle.ts`                                   | `Word`/`WordsFile`/`Cue`/`CuesFile`、设置与词表类型、`cueWarnings()`（超字数/超时长/过短/重叠/空译文）                        |
| `src/main/subtitle/vtt.ts`                                 | VTT → 逐词序列：去滚动重复、内联时间戳、`[Music]`/`>>`/实体处理；人工字幕按 cue 当词组                                        |
| `src/main/subtitle/batch.ts`                               | 按 ~300 词分批（分界选句末/停顿）、对半拆、segments 覆盖校验、JSON 提取、由词编号生成 Cue                                     |
| `src/main/subtitle/prompt.ts`                              | 默认翻译 Prompt（LOL 术语）、断句限制、自定义 Prompt、按需带词表、前后各 50 词上下文                                          |
| `src/main/subtitle/translate.ts`                           | 翻译任务：words.json → 并发翻译 → 校验重试 2 次 → 仍失败对半拆 → current.json；进度存 `subtitles/translate.state.json` 可续跑 |
| `src/main/llm/client.ts`                                   | OpenAI 兼容模型（Vercel AI SDK v7）、测试连接 + 工具调用检测、错误归类                                                        |
| `src/main/settings.ts`                                     | 全应用唯一的 `userData/settings.json`：M1 的下载/目录设置 + M6 导出 + `llm`（API Key 用 safeStorage 加密）+ `translate`       |
| `src/main/glossary.ts`                                     | 全局词表 `userData/glossary.json` + 工作区词表（`project.glossaryOverride`，经 `workspaces.update` 写）；助手用的查词/加词    |
| `src/main/csv.ts`                                          | 词表 CSV 导入导出                                                                                                             |
| `src/main/ipc-translate.ts`                                | 设置 / 词表 / 翻译的 IPC                                                                                                      |
| `src/renderer/src/components/settings/*`                   | 设置页：大模型、翻译、全局词表三张卡片                                                                                        |
| `src/renderer/src/components/translate/TranslatePanel.tsx` | ③ 翻译步骤内容区（工作区步骤栏里，有英文字幕后可用）                                                                          |
| `src/renderer/src/stores/settings.ts`                      | 设置的全局缓存（App 启动时加载），设置页各卡片和字幕页共用                                                                    |
| `vitest.config.mts`、`*.test.ts`                           | `npm test`：VTT 解析、分批校验、CSV、翻译任务集成测试（假模型）                                                               |

## M5 新增（字幕助手）

| 文件                                                  | 功能                                                                                                                                                                                   |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/subtitle.ts`                              | 暂存区（`Changeset`/`CueChange`/`GlossaryChange`）、对话（`ChatLog`/`AgentEvent`）类型；`applyCueChanges`、`stagedView`、`proposeCueChange`（同一段多次提议合并成一条）、`diffChars`。 |
| `src/main/agent.ts`                                   | 助手主循环（`streamText` + 工具，最多 24 步）、系统提示（选中行、播放位置附近、词表、翻译要求）、对话摘要压缩、事件推送。模型和翻译要求来自统一设置。                                  |
| `src/main/agentTools.ts`                              | 工具：搜索/读取字幕、提议修改/拆分/合并、重新翻译、加词表。只写暂存区，不直接改字幕。                                                                                                  |
| `src/main/agentStore.ts`                              | 暂存区 `agent/changeset.json` 和对话 `agent/chat.json`；镜像 current.json（监听 `subtitles.ts` 的 `saved`/`replaced` 事件）判断冲突；接受修改时写 current.json 并存一个 `agent` 版本。 |
| `src/renderer/src/stores/agent.ts`                    | 助手状态镜像；发消息、接受/拒绝前先把编辑器没保存的内容存盘；接受后把新字幕 `adopt` 进编辑器（可撤销）。                                                                               |
| `src/renderer/src/components/subtitle/AgentPanel.tsx` | ④ 字幕页右侧面板：对话、工具调用过程、待确认修改（中文 diff、拆分/合并前后对比、冲突时「保留我的 / 用助手的」、点击定位到表格行）、全部接受/拒绝。表格里有待确认修改的行左侧标绿。     |

## 现状与下一步

- 已有：构建/打包链路、外部程序下载与路径解析、子进程封装、类型化 IPC、TaskQueue、设置页验收界面。
- 已有（M1）：工作区列表/新建/删除、元数据、封面、英文 VTT、原片下载、预览代理、暂停/继续、断点恢复、错误归类。
- 已有（M2）：波形时间轴、删除区间增删改、SponsorBlock 预填、成片时长、预览成片。
- 已有（M3）：英文字幕 → 逐词序列 → 分批 LLM 翻译（校验、重试、拆半、断点续跑），接在工作区第 ③ 步。
- 已有（M4）：字幕校对页（手动编辑全套、轨道拖动、快捷键、校验、撤销重做、版本历史、样式和位置）。
- 已有（M5）：字幕助手（自然语言改字幕、暂存区确认、冲突处理、词表），在第 ④ 步右侧。
- 已有（M6）：烧录字幕 + 按剪辑区间拼接导出、硬件编码、过期检测。
- 已有（M7）：B 站扫码登录、多账号、投稿表单与草稿、封面、biliup 上传。
- 未有：yt-dlp 应用内更新。
- 待清理：`src/shared/cuts.ts`（M2）和 `src/shared/timeline.ts`（M6）都实现了剪辑时间换算，可以合成一份；M4 的「先用英文字幕生成（中文留空）」现在只作为没配置大模型时的备选。
