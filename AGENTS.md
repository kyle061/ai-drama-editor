# AI Auto Studio 开发约定

本文件于 2026-11-17 根据当前代码与用户约束补齐；此前 checkout 未包含 AGENTS.md 或 DEVELOPMENT_PLAN.md。产品是通用视频剪辑工作台，界面与默认内容使用通用视频文案。

## 现有架构

- 最终桌面方案使用 Electron，现有 React 界面继续保留；产品需求以 PRODUCT_SPEC_V1.md 为全量验收基准，页面按钮必须接真实业务。Electron 的内置 Node 仅用于桌面生命周期、系统集成、安全凭据与迁移期传输适配；禁止继续增加 Node 业务规则或供应商适配。目标业务后端为 Go，AI 工作流/模型适配为 Python/FastAPI，FFmpeg 实际处理媒体。当前存量 TypeScript 编辑协调尚未迁完，不能声称已经完全移除 Node 后端。
- React / TypeScript strict / Vite 界面在 `src/ui`，Electron 壳在 `electron`，本机 HTTP 服务在 `src/server/main.ts`，FFmpeg 负责真实探测、波形和渲染。新增 UI 使用 Tailwind，局部编辑状态由 Zustand 管理，预览请求使用 TanStack Query。
- npm workspace：`apps/desktop` 委托既有桌面构建；`packages/edl` 是独立共享协议包，`packages/editing-engine`、`shared`、`ui` 目前为现有实现的兼容导出，禁止重复实现。
- 服务器浏览器入口经独立 Go HTTPS access gateway 托管现有协调器。新装默认密码模式；部署所有者可在服务端显式设置 `AUTO_STUDIO_ACCESS_MODE=anonymous`，允许能够访问该 HTTPS 地址的访客直接使用共享工作区。Go/Python 和协调器仍只监听本机。网关保留 Host/Origin 校验、应用会话、媒体 Cookie 和 Range。托管凭据由 Go `credentials.Vault` 以独立 AES-256-GCM 主密钥保存，成功落盘后才更新内存，明文不进入工程、任务、响应和发布包。开发模式未配置主密钥时仅在内存保存，桌面使用 Electron safeStorage。运维见 `docs/SERVER_DEPLOYMENT.md`。
- GitHub 网页发布复用 verify 工作流。main 的每次 push（包括纯文档）和 main 手动运行通过验证后自动部署。PR 只验证；桌面打包走独立工作流。生产部署排队，按同一 SHA 校验归档，SSH 提交前比对当前 main，过期运行跳过生产切换。服务器专用 SSH Key 只能调用固定 root-owned 接收器，不允许 shell/转发，不执行归档中的部署脚本；依赖由隔离的非登录 build 用户安装。发布保留数据/凭据，活动任务阻止重启，切换失败回滚程序和环境；SSH仅允许对未执行远程命令的连接建立重试最多3次，部署命令提交后状态未知不能自动重放；不得用 CI 存储 root 密码。接收器策略升级须经运维显式安装，不能随普通发布自动以 root 替换。
- 服务器归档与桌面安装包优先经同一 Actions run 的 artifact 交接。上传失败时可用独立 Actions cache 传输同一验证产物；发布 job 必须按生产 job 给出的精确键和 SHA-256 验证后才使用，不接受前缀恢复，不缓存工程、日志或凭据。
- `Project`（formatVersion 1）仍是保存权威。`src/core/protocol.ts` 适配 EDL 2.0：整数 ticks、分数帧率、稳定 asset:// 引用；`src/core/edl.ts` 保留 @1 兼容视图。恢复通过同一确认边界，渲染从校验后的 2.0 EDL 与本地素材登记构造输入。
- `packages/edl/schema/edl.schema.json` 是唯一 Schema；修改后运行 `npm run protocol:generate` 生成 TS/Go/Python 类型及 Go 内嵌 Schema，不手改生成文件。三种语言复用 `packages/edl/fixtures/cases.json`。新增能力须同时更新协议、执行适配、预览、渲染和测试；未支持能力明确拒绝。
- 片头动效沿用原 Cue 和 OperationPreview。可选 CueStyle.animation 的首个支持值为 fade-in，按字幕起点线性淡入 300 毫秒，播放器、Go 导出预览和 FFmpeg 烧录须共享时间语义，SRT 继续保留纯文本和时间。现有片头仅通过原子 updateCue 更新，详见 docs/EDITING_PROTOCOL.md。
- 原子命令契约继续复用现有 Command；App 手动编辑及已批准方案的命令已注入 Go `editor.ApplyCommands`，由既有 Go 执行器完成验证、EDL 校验及真实 AtomicOperationRecord。`src/core/edit.ts` 仅保留迁移兼容/测试构造器，不在桌面回退执行。原工程 Store 仍是唯一保存权威；App 撤销/重做与 EDL 恢复通过 Go 无 Store 执行器复用既有内容快照。已提交生成任务、生成素材、导出记录与已发生预算不随撤销丢失。
- `Engine` 管理编辑、撤销重做、方案和任务；`Store` 通过保存队列和临时文件 rename 持久化。
- 工程GET响应先等待该工程已排队的Store保存完成，再发布任务状态，保证紧接的Go文件读取使用已落盘基线；等待屏障不新增保存或重发任务，保存失败继续返回真实错误。
- App 的成片导出已迁至 Go `editor.Renderer`：仅接收已校验 EDL 2.0 与本地素材登记的不可变快照，复用既有 FFmpeg 渲染器，不打开/保存第二个 Project Store。Go 负责真实进度、任务 ID 幂等、取消等待与半成品清理；TypeScript 仅传输和把结果记入原工程，禁止回退 Node 渲染。导出目录由 Go 推导，拒绝外部素材/输出路径。桌面仍关闭实验 Go 编辑标志。
- `services/ai-service/app/gateway.py` 是唯一供应商协议实现，负责真实模型列表、文字与视频请求、响应解析、超时及内容权限复核。`src/server/ai.ts` 保留兼容 ModelGateway/AI 名称与配置状态，实际请求仅传给本机 Python 服务；UI 和新业务模块不得直连供应商。已配置不代表连接或能力已验收。
- `services/backend/internal/settings` 是服务配置、细分授权合并与 settings.json 的唯一写入权威；迁移适配层只在 Go 保存成功后更新内存镜像，不再自行写设置。Go 本机 API 需要独立随机服务会话并拒绝浏览器来源请求。
- 热点来源配置复用 Go settings.json；`internal/trends` 是既有 trends.json 的唯一读写权威，迁移协调器仅保留引用用只读镜像。`/admin` 通过原会话维护来源与资料，不接收模型密钥；App 继续配置模型、Key 与发送授权。后台沿用单操作者权限，不声称已有 RBAC 或跨设备同步。公开 RSS/Atom 采集须显式触发、有超时/数量/大小/公网目标约束，不自动重试。
- App 只读 GET 遇过期会话可重新取得原会话并重试一次；修改、上传及付费请求不得自动重放。会话续接同步原 Strict HttpOnly 媒体 Cookie。生产表单草稿只放现有 Zustand 的工程内存状态，返回设置或选择工程时保留；不保存 Key，不声称重启恢复。
- `services/backend/internal/editor` 是存量编辑引擎的 Go 迁移实现，沿用 Project formatVersion 1、旧快照、原子预览/确认和 EDL 2.0，保留未知工程字段。仅在独立工作区开启 AUTO_STUDIO_GO_EDITOR=1 验证；桌面全路由切换前不能与现有编辑器共同管理同一工程，不把独立 API 测试记为 App 已切换。
- App 的媒体探测/内容 SHA-256/缩略图由 Go 完成，只接收工程副本；AVI/FLAC 已进入实际导入白名单。Go detached 字幕映射/统一样式及导出预览不打开第二个工程 Store。Go 编辑器尚待接管桌面项目、上传、预览及方案的完整协调；完整视频语义分析、`infra` 的 PostgreSQL/SQLite 索引及 Redis/Compose 仍是后续能力，不是离线编辑的启动依赖，不另存一套可编辑时间线。当前对话仅支持下文有证据的抽样关键帧分析。
- App 导入准备通过 Go `Renderer.PrepareImport`：仅接收当前工程 imports 中的副本与快照，复用真实探测/哈希/缩略图及原子命令。SRT / 纯文本 WebVTT 由 Go 全文件校验，跨剪切点分片绑定片段、空隙保留绝对时间，每个片段使用独立校对/翻译组；不支持的 VTT 样式/位置/时间映射明确拒绝。字幕限 UTF-8 / 8MB / 映射后 5000 条；格式错误或锁定冲突整批失败。旧 SRT 小数秒归一化保留。App 不回退 TypeScript 导入业务；原暂存/确认/保存仍是唯一发布边界，字节上传和项目协调尚未迁完。

