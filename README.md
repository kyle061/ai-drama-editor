# AI Auto Studio · 视频剪辑工作台

## 下载安装

| 系统 | 安装包 |
| --- | --- |
| macOS · Apple Silicon（M 系列芯片） | [下载 DMG](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-macOS-Apple-Silicon.dmg) |
| Windows · x64 | [下载安装程序 EXE](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-Windows-x64.exe) |

[全部版本与验收报告](https://github.com/kyle061/ai-drama-editor/releases) · [SHA-256 校验清单](https://github.com/kyle061/ai-drama-editor/releases/latest/download/SHA256SUMS.txt) · [安装与分发说明](docs/DESKTOP_DISTRIBUTION.md)

当前为开发预览版：macOS完整ad-hoc资源签名已校验，尚无Apple Developer ID和公证，系统仍可能阻止启动；Windows尚未签名。旧macOS包的无效资源签名已修复，正式免拦截安装仍待完成，处理方式见安装说明。仓库为私有，需登录有仓库权限的 GitHub 账号下载。安装后无需自行安装 Node.js、Go 或 Python；macOS 当前仅提供 Apple Silicon 包，Intel Mac 尚未提供。

面向 macOS / Windows 的本地桌面编辑器。当前为 **0.3 开发预览版**，最终桌面框架使用 Electron，保留当前 React 界面。业务按文档迁移至 Go，模型适配与 AI 工作流使用 Python/FastAPI，FFmpeg 处理真实媒体。**迁移尚未全部完成：当前 App 的项目/编辑协调仍有 TypeScript 实现，不把它写成已经完成 Go 接管。**

多画面基线25e7587补齐MotionGit相关的四层画面、画中画/分屏、精确布局和MEP布局指令，保留原对话字幕、真实逐项执行/暂停接管及整批撤销。兼容版242dfe0先通过服务器和两平台包内像素验收后启用新工程字段；实际发布与成片证据见[多画面验收](docs/VIDEO_LAYERS.md)。[产品需求V1.2](docs/PRD.md)、[唯一清单](docs/DEVELOPMENT_PLAN.md)及[参考来源](docs/REFERENCE_VIDEO_REVIEW.md)继续作为验收基准。自动素材匹配、动态图文模板和真实ASR/长素材质量尚未完成；当前统一Key的真实转写404任务保持暂停，未重复发送。

生产中心支持持久工程检查，以及通过已绑定模型执行“文章→脚本→分镜→审核→策划报告”。已审核脚本可直接创建带来源记录的配音任务，选择支持语音合成的服务、音色和语速，开始后生成WAV→试听审核→预览确认加入音轨→既有视频导出。GPT图像工作流支持真实模型发现、PNG审核/下载与预览入轨。发布文案可人工校对，真实MP4/SRT/JPEG/文案/质量报告和清单可打包ZIP，并保存各平台人工发布状态/链接及完整审计。完整文章自动成片仍未完成。托管Key由Go加密持久保存，桌面使用系统加密。完整进度见 [开发清单](docs/DEVELOPMENT_PLAN.md)。

热点来源与资料维护已放入独立[管理后台](https://177.0.143.62/admin)：支持公开 RSS/Atom 单次采集、人工资料、校对/收藏/归档及操作记录。App 只负责浏览/引用，API Key、模型和授权仍在 App 的 AI 设置。未导入视频也可选择/新建工程继续策划、配音、字幕与任务；缺少条件会显示原因和对应入口，返回设置保留当前会话草稿。桌面与服务器资料不自动同步，详见[管理说明](docs/ADMINISTRATION.md)。

完成 MP4 导出后，可从生产中心选择“本地成片检查”，检测完整解码、时长/画幅、音轨、响度/真峰值和黑场/冻结/削波候选，复核后保存报告；无需 AI Key。候选仍需人工复核，字幕同步和内容准确性尚未自动检查，不自动修复视频。

也可通过独立 Go HTTPS 登录入口在 Linux 服务器托管现有编辑器，保留单操作者及同一工程权威，部署 / 验收 / 回滚见 [服务器部署文档](docs/SERVER_DEPLOYMENT.md)。

![集成工作台：公开花朵素材、明确模拟服务、实际剪辑与人工校对字幕](docs/screenshots/integrated-workbench.jpg)

界面采用素材库、播放器、AI／片段属性、视频／音频／字幕时间线布局。手动编辑直接生效并自动保存，保留撤销重做；AI 结果和 EDL 恢复保留整体审阅。图中彩条是明确的本地验证样片；验证范围见 [开发验收记录](docs/validation.md)。

工作台统一左侧素材/字幕/创作/参考/任务/AI设置，工具复用原素材栏，移除播放器下方重复入口；右侧默认一个对话，原规则表单、历史方案和MEP在专业工具中。工程菜单收纳模式/EDL，顶栏保留导入/画幅/导出。桌面窗口下工具独立滚动，播放器和底部时间线同时保留。字幕按成片顺序展示，支持当前句高亮与跟随播放；输入校对时保留焦点和滚动位置。900px及以下窗口使用上下排列。AI会显示真实处理阶段、完整方案与逐片段源范围；无需改动时也正常返回方案，可停止准备，错误保留供调整后重试。

草稿与字幕/原声语言/时长在App内存按工程保留；缺素材或服务的主按钮直接补配置。勾选不启动任务，发送才执行，处理步骤来自原后端任务。详见[本轮操作验收](docs/WORKBENCH_SIMPLIFICATION.md)和[完整能力差距](docs/REQUIREMENTS_MATRIX.md)。

编辑器内连续AI对话支持勾选“自动字幕”：识别原声→保存真实时间戳→生成剪辑建议→整体预览→字幕和裁切一次确认，之后直接校对、撤销重做和导出。原声识别需要可用ASR服务，文字模型不能代替；规划失败和重启保留已完成识别，失败节点人工选择重试/换服务，不自动消耗余额。

同一面板的“外部AI批量指令”支持复制去路径/凭据的工程上下文，导入基础MEP cut/move/remove/set.at/time/volume/add，Go整批验证后进入原预览确认，一步撤销；未知字段、旧版本、任意路径/代码页和额外轨道整批拒绝。这不是完整MEP文件协作宿主或MotionGit模板运行时。[协议范围与实际验收](docs/MOTIONGIT_INTEGRATION.md)。

![基础MEP音量批次的实际预览；彩条/字幕为明确验收夹具](docs/screenshots/mep-batch-preview.jpg)

## 启动

开发需要 Node.js 22.22+、npm、Go 1.23+、Python 虚拟环境及首次下载依赖的网络连接。Electron 内置的 Node 用于桌面壳；不再新增 Node 业务规则。用户运行打包 App 无须安装 Go、Python、本地 AI 模型或 GPU 环境。

```bash
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r services/ai-service/build-requirements.txt
npm run desktop
```

浏览器开发：`npm run dev`，访问 http://localhost:5173 。生产界面预览：`npm run build` 后 `npm run preview`，访问 http://127.0.0.1:3789 。服务仅监听本机。

```bash
npm test             # 核心逻辑 + 真实本地媒体 + 模拟服务协议测试
npm run build        # 类型检查、前端及服务端编译
npm run test:go      # Go 协议与 HTTP 测试，需 Go 1.23+
npm run test:python  # FastAPI/协议测试，先创建 .venv 并安装 requirements
npm run package:dir  # 本机可运行的未签名应用目录
npm run package:mac  # macOS DMG，需在对应平台验收与签名
npm run package:win  # Windows NSIS，必须在 Windows 构建验收
```

Windows 必须安装对应平台依赖，不能复制 macOS 的 node_modules、Go 或 Python worker；当前脚本只编译宿主平台服务，不支持从 macOS 直接生成可用的 Windows 包。GitHub [桌面流水线](https://github.com/kyle061/ai-drama-editor/actions/workflows/desktop-windows.yml)分别原生构建 Windows x64 / macOS arm64，安装或挂载后启动验证；同 SHA 全测试通过后才一起发布到 Release，下载入口自动指向最新已验证版本。不等于物理设备/原生窗口或正式签名验收。FFmpeg / ffprobe 随 npm 依赖下载；桌面打包后从 asar 外加载二进制。Electron 首次安装失败时可重试 `node node_modules/electron/install.js`。

Go 服务已接管 App 服务设置与发送授权，构建时自动编译并随桌面启动。Python Model Gateway 按需启动，离线编辑不发送任何模型请求。开发时也可独立验证服务：

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r services/ai-service/requirements.txt
npm run dev:backend  # 127.0.0.1:3792，Go 工具链在 PATH 或 .tools/go
npm run dev:ai       # 127.0.0.1:3793，另一个终端
npm run protocol:generate  # Schema 修改后重新生成跨语言类型，需要 gofmt
.venv/bin/python scripts/backend.py test  # Go/Python 独立迁移与真实媒体测试
npm run ai:bundle  # 打包 Python worker 与唯一 EDL Schema，排除界面框架
```

目录与迁移边界见 [架构](docs/ARCHITECTURE.md)。`infra/compose.yml` 提供可选 PostgreSQL/Redis 与服务容器基础，需要 Docker 和本地 POSTGRES_PASSWORD；当前未验收容器运行，数据库和队列尚未接入业务。

## 已实现

- 手动剪辑、素材导入、字幕校对和撤销重做直接生效并自动保存，不逐次弹窗。后台保留暂存/原子提交、冲突校验与真实操作历史；保存失败重读工程。AI 转写、AI 翻译、AI 分镜结果和 EDL 恢复保留真实前后变化与 FFmpeg 静帧审阅，取消恢复输入；重复确认不重复执行。
- EDL 2.0 共享 Schema、TS/Go/Python 校验和序列化、整数 ticks / 分数帧率、旧 @1 显式迁移。可下载 EDL，在同工程与已登记素材上预览恢复、确认和撤销；导出也从经校验 EDL 构造渲染状态。
- 创建、自动保存、重开本地工程，横屏／竖屏／方形画幅。
- 导入真实视频（含 AVI）、音频（含 FLAC）、图片、SRT，经 Go 读取码率/采样率/编码等元数据、SHA-256 和真实缩略图；文件复制进工程，保留原文件。单文件上限 1GB。
- 紧凑暗色剪辑工作台：素材库、居中播放器、AI 助手／片段属性、底部视频／音频／字幕时间线；首页显示真实工程缩略图。
- 基于 Media Chrome 的播放器：逐帧、倍速、全屏、循环、预览音量、安全参考线、字幕开关；播放头控制完整时间线。
- 时间线显示视频缩略图和 FFmpeg 生成的真实音频波形，支持缩放、定位、拖拽重排、边缘裁切、分割、复制、删除、轨道锁定／静音、撤销／重做。关联字幕随片段分割、复制及裁切。
- 片段属性支持精确入出点、画面焦点、音量、淡入、锁定与 AI 必留；提供快捷键说明及导出确认。
- 原声、替换音频及独立音频轨的声音淡入淡出，播放器与FFmpeg使用同一线性振幅规则；裁切后计时、分割保留外端渐变，渐变范围内分割明确拒绝。无Key可用。
- 编辑器顶栏「去掉长停顿」用本地 FFmpeg 检测原声低音量区间。可调整阈值、最短停顿和两侧留白，对照每段的检测源区间与拟剪范围、逐段保留想要的停顿、切换原片与粗剪结果。确认后整批保存，候选与选取记录留在工程历史。含叠加画面、独立音轨或绝对时间字幕的时间线需手动处理同步关系。
- 左侧「字幕与翻译」可预览并添加 1–8 秒的顶部片头标题，支持静态或 300 毫秒淡入。可在原画布从头播放动效，修改已有标题后仍需确认，导出时选择「烧录字幕」写入 MP4。去停顿和片头标题均可在关闭 AI 时使用。
- 本地静音检测与目标时长粗剪；原独立方案流程支持未来三步/步骤高亮及暂停继续。主对话/字幕/批量指令整体确认后，由Go真实逐项暂存，原播放器/时间线显示目标和未来三步，可暂停、取消或接管；最后一次保存/撤销。接管放弃未提交步骤，返回原工程；重启需重新预览，不自动重放。
- 剧本按段落拆分，或由 AI 生成可编辑分镜；编辑角色设定和台词。独立视频服务提交、轮询、下载、探测真实视频后入轨。
- 中英默认字幕，支持选择其他目标语言、在线翻译和人工校对，保留已校对的译文；修改原文会提示译文过期。
- App 通过 Go 执行 FFmpeg 实际渲染 1080p H.264 / AAC MP4，混合背景音轨，可选择按当前样式烧录字幕，同时另存 SRT；导出弹窗可生成真实 FFmpeg 静帧；任务进度、取消清理、下载，无 Token 可用。
- 热点链接手动记录、搜索、引用到工程。
- 经唯一 Python Model Gateway 接入 OpenAI / Claude / Gemini / DeepSeek / 兼容服务配置、真实模型列表与供应商协议、连接测试、按任务分配服务；Go 保存每个服务的细分发送授权。模型名由用户从服务实际可用列表选择或填写。在线规划前显示配置状态，缺少模型、Key、授权或有效地址时直达当前任务服务设置。

## AI 配置

在「AI 设置」填写服务地址、Key 与模型，分别勾选此服务可接收的文字/字幕、必要音频片段和视频关键帧，再保存。之后仅在该服务授权范围内自动使用，不逐任务重复询问授权或费用；重要编辑保留整体审阅。服务间不共享授权，取消并保存可停止后续发送。当前支持文字、带时间戳的转写及对话中的抽样关键帧；图片能力以实际服务返回为准，gpt-6.1-sol已通过本轮样片验证，不推断所有模型都支持。字幕需服务及模型支持OpenAI audio/transcriptions与verbose_json时间戳；可以沿用同一已绑定Key，不要求另绑密钥。当前统一Key实测的转写接口返回纯文本404，任务已暂停，未自动重试或切换；这不表示Key无效，也不改变原授权和预算。[实测记录](docs/MOTIONGIT_INTEGRATION.md#统一key的实际转写验证)。

视频生成还需要独立的「视频生成」服务、文字与视频生成任务授权、每秒估算单价、预算上限。**不配置在线服务也可使用本地剪辑、字幕校对与导出。**

GPT图像：在AI设置启用服务的图像生成能力并授权文字，独立选择图像模型或自动发现；每次核对当前Key的真实`/models`，优先`gpt-image-2.5`、`gpt-image-2`。在生产页选择“GPT图像素材”，生成的单张1024×1024 PNG经完整解码后保存，审核后通过真实OperationPreview入轨。当前服务器Key实测只列11个文字模型，没有gpt-image，因此没有发送真实图像生成POST；本地绿色PNG仅验证技术链路，不代表GPT出图质量。

已审核脚本衔接配音：打开对应工程和已完成策划任务，在脚本节点选择“继续制作配音”。后端读取原审批中的旁白，保留来源任务/版本/摘要；创建后点击“开始”复核服务和预算。超过3000字或工程已变化时会提示调整，不会截断正文或重新请求策划模型。真实语音/识别需要服务提供对应接口与模型；可以使用同一Key，绑定成功本身不代表这些能力已开通。

视频适配器目前使用 OpenAI 风格 Videos 协议：`POST /videos`（multipart model / prompt / seconds / size），`GET /videos/:id`，`GET /videos/:id/content`。具体模型支持的时长与画幅以服务方为准；不匹配此协议的供应商需要额外适配。方形项目默认请求横屏生成后按方形裁切。

预算仅按用户填写单价估算，不能查询或保证实际账单。提交状态不确定时不自动重发；已提交的远程任务可能在本地暂停后继续计费。失败任务须检查原因、重新生成并确认方案后才能再次提交。撤销本地编辑不会撤销已产生的远程任务或费用。

## 数据位置

- 浏览器开发／预览：项目根目录下 `workspace-data/`，可用 `JINGXU_DATA_DIR` 更改。
- 桌面端：Electron `userData/workspace`（macOS 通常在 `~/Library/Application Support/jingxu/workspace`）。
- 工程由 `project.json`、导入／生成媒体、缩略图及导出文件组成。工程记录下载只包含 JSON，迁移时应复制整个工程目录；暂不提供工程包导入和素材重定位。
- EDL 只包含编辑决策与 asset:// 身份，不携带媒体或本机路径；不能用它单独搬迁工程。新版本和旧 @1 的兼容规则见 [EDL](docs/EDL.md)。
- 桌面凭据经 Electron safeStorage 系统加密后保存；系统加密不可用或浏览器模式时仅留在本机服务内存中。工程和 Git 仓库不包含密钥。

从素材卡片点击「画中画」，即可在当前播放位置叠加图片或视频并打开属性，可一键铺满/左右分屏，或精确改位置、尺寸和画面层。日常操作直接保存，可撤销重做；MEP指令仍整批预览确认。[实际能力与验收](docs/VIDEO_LAYERS.md)。

![画中画工作台](docs/screenshots/layers-workbench.jpg)

## 当前边界

参考演示里的自动配素材/B-roll、动态图文与视觉模板成片、逐处逻辑撤回尚未完成。本轮对话新增最多8张抽样画面分析，不代表完整视频语义理解。现有同源多范围剪辑仍不需手动预切，确认后原子分割、裁切和重排，已有字幕随源范围映射。

- 完整视频语义、人物/说话人识别、自动高光、国内专有平台热榜、角色参考图上传尚未接入；对话仅有明确标注的画面抽样。配音基础已接兼容audio/speech，真实语音质量仍待验收。本地规则只根据静音和时长处理。
- ASR 已接通真实音频准备/模型协议/可校对字幕；真实账号、多场景识别质量与长视频性能未验收。当前没有说话人分离、逐词高亮或统一持久分析队列。
- 暂不提供复杂转场库、专业音量包络、多机位、调色节点和特效插件。预览通过 Web Audio 支持 0～200% 音量与替换音频；监听音量/静音只影响预览。
- 当前支持最多四层视频/图片、一个独立音频通道和字幕集合；画中画/分屏/矩形/层序可编辑，预览与Go导出使用相同布局语义。速度、旋转、关键帧、任意多声音轨和动态图文模板仍待完成。
- 部分 MOV / MKV 编码无法直接在 Chromium 播放，但可由 FFmpeg 处理；不保证所有媒体格式。
- 真实文字/抽样视觉已在选定模型和公开短素材验证；ASR/TTS/图像/视频供应商的真实账号质量、多场景语义剪辑和实际账单仍需独立验收。协议夹具不抵扣这些质量要求。
- Windows 安装及运行尚未在真实 Windows 机器验收；未签名开发包不等于可正式发布的安装包。
- App 的原子命令、媒体探测、字幕映射/样式及成片渲染已交 Go；Go 编辑迁移执行器已在独立工作区验证项目保存、原子编辑、字幕联动、EDL 和无 Token 1080p 导出，尚未接管 App 的所有路由。不得在现有桌面工程目录开启实验编辑 API；下一步先完成界面路由迁移与功能兼容验收。

开发规则见 [AGENTS.md](AGENTS.md)，任务状态见 [开发计划](docs/DEVELOPMENT_PLAN.md)，接口变更见 [编辑协议](docs/EDITING_PROTOCOL.md)。

当前阶段需求见 [PRD](docs/PRD.md)，早期依据保留在 [v0.2 需求归档](docs/ai-drama-editor-prd-v0.2.md)。未来需求不代表当前版本已完成。

完整 V1.0 页面与能力对照见 [需求落地清单](docs/REQUIREMENTS_MATRIX.md)。只有在 App 中实际可用并完成相应验收的能力才能标记交付。

桌面撤销/重做、EDL 恢复与操作前后静帧也已使用 Go 公共执行器。历史恢复保留已发生的远程任务、生成素材、导出记录和费用；空时间线用真实黑场，缺失媒体明确报错。项目/上传、暂存保存、方案与统一任务协调仍待完整 Go 切换。