## 编辑协议

- 当前 AI 默认执行路径以发送指令、执行任务或导入已生成素材的操作触发。服务端继续走原暂存与原子提交，成功后展示回执和撤销。旧逐项审阅用于恢复已经开始的审阅或原有手动工具。生产中心 Auto 由 Go 记录自动校验结果，人工审核只用于仍处于手动模式或已挂起的旧任务。

- 主编辑器连续对话复用原`input.editor`/`plan_editor_edit`/Go持久任务，使用可选conversation/inspectFrames/parentTaskId，不新增节点kind、队列、可编辑Store或EDL字段。Go读取当前工程和最多12轮本工程历史；完整回复严格解析message/proposal，问答proposal=null只读，剪辑建议仍经原PrepareAssistant/OperationPreview/confirm。模型失败暂停，由操作者显式重试/换服务，查看/重开/确认不重发。Python仅从Go传入且摘要匹配的本工程常规媒体抽取最多8张960px JPEG，经唯一Gateway的OpenAI/Anthropic/Gemini图片输入适配；每次发送复核文字与frames授权、analyze-video预算，保存源定位时间/图片SHA和真实回执。抽样不代表完整视频检查，不发送音频、不假称ASR/语义高光或模板成片已完成。旧同步ai-edit保留为高级工具，仍只依赖文字/字幕。详细合同见AI_WORKFLOW.md。

- Motion Studio 外部助手由随桌面包发布的 Go 可执行文件提供 stdio MCP。Go 保存当前工程的命名授权和仅含名称的备份。本机私有连接文件存储每会话令牌，客户端配置只包含文件路径和工程授权 ID。项目切换、撤销和恢复均经过同一编辑队列。外部提交复用 MEP、轨道锁、保存、回执和撤销，依据授权记录写入来源。

- Motion Studio 自定义 frame(t) 图层将 Acorn 语法树编译为有限的纯计算。浏览器、桌面渲染、帧复用及工程包校验共用实现。项目和版本保留源码，执行时只读时间、进度和图层参数，输出坐标、缩放、透明度、旋转及文字。禁止直接执行源码、访问宿主资源或在代码中加入不确定行为。

- Motion Studio 画布图层的可见范围由 start/end 控制。可选 animationInSec 与 animationDurationSec 保留源动画时间，未裁切的旧图层仍从起点播放。裁切、分割和实测波纹剪辑保留留存画面的进度。预览、缓存和桌面渲染共用时钟。画布图层锁定独立于动效镜头，重叠图层按原堆叠顺序合成。

- Motion Studio 试渲染检查最多 32 张关闭字幕后截取的同帧 JPEG。离屏 Chromium 的本机 Tesseract Worker 使用随构建分发的简体中文与英语模型，只提取画面文字边界。Go 负责字幕与文字边界比对，并返回时间点、覆盖数和提醒。图片留在离屏渲染会话内，识别文案不进入回执或外部服务。Worker 单独允许编译 WebAssembly。

- Motion Studio 成片区间混音使用工程时间。Go 从试渲染的已解码声音测量相邻持续有声段的 RMS，返回可复核的衰减建议。用户点选修复后按试渲染版本用 MEP 原子保存，再试渲染复查。保存的非重叠范围在试听和导出使用同一振幅规则，端点向区间内渐变最多 80 毫秒。Go 生成逐样本混音滤镜，整片校准在区间混音之后。旧工程缺省无区间调整。

- Motion Studio 导演的画面高光由 Go 读取已登记视频，测量源范围内场景切点，并抽样最多四个候选、每段两帧。TS 仅把 Go 返回的 JPEG 与无路径标签传给既有 Python Gateway，复核文字、关键帧授权和预算。保存时复用签名 MEP、源摘要复核和整批撤销。回执记录采样位置、图像摘要、覆盖候选、模型与真实用量。视觉抽样与字幕高光分别标记依据。

- AI的keep允许同一原片段出现多个互不重叠的源范围；Go先对未分割字幕校验完整句边界，再复用原split/trim/delete/move编译成真实原子批次。派生片段ID由原片段与源范围稳定推导，重开方案不重发模型。锁定/必留、独立音轨、绝对时间字幕及声音渐变约束保持；不能通过先分割来绕过完整句校验。仍须整体OperationPreview确认，不新增EDL字段或第二个Store。

- 主编辑器持久剪辑方案复用Go workflow的`input.editor`与`plan_editor_edit`；快照包含目标/功能、服务/模型、工程及源素材SHA-256。Python唯一Gateway请求完整文字回执，Go校验并保存，不另建队列或Project Store。已保存方案经私有detached prepare重建原OperationPreview，确认前再验源文件，确认不发模型；历史保留assistantTaskId。失败/在途暂停/重启不得自动重放，换服务或模型必须明确人工retry。后续M1.2已把对话字幕组合接到同一持久工作流，仍按兼容发布/显式开关启用；真实长素材验收未完成，不据此关闭整个R01。新工具先兼容发布，后启用默认入口。

- 编辑器统一 `ai-edit` 入口复用原 OperationService：Go 生成脱离 Store 的上下文与原子裁切/排序/字幕命令，TypeScript 只协调已有 ASR 和文字请求；所有模型仍走唯一 Python Gateway，按所选功能分别复核文字/音频授权与当前预算。确认只提交预览 ID，不重发模型；取消不写工程，确认后整批撤销/重做。仅依据字幕/素材信息，不声称视觉理解；无法保留完整台词或锁定/必留内容时让操作者调整。结构改动遇独立音轨或绝对时间字幕须明确拒绝，不能静默失同步；字幕可单独处理。
- `ai-edit` 返回 Go 校验后的完整方案说明、片段源范围/顺序/原因和字幕数量。无实际变化也是有效的只读方案，关闭即可，服务端必须拒绝将其确认写入工程。仅接受完整JSON或整体JSON代码围栏，不能补齐/截取损坏片段；Python Gateway识别供应商长度截断/拒绝，不将半份内容交给执行器。可选NDJSON仅为现有预览请求的阶段传输，心跳不是进度，客户端停止/断开取消在途准备；不自动重发，也不是持久任务队列。已确认方案随原历史保存，未确认结果不写第二个Store。
- 有工程时音乐、字幕/翻译、创作/配音、参考、设置及任务/导出复用同一工作台的播放器、时间线和属性栏。手动校对仍走原原子保存，时间点可定位原播放器；工具懒加载失败由局部边界处理，不得卸载整个编辑器。AI 编辑结果保留工程版本、差异与原子记录。
- 音乐对齐画面结尾由 Go 按 EDL 刻度为所选独立音频生成非波纹尾部裁切，按需收短原淡出。画布对照试听及整批确认复用原 OperationPreview，锁定和必保片段拒绝裁切。详见 docs/EDITING_PROTOCOL.md。

- `services/backend/internal/workflow` 是 AI Auto Production 任务/模板/Agent 会话元数据唯一权威，持久化于 workspace/production，不拥有工程内容、不打开第二个 editor.Store。在本地检查之外，已登记 generate_script / generate_storyboard 策划工具及 generate_voice 配音工具及generate_publish_copy发布文案工具，输入/输出均校验 Schema，经私有本机传输接 Python 唯一 Gateway，每次发送复核 Go 文字授权。Auto 模式校验后直接保存，配音默认 Auto，生成后可试听；音轨导入复用原 OperationPreview，不声称已交付完整三模式编辑工具与自动成片。状态/调用 ID/权限/输入先落盘，再调用；实际回执/Token/未知价格及审批持久保存。最多两任务×两节点并发；模型失败或中断暂停且 requiresRetry，resume 不得重放，必须明确 retry（最多三次）或取消。新编辑工具仍须接现有 OperationPreview，禁止把只读恢复语义用于远程提交。工作流及凭据故障须与专业编辑器隔离，详见 docs/AI_WORKFLOW.md。

- 配音仅由 Python Gateway 的 OpenAI 兼容 audio/speech 适配调用：服务需显式 supportsSpeech 和当前文字授权，发送前复核 Go 预算；未知价格且有上限则阻止发送，不重试或自动切换。正文≤3000字、PCM WAV≤16MB/300秒；Go 完整解码/测量/SHA-256 后保存 production/media/<已落盘callId>.wav，仅从已成功任务回执解析下载，不接外部路径。任务中断不重放；迟到结果丢弃。音频导入仍走原上传→Go PrepareImport(audioRole=narration)→OperationPreview→confirm，按音频轨末尾追加、音量100%，可撤销重做；不得直接写工程或把提示音夹具当作真实供应商质量验收。

- 已审核脚本衔接配音复用voice-narration任务：仅Go从成功策划任务的generate_script回执及与之匹配的直接审批解析完整narration；复核来源revision/当前工程SHA，不接受客户端注入正文或自动截断。派生AgentSession.scriptSource保存任务/节点/版本/回执和正文SHA，重启保留；创建只落盘pending，正常start才经原Gateway复核预算/授权并发送。原策划/工程不改，不重新生成脚本；仍独立试听审核和OperationPreview入轨，不代表文章自动成片已完成。

- 已审核配音的持久转写复用原Workflow Engine与Python transcription：仅从成功generate_voice及直接审批创建，原WAV与已导入工程音频副本完整SHA一致，≤16MB/300秒。voiceSource保存任务/版本/节点/回执/音频摘要和素材ID，pending任务绑定导入后的当前工程基线；客户端不得注入路径或字幕正文。transcribe_audio使用独立音频授权，Python每次复核Go的transcribe-audio预算，失败暂停、明确重试，缓存与回执重启保留。已审核回执由Go调用原TranscriptCommands返回detached命令，App仅传taskId/nodeId经production-captions预览/确认入轨，不直接保存工程或重发ASR。新工具先兼容发布后再启用默认模板。

- 分镜组合复用Go workflow的已审核脚本→分镜→派生配音→转写来源链，以及原ApplyCommands/OperationPreview；不请求模型、不另建时间线Store。导入图片或校对字幕后可基于当前工程创建新预览，必须重查所有原审批/回执/来源摘要，并绑定当前完整工程SHA和任务revision；不能将旧任务审批当作新工程编辑授权。仅PNG/JPEG工程副本，逐镜手选、默认按实测完整配音长度的策划比例分配（非语义对齐）；总长冲突明确拒绝。只重排已选图片片段，拒绝视频/未选画面/锁定/必保/图片关联字幕冲突，原配音从0秒完整且仅一次，已有配音字幕完整保留；无配音字幕时复用已审核转写。来源与选图/时长随原子历史保存，取消不写工程，确认可撤销/重做。

- GPT图像只经同一Python Gateway的images/generations，每次从当前Key的真实models列表选择已返回的gpt-image模型，优先gpt-image-2.5、gpt-image-2；独立imageModel不覆盖文字model。须显式supportsImageGeneration/当前文字授权，发送前重查Go预算，未知价格且有上限则阻止。只接受单张1024×1024内嵌PNG≤16MB，不跟随外部URL；Go完整解码/摘要/原子落盘并从成功回执解析受保护读取。Copilot/Auto仍人工审核，导入沿用原上传/OperationPreview/confirm，可取消/撤销/重做；暂停或重启不自动重发。新工具先发布兼容识别，再启用默认模板；模拟PNG验收不得冒充真实模型出图质量。

- 发布文案人工校对仅随其直接依赖generate_publish_copy的approve保存，原始模型回执和实际用量保持；不得把校对内容注入其他审批、冒充视频理解、封面图片或对外发布。仍使用任务revision/工程哈希/原子任务保存，文案不写Project或绕过EDL编辑协议。

- 语音转写由 Python `transcription` 工作流经唯一 Gateway 执行：工程副本、真实 FFprobe/FFmpeg、300 秒音频分段、真实分段时间戳。每次分段前重查 Go 当前音频授权；失败停止，不自动重试/切换。缓存只存分析结果，不拥有时间线；以素材内容哈希/服务地址与模型/语言/算法版本隔离，操作者重试可复用。Go 将源时间映射到裁切/分割后片段，保留旧字幕与校对状态，结果必须审阅确认后入轨。
- 声音淡入淡出复用Clip的可选audioFadeInMs/audioFadeOutMs和EDL整数audioFadeInTicks/audioFadeOutTicks，旧工程缺省0；线性振幅渐变相对裁切后片段，合计不得超过片段时长。Go原子setAudioFades沿用预览/确认/历史；分割保留外侧两端，落在渐变区的分割或无法容纳渐变的裁切明确拒绝，不重复淡入淡出。播放器按音频时钟调度同一振幅规则，FFmpeg在时间线延迟前执行；适用原声、视频替换音频及独立音频轨，不依赖模型。
- 导出 EDL 的可选 `render.subtitleMode` 为 sidecar（旧文档默认）或 burn-in；该选择是本次导出设置，不新增可编辑工程副本。Go 用同一 ASS 样式生成实际导出预览与烧录 MP4，同时保留 SRT。字体按系统解析；超出支持样式/最大行数明确拒绝，不静默截字。播放器 DOM 字幕为编辑预览，最终排版以 FFmpeg 导出预览为准。
- 本地成片检查复用 Go editor 媒体工具链，由 workflow 的 inspect_export 节点只读最近已完成且登记在本工程 exports 的 MP4；完整解码、前后 SHA-256、时长/画幅/音轨、黑场/冻结候选及原声道样本峰值/RMS、EBU R128响度/真峰值与削波候选保存到任务。候选不是确定错误，人工复核只保存报告，不修改视频或伪装全部质检通过。检查失败/超时不生成通过结论；字幕安全区/同步、语义与自动修复仍未交付。

- 发布资料包由Go workflow派生打包，不拥有第二个工程Store：仅使用成功任务的已审核文案、本工程最近登记完成的真实MP4/对应SRT、指定时刻JPEG和完整解码质检。任务revision/工程哈希复核；同请求稳定ID复用，ZIP及文件清单持久化并可重启读取。下载校验完整摘要并复用原会话/精确媒体Cookie/Range，不传路径或查询Token，不自动发布或删除已有交付。同步打包未完成时需人工重试；ZIP已提交而记录未提交的崩溃可在列表/同请求时从完整清单与原审批校验恢复，不重发模型。仅回收production/deliveries内匹配本应用命名且超过24小时的常规临时文件，保留ZIP/记录/源文件与符号链接；详见AI_WORKFLOW.md。

- 人工发布记录仅为操作者申报，不是平台核验或自动发布。Go workflow在production/publications按资料包ID及SHA-256保存独立有界审计，避免ZIP描述记录恢复丢失历史；复用原任务/操作者/会话，不拥有工程内容。写前校验真实包/任务归属、revision及requestId，原子保存、最多64条，失败不得覆盖或自动重放；旧版忽略此派生目录，坏记录不阻断专业编辑器。只有Bearer可读写，不能扩大资料包媒体Cookie权限；不访问链接、外部账号或模型，不修改Project/EDL/ZIP。

- 本地源视频画面切换检测复用Go媒体工具与原工作流，仅读本工程ready视频，前后SHA-256/源时间可追溯；不是语义场景或高光，不自动切时间线。新增持久节点kind须先发布兼容读取/执行代码，再启用默认模板，保证紧邻上一发布可回滚；不得让新模板使旧版生产中心加载失败。
- 时间线的「按镜头分割」复用 Go 本地画面切换检测和原 atomic split。只接收当前工程片段 ID，按源时间生成可审阅的切点，保存前再次检查源 SHA-256。逐步执行、确认、撤销和切点定位沿用现有协议。无可用切点时返回只读预览。

- HTTP 内容编辑必须经 `OperationService.prepare/imported → OperationPreview → confirm`。包括导入、分割、裁切、移动、复制、删除、锁定、声音、画幅、字幕、角色与分镜、EDL 恢复、撤销重做。不得新增直接修改工程的 HTTP 编辑路由。
- 本地去停顿由 Go 生成完整候选源范围。逐段跳过只允许引用当前预览内的候选 ID，复用原检测结果并通过 Go 重编原子操作。成功才替换预览，失败保留旧选择；确认前验证源摘要，确认后将候选及选择写入原工程历史。未确认选择继续使用原暂存恢复与过期规则。
- 日常手动编辑以用户手势作为授权，客户端收到预览 ID 后自动提交 confirm 并保存，不弹确认、不请求 FFmpeg 对比帧，也不逐次显示成功通知；撤销/重做同样直接生效。仍保留服务端暂存、冲突校验和原子保存，不新增绕过协议的路由。
- 服务端保存确认结果后才替换 live 工程；过期、工程变化、错误批次不得部分提交。重复确认幂等。确认日志一批一条。客户端从准备到保存期间保持请求互斥，失败后重读工程并恢复输入；不得因响应丢失自动重放命令。
- AI 剪辑、转写、翻译与分镜结果通过校验后直接保存。已保存剪辑任务以 taskId 去重，提交复用服务端预览 ID。手动恢复 EDL 可查看真实前后差异。预览服务不可 dry-run 视频生成、付费任务提交或导出。
- 服务绑定并授权成功后，不逐任务或逐付费步骤重复询问费用；记录真实用量，未知价格不冒充实际账单。用户主动设置的预算上限必须遵守。
- Agent 策划尚无可信文字单价/调用额度上界；每次模型发送前由 Python 向 Go 当前 settings 复核 `operation:production-planning`，存在预算上限则返回 budget_unknown 并暂停，不发送请求、不修改预算或虚记零费用。该拦截不代表统一价格注册表/费用账本已完成。
- 绑定服务时分别勾选文字/字幕、音频、视频关键帧的发送授权，视频生成另需生成任务授权；保存后在该服务范围内自动使用，不逐任务重复询问。实际授权由 Go 检查并由 Python Gateway 复核；`src/core/permissions.ts` 用于界面/迁移适配视图，聚合开关仅为旧配置兼容摘要。旧配置保留原范围，旧客户端漏传细分字段只能保留或撤销已有授权，不能扩大授权。设置必须先成功落盘再发布生效；撤销停止后续内容发送，不能撤回已发送内容。
- 模型失败时暂停相关任务并说明原因，保留已完成结果，由操作者选择重试、更换已授权模型或取消；不得自动重试或切换供应商。提交状态不明时先核实远程状态，不能直接重发。已有未实现的恢复入口须在计划中如实标记，不得仅凭规则记录声称已交付。
- 已发生的远程请求与费用不可因取消或撤销伪装成已撤回。模型翻译与分镜结果先取得再预览，确认不得重复请求。
- 上传只操作工程中的副本，取消、过期、正常关闭清理未确认副本，源文件保持完整。
- App 前后画面通过同一 Go Renderer 的 operation 模式从暂存 EDL 生成真实 JPEG，保留裁切/淡入、独立字幕元信息；该模式允许空时间线/结果之外的黑场，导出模式仍拒绝无视频。TypeScript 仅传输与保存临时回执文件，不执行桌面预览 FFmpeg。前后画面只能由实际暂存时间线与 FFmpeg 生成；空时间线显示黑场，缺失素材报错。确认/取消先终止并等待画面任务再删临时文件；字幕叠加不代表 MP4 已烧录字幕。
- 协议细节及 API 兼容性变更见 `docs/EDITING_PROTOCOL.md`。

- 基础MEP ops转换由Go editor.PrepareBatch负责，只接完整{base,ops}和已登记asset://，1～100项，Go工程摘要匹配后一次真实执行/记录/最终EDL校验；未支持操作整批拒绝。该入口复用原batch-edit→OperationPreview→confirm，不声称完整MEP文件宿主或.motion运行时。Command的可选ripple=false只扩move/trim/addClip的非波纹语义，旧缺省沿用原波纹；仍同批最终校验、一步撤销，不允许外部代码/路径。
- 已批准预览的逐项执行由Go editor.ExecutionRunner管理有界临时快照，不是新任务队列或第二个可写Project Store。App只传previewId/控制/version；Go实际执行同一Command、核对批准的before/after与最终EDL，返回真实暂存时间线/回执。UI只读展示，原工程仍仅由OperationService.confirm一次落盘/一次撤销；未完成/失败/冲突不得保存，重读进度不自动推进或保存。取消/接管放弃全部未提交步骤，接管返回原工程手动编辑；重启不恢复临时执行、不自动重放，可重开原持久方案重新预览。每批最多1000项、最多20份/同工程1份、沿用10分钟预览和2MiB私有请求限制。新分割出的字幕/组ID由原ID和右片段ID稳定派生，保留所有已有ID。详见docs/OPERATION_EXECUTION_ACCEPTANCE.md和docs/EDITING_PROTOCOL.md。
- 浏览器刷新恢复通过认证的`GET /api/projects/:id/pending-operation`发现原OperationService暂存和Go只读view，不另建保存或恢复引擎。恢复不start/advance/confirm/请求模型，强制关闭自动审批并等待人工继续；ready也须明确保存。冲突/缺失Go状态只给重读或明确放弃，保存中拒绝放弃。沿用10分钟有效期；完整服务重启仍清除临时执行，不自动重放。创建新预览原本就会清理本工程旧预览，不能将旧版缺少发现入口写成必然阻塞至过期。
- 旧批次的逐项审阅使用原播放器画布。该路径的逐步审批默认手动，操作者可显式勾选自动审批、选择1～60整数秒（默认5秒）；每次执行version变化均重新等待，暂停/否决/后台或窗口失焦停止旧计时。倒计时不是执行进度，只有Go回执更新暂存和效果标注。否决暂停本批并保留暂存供审阅；修订按钮显式创建原工程基线的新conversation任务，旧预览关闭成功后才 start，修订方案校验后提交，不保存半批或跳过依赖命令。取消/接管语义不变，自动审批不授权模型重试或外部发布。见docs/CANVAS_APPROVAL.md。
- 对话ASR失败可显式“跳过字幕，继续剪辑”：按当前工程创建无transcription/subtitles=false的新原工作流，复核当前规划服务/画面授权，不重试ASR、不修改旧失败回执；旧任务仍保留供审计/人工取消。该入口不能被写成供应商语音接口404已修复。
- 对话可选transcription服务快照，复用transcribe_audio节点、Python原ASR分段缓存和Go原字幕映射；项目只在原整体预览确认后修改。新持久DAG先兼容发布、双平台验证后再默认启用；失败节点人工retry可显式更新未完成ASR节点服务快照，已完成节点保持原服务/回执。原音频授权/预算逐段复核，无Token本地编辑不受影响。细节及容量界限见AI_WORKFLOW.md。

- 多画面布局仍由原Project/Go原子命令保存：Clip可选videoLayer（0主画面、1～3上层）/box（1080画布像素x/y/w/h），缺省保持旧单轨满屏。派生EDL使用track-video及track-video-1～3/order，同层不重叠；声音暂保留单轨，跨层原声/替换音频由原监听器/Go混音。setVideoLayout、增删裁移、恢复、前后帧和MP4同步校验；波纹只作用同层，不静默重排其他层。旧范围规划器遇布局明确拒绝结构重排，保留字幕与手动编辑。兼容版242dfe0已通过服务器/两平台包内验收后默认启用；AUTO_STUDIO_VIDEO_LAYERS=0可关闭创建并保留读取/渲染。原overlay动作由Go准备命令，沿用预览/确认，不新建直接保存路由。MEP桥接支持set.box、add/move.track的受限画面子集：当前轨号0最上层，top新建上层，最多四层，bottom/旋转拒绝。不执行外部代码页，未支持任意多声音轨/动态模板。详见docs/VIDEO_LAYERS.md。

## 产品真实性与验证

- macOS 开发包须重新完整 ad-hoc 签名，DMG 挂载后和包内启动前均运行 `codesign --verify --deep --strict`，失败不得发布。资源完整性不代表 Developer ID 或 Apple 公证；缺正式证书时必须如实说明 Gatekeeper 仍可能拦截，不关闭安全机制。两平台发布报告还须包含统一 AI 剪辑/字幕的包内预览、取消/确认、撤销重做及真实 MP4 验收。

- 桌面分发复用 `.github/workflows/desktop-windows.yml`：Windows x64 原生 NSIS 安装、macOS arm64 原生 DMG 挂载后均须通过包内验收，并等待同 SHA 的完整验证。仅发布 job 拥有 contents:write；只允许显式列出的安装包/无密钥报告/摘要清单进入 Release，不上传整个工作区。先上传草稿并核对 GitHub 资产 SHA-256，再一起发布；已发布版本不可覆盖，较旧/分叉构建不替换最新入口。README 使用稳定的 latest/download 链接，私有仓库、平台架构及未签名状态须如实标注，详见 docs/DESKTOP_DISTRIBUTION.md。
- 没有 AI Token 时本地导入、专业编辑、字幕校对、EDL / SRT 下载和 MP4 导出必须可用。
- 不用占位素材、虚构波形、假翻译或假进度冒充真实功能。测试可使用明确标注的夹具与本地模拟供应商。
- 保持现有工程格式、应用内部标识和数据位置兼容，避免改名后丢失工程或凭据。
- ClipForge 工作台录屏由 Electron 主窗口 capturePage 采集，FFmpeg 输出本机暂存的无声 MP4。明确启动后显示录制状态，按系统空闲和暂停状态决定是否采集。完成后沿用本地素材导入，入轨仍按现有时间线保存规则。
- Electron 主实例每次启动在加载工作台前清理默认会话的 HTTP 缓存与 JavaScript 编译缓存，保留工程目录、凭据、Cookie 和本地设置。缓存清理失败记录警告后继续启动，重新打开窗口沿用当前会话。
- UI 文字不得小于 12px；遵循既有设计变量，确认浮层需保留可见的取消与确认操作。
- 完成开发后运行 `npm run test`、`npm run test:go`、`npm run test:python`、`npm run build`；协议变化另检查生成文件漂移。交互变化需要实际浏览器验收，桌面依赖变化需打包启动。区分自动化、本机界面、真实供应商、Docker 和 Windows 实机验证。
- Go 工具链可在 PATH 或本地 `.tools/go`；Python 使用 `.venv` 与锁定 requirements。工具链、缓存、测试工程和凭据均不提交。代码保持严格类型，禁止用 any 或忽略异常绕过核心校验。
- 更新 `docs/DEVELOPMENT_PLAN.md` 的真实完成状态。仅规则或架构变化时改本文件和技术协议；不要把路线图能力写成已实现。
