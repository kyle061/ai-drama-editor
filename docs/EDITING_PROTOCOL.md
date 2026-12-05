# EDL 与确认编辑协议

2026-11-17 引入。保留现有 Project、Command、Engine、Store 和 formatVersion 1；新增的是服务端暂存与确认边界。

`GET /api/projects/:id` 等待原Store中该工程已排队的保存完成后才响应。导出结束后的状态不能先于工程落盘对外发布，否则立即创建Go成片检查会读取旧基线并误报workflow_stale。该屏障只等待原保存队列，不写入工程、不重试任务；真实磁盘错误继续失败。

## 权威数据与 EDL

`Project` 是唯一权威。`toEdl(project)` 返回 `ai-auto-studio/edl@1`：工程 ID、单调递增 revision、画幅、fps、总时长、素材摘要、原始 Clip 与 Cue。单位全部为毫秒。clip 的源入出点和时间线起点保留，字幕继续通过 clipId / offsetInClipMs 或 absoluteInMs 绑定。素材摘要不暴露本机路径。

片头采用同一 Cue。可选 `style.animation = "fade-in"` 从字幕起点开始线性淡入 300 毫秒，省略时为静态。播放器用时间线播放头求透明度，Go 使用同一时间语义为导出预览和 MP4 烧录生成 ASS；SRT 继续保存时间与文本。原 `opening-title` 预览支持可选 `cueId`，指定零时刻首个主画面上的绑定顶部字幕时原子更新该记录，省略时创建；更新请求省略动效会设为静态。旧工程和旧 EDL 读取兼容，写入新动效后的 EDL 需要支持此字段的新版本。

`style.animation = "tech-line"` 是绑定画面片段的顶部科技标题。播放器和 Go 的 ASS 渲染使用相同的标题位置、直角框、折线与扫描时间。顶部框随标题淡入、淡出，扫描光依播放头移动。导出预览和 MP4 即使选择旁挂字幕也保留此视觉效果。对白 SRT 排除科技标题。批量字幕样式保留原科技标题；标题文字、时长和动效通过原 `opening-title` 编辑。编辑后仍能用原子撤销。

`style.animation = "tech-flow"` 的顶部视觉 Cue 随画面片段移动。EDL 的 `style.techFlow` 保存 1–5 个单行节点、起始编号、六位十六进制线条色、线宽和速度。Go 校验显示范围和文本。播放器及 Go ASS 以相同的播放头时间计算淡入淡出、折线和节点亮度。导出预览和旁挂字幕模式仍渲染流程图。对白翻译、术语校对、统一样式及 SRT 跳过流程图。页面的标题与样式通过原有 `edit → updateCue → confirm` 保存，并可单步撤销。

文章任务与专业编辑器的 Go 导出共用图片镜头复用。连续静态 PNG/JPEG 主画面按第一个不早于 EDL 切点的视频帧分段。局部 ASS 事件使用原工程时间，封装沿同一分数帧率的连续时钟拼接。缓存以本工程 ID、实际图片 SHA-256、输出尺寸、帧数、帧率、裁切、淡入和相关字幕及动效渲染数据标识已编码的无声镜头。内存容量上限为 96 MiB 和 256 段，随 Go 服务退出释放。独立音轨依当前时间线重新混音，文章素材摘要继续复核，成片继续输出独立 SRT。对白重叠、画面间隙、混合视频或多层画面沿用原渲染流程。

`GET /api/projects/:id/edl` 保持旧 @1 返回；`GET /api/v1/projects/:id/edl`（或旧路由带 `?version=2`）返回校验后的 2.0 协议。新协议使用 35280000 ticks/秒、分数帧率与稳定 asset:// 身份，通过 `src/core/protocol.ts` 在现有 Project 上适配，不引入第二份状态。详见 EDL.md。

界面下载新 EDL，支持同工程与已登记素材的确认恢复。不是 CMX3600 或 Premiere 工程互通，不带媒体文件。当前多轨执行、高级速度及效果等能力边界详见 EDL.md，不能静默丢弃未实现字段。

## 操作生命周期

1. 已有 POST `/edit`、`append`、`duplicate`、`update`、`undo`、`redo`、`storyboard`、`shot`、`characters`、`add-cue`、`translate`、`cite` 和 `/upload` 返回 `OperationPreview`，不返回已变更 Project。**这是 HTTP 客户端需要适配的响应变更**；本仓库界面已同步适配。
2. OperationService 克隆工程，在 PreviewStore 上复用既有 Engine 和 applyCommands，PreviewStore.save 不写磁盘。原子命令全部成功后才产生预览。
3. 预览包含 kind、protocolVersion、id、projectId、action、label、baseRevision（完整工程 SHA256）、createdAt、expiresAt、before/after EDL、真实 changes 和 warnings；新增 projectRevision、pending 状态、steps 与 operations。每个实际命令生成受影响前后片段/字幕的记录，确认后随工程历史持久化。客户端修改返回对象不会影响服务端暂存结果。
4. 日常手动编辑（含导入、属性、字幕校对、撤销重做）由用户操作直接授权；客户端收到预览后自动提交确认，不展示浮层、不请求对比帧。AI 翻译、AI 分镜结果及 EDL 恢复展示变化并等待整体确认；本地段落拆分直接保存。`POST /confirm-operation` 仅接受 `{ "previewId": "op_..." }`，多余字段拒绝。服务端验证所属工程、有效期与完整工程指纹；随后先保存 draft，再发布到 Store.projects。
5. 一个确认批次增加一次 revision、一次确认日志和一个已有 undo 快照。undo / redo 同样经过服务端暂存和原子确认，客户端自动提交；工程设置也进入可恢复快照。旧快照没有 profile 时仍兼容。
6. 重复确认根据已持久化的 history ID 幂等返回，避免网络重试或应用重开后重复分割。客户端重试必须保留原 previewId。
7. `POST /discard-operation` 接受同样的 ID，不修改工程。取消时页面恢复字幕、名称和属性草稿。
8. `POST /restore-edl` 接受 `{edl}`，通过同一准备/确认流程恢复内容、工程名、画幅和帧率；保留当前真实素材登记，revision 继续递增，允许撤销。拒绝其他工程、缺失登记和未实现的通道状态。

### 音乐对齐视频结尾

`POST /api/projects/:id/fit-music` 接受 `{clipId}`。协调器调用 Go 私有 `POST /api/v1/editor/music-fit`，按当前 EDL 的最后画面刻度生成所选独立音频片段的非波纹尾部裁切命令。音频入点、音量、淡入和后续片段位置保留。短于画面的片段无需对齐。锁定、必保、可保留时长不足 40 毫秒或淡入已经超出可保留时长时拒绝。原淡出超出新片段时先收短淡出。绑定字幕随原裁切规则更新。

画布复用原时间线音频引擎分别播放原音轨与裁切结果。实际影响包含在原 OperationPreview 中。只有确认预览才写入工程，取消保留原工程，已确认的变化可整批撤销和重做。全程使用本地素材与 EDL，无模型请求。

### 本地停顿候选的逐段审阅

`POST /api/projects/:id/rough-cut` 返回原 OperationPreview，新增可选的 `roughCut`。其中包含检测选项、Go 生成的候选 ID、原片段与素材 ID、原始检测源范围、留白后的实际拟剪源范围、原工程时间线范围，以及已跳过的候选 ID。所有时间单位为毫秒，播放定位使用原工程时间线范围；成片时长来自实际编译后的时间线。

`POST /api/projects/:id/rough-cut-selection` 只接受 `{previewId, excludedIds}`。后端读取当前尚未确认的原始候选与素材摘要；Go 重编剩余原子操作，选择调整复用原检测结果。新预览就绪后替换原 ID；无效选择、失败或取消保留原预览。全部跳过时保留列表并允许重新选择，确认入口拒绝无变化写入。确认时再次核对源摘要，整批写入工程，历史记录保存候选和选择，支持一步撤销和重做。源摘要留在服务端暂存，本段协议保持原 Project/EDL 版本。

## 真实画面预览

`POST /preview-frames` 只接受 `{previewId}`，从暂存的前后工程生成实际 JPEG；`GET /operation-frame?previewId=...&side=before|after` 返回登记画面，沿用会话和媒体 cookie，并校验有效期/工程指纹。空白为 FFmpeg 黑场，素材缺失报错；焦点裁切/淡入与导出共享过滤器，字幕仍为预览叠加。

取消、确认、过期、关闭时先终止并等待画面任务，再删除文件。任一画面失败也等待另一侧写入结束才清理，防止晚写残留。静帧不替代音频试听或完整动态渲染。

## 冲突、失败和文件

- 默认预览 10 分钟有效。同工程准备新操作会作废旧预览；最多同时保留 20 个工程的预览。
- `preview_missing`、`preview_expired`、`preview_stale` 返回 HTTP 409。客户端停止确认并重读已保存工程、恢复输入，不自动重新准备或重放命令；需审阅的结果仍须重新取得用户批准。
- 磁盘保存失败时 live Project 与已有磁盘文件保持不变；有效期内可重试同一 ID。确认进行中锁定暂存结果，避免到期清理上传文件；并发确认共用一次保存。
- HTTP mutation 锁维持同工程请求互斥；Engine 保持原有运行任务互斥。异步任务改变工程也会导致旧预览失效。
- 真实媒体先写入工程 imports、经 FFprobe 探测，可生成缩略图，但未确认前不加入素材库或时间线。正常取消、过期、服务关闭清理暂存副本与缩略图；原文件不改变。
- App 导入准备实际调用 Go `Renderer.PrepareImport`，仅接收当前工程 imports 副本与不可变快照；媒体复用 Inspect / ApplyCommands 返回真实 registerAsset / addClip 记录，字幕复用 addCue。Go 不另开 Store，不提交 project.json；原暂存 ID 的确认、冲突、幂等、历史和撤销边界不变。
- SRT / 纯文本 WebVTT 必须全文件校验后整批应用，UTF-8 / 8MB / 映射后 5000 条上限；格式或锁定错误不部分导入。字幕文件时间是时间线时间：跨视频剪切点拆成独立 clipId/offset 绑定，间隙/片段外部分保留 absoluteInMs；每片独立 groupId，防止校对或翻译误改另一片。VTT 样式、位置、标签、说话人及时间映射明确拒绝，未宣称完整 WebVTT 排版或 ASS 导入。
- 预览暂存在内存；进程重启后需要重新操作。崩溃或强制终止可能留下未确认上传的孤立副本，当前不做自动扫描删除，避免误删既有工程文件。工程本身不会应用未确认编辑。

## Model Gateway 与边界

ModelGateway 复用原有供应商适配、授权范围、超时、Key 存储与错误脱敏；`AI` 只是兼容别名，没有第二套模型实现。

翻译与 AI 分镜在准备预览时通过 Gateway 获取真实结果；取消仅放弃本地修改，请求可能已产生费用。确认复用暂存结果，不再发起模型请求。未配置模型、授权或在线 Key 时明确报错，不能生成假译文。

本地导入、手动编辑、校对和导出不依赖 Gateway Token。自动剪辑 `/plan → /start` 保留已有整体方案批准、未来三步和暂停流程；真实视频生成与导出不可作为本协议的试运行。`analyze` 只更新分析信息，不修改时间线。


## 统一 AI 剪辑与字幕预览

`POST /api/projects/:id/ai-edit`（版本前缀兼容同现有路由）输入：

```json
{"autoCut":true,"subtitles":true,"goal":"保留完整表达并精简","durationMs":60000,"language":"zh"}
```

至少选择一项功能；目标时长1000～3600000ms，语言为空表示自动识别。严格拒绝未知字段。此请求只生成原 OperationPreview；真实前后帧/EDL差异审阅后，仍用 `confirm-operation` 提交预览ID，或 `discard-operation` 放弃。取消、出错、来源冲突不提交工程，确认幂等且一批历史/撤销。HTTP不增加直接修改时间线的捷径。

Go新增私有 `POST /api/v1/editor/assistant/context` 与 `/prepare`：只接收工程副本及输入/转写/模型回执，返回上下文或detached原子结果，不保存Project、不拥有Store；沿用本机随机Bearer、Host/Origin边界，不能进入公网转发白名单。Go决定可用素材、模型结构与合法编辑范围，TS仅调用原Gateway与原暂存/确认。所有模型失败直接返回原因，由操作者调整或显式重试；不能自动重发付费请求。已产生请求不能因取消伪装撤回。


### 完整方案和阶段流增量（2026-11-19）

`ai-edit` 的原JSON请求/响应保留。OperationPreview可选 `assistantReport` 保存Go校验的summary/summarySource、全部clips（clipId/assetId/name/sourceInMs/sourceOutMs/timelineInMs/reason）、removedClipIds、durationMs和subtitleCount；来源名称是工程素材名，不含本机路径。模型说明上限12KB、单片段原因2KB、最多100片段；旧回执无summary时明确使用validated-result汇总，不伪装模型说明。确认时报告随同一HistoryEntry保存，后续编辑以当前时间线为准。

合法方案没有内容变化时仍返回 `readOnly:true` 及完整报告；没有伪造原子记录，confirm-operation明确拒绝，客户端关闭走原discard。取消不写工程。只接受完整JSON或一个整体JSON代码围栏，不修补半份JSON或提取混杂解释中的片段。Python检查供应商finish_reason/stop_reason/finishReason，长度截断和拒绝直接报错，不重试、不执行。

客户端可发送 `Accept: application/x-ndjson`。仍是同一个原子准备请求：progress事件含checking/transcribing/planning/validating/ready及真实阶段/服务/模型；result只携带完整OperationPreview；error保留原因/code。heartbeat仅保持传输，不虚增进度。HTTP200表示流已建立，只有result表示准备完成；连接结束未收到result视为中断，不能当作成功或自动重放。客户端停止/断开通过AbortSignal取消Gateway/FFmpeg准备，已暂存但未交付的结果丢弃；原工程保持。已发生的供应商请求/费用不能撤回。此传输不新增持久任务、自动恢复或第二个Project Store。


## 单一原片段的多范围AI选取（2026-11-20）

`keep`按成片顺序允许重复引用同一现有clipId，每项为不同且互不重叠的源入/出点，总数仍最多100。重复/重叠、越界、短于40ms或截断完整字幕均整批拒绝。锁定/必留原片段仍必须单段完整保留；独立音轨和绝对字幕的结构改动拒绝保持。

Go在分割前对原始字幕/转写映射校验断句；按源时间倒序调用原split，以稳定派生ID形成可编辑片段，再调用原trim/delete/move完成删减和排序。全过程只准备detached结果；原OperationPreview确认才写唯一Project Store，确认不请求模型，取消不改工程，整批撤销/重做保留。保存方案重建得到同样片段ID和报告；音量、焦点、原声与既有字幕校对沿用原子操作规则。EDL Schema和HTTP请求形状不变。

此能力只是单源多段执行，不代表视觉理解、自动B-roll、动态图文模板或完整Agent编排已交付。验收见[AUTOMATIC_CUT_EXECUTION.md](AUTOMATIC_CUT_EXECUTION.md)。

### 2026-11-20：对话建议的确认边界

`POST /api/production/editor-conversation`只创建持久对话任务，不直接编辑工程；只读回复不产生可确认预览。对话的proposal经Go原范围校验，沿用`POST /api/projects/:id/saved-ai-edit`→OperationPreview→confirm。确认不请求模型，原工程/源摘要保护、整批历史/撤销重做保持。私有prepare-editor不加入公开白名单，Project/EDL格式未变。抽样画面/发送授权合同见[AI_WORKFLOW.md](AI_WORKFLOW.md)。


## 基础 MEP ops 转换

GET `/api/projects/:id/batch-context`返回去路径/凭据的素材与片段视图、秒单位、完整base和能力边界。POST同工程`/batch-edit`接`{base,ops}`，仅传原OperationService给私有Go`/editor/batch/prepare`，不会直接保存工程。Go严格拒绝未知字段/不支持操作/缺失或冲突base/锁定/越界/最终重叠；同批临时重叠可由后续move解决，不发布中间状态。

支持cut（成片秒；右ID old-cutN）、move、remove（默认不波纹）、set.at/time/volume（最大2），以及仅引用已登记asset://的add。move/trim/addClip使用原Command可选ripple=false，缺省仍是既有波纹行为；所有差异和AtomicOperationRecord来自同一次执行。源码不执行file/page/JS/HTML，不导入任意路径，不改速度或额外轨道。与完整MEP在add.src、本机文件单/密钥/心跳/look/整单撤回等方面仍有差距，不能宣称MEP1符合。

所有批次整体预览确认，一次历史/撤销；确认幂等、取消不修改。UI每组三项展示实际记录/参数/定位，区分待确认与已保存；翻页只是审阅，不是模拟逐步执行。无AI Token也可用此本地桥接；外部模型是否真实执行/费用仍由其自身服务负责，本App不代为发送复制的上下文。

## 已批准方案的真实逐项执行

画布审阅与逐步审批更新见[CANVAS_APPROVAL.md](CANVAS_APPROVAL.md)：API/Command/EDL契约不变，整体批准后可手动逐项或显式倒计时批准；否决pause，修订经原持久conversation任务重新预览。自动审批不替代源范围/预算/权限校验。

OperationPreview可选`executionAvailable`仅在Go核实可执行时为true。App整体确认一次后，在原工作台显示`POST /api/projects/:id/operation-execution`的真实暂存回执；正文严格只接`previewId,action,version?`，action为start/advance/pause/resume/cancel/takeover。`GET`同路由加previewId只读当前进度，不接受命令、源路径或客户端时间线。版本不符拒绝推进，不自动重放；来源仍是服务端原预览。

私有Go传输使用`/api/v1/editor/execution/{check,start,view,advance,pause,resume,cancel,takeover,result,discard}`，沿用独立本机Bearer/Origin限制、2MiB JSON上限。ExecutionRunner最多20份、每工程1份、每份最多1000个已校验Command，寿命沿用原10分钟预览。它不是持久任务/队列或工程Store；工程格式、EDL2和持久工作流节点不变，无需新持久格式兼容发布。

start绑定原快照/批准结果/操作回执；advance实际调用Go原apply，核对本步受影响before/after再返回cursor/version、当前clips/cues及实际last回执。参数和目标不匹配、未知命令、失败一律停止；中途可暂时重叠，只有最终完整EDL与批准结果一致才ready。分割字幕的新ID由原字幕/组ID及右片段ID稳定派生，不改已有ID。

浏览器刷新可用`GET /api/projects/:id/pending-operation`发现本工程原预览；返回`null`或`{preview,committing,execution?,conflict?,executionError?}`。沿用Bearer/工程归属、Store保存屏障和10分钟清理；响应为克隆副本，Go仅执行view，不新建执行或修改工程。恢复前重读基线；客户端使用原预览ID/真实version关闭自动审批，running保持停止、paused保持暂停、ready等待人工保存。工程冲突或Go状态丢失不允许恢复，可重读或显式discard；提交中discard返回preview_busy，不能伪称已放弃。重新准备预览仍沿用既有清理旧预览逻辑。此能力仅跨页面刷新，不提供跨服务重启的暂存持久化。

原confirm-operation在执行开始后必须读取Go ready回执，复核原工程/源文件并通过唯一Store一次原子保存，实际记录随原历史保存。取消、接管、失败及进度查看不提交；保存失败保留ready回执供显式重试，不重执行Command或模型。接管回原工程手动操作，不把未批准的半批结果保存。UI断连停止发下一步，需人工读取进度再决定；读取ready结果也需人工保存，不能因GET自动提交。应用重启后临时预览/执行失效，原工程及持久分析方案保留，不自动恢复或付费重试。验收与限制见[OPERATION_EXECUTION_ACCEPTANCE.md](OPERATION_EXECUTION_ACCEPTANCE.md)。


## Motion Studio 的口播词锚点

Motion Studio 时间线的 `followCaptionWords` 开启逐词跟读。字幕 `words` 保留原文片段与绝对工程秒数。渲染仅在连续文本核对通过且时间有序有效时选亮当前词，起点包含、终点排除。未通过的行保留普通字幕。离屏缓存按可见词范围判断命中，烧录开关只控制导出画面。SRT 保留句时间与正文。

`POST /__motion/transcribe` 支持片段源入点、出点、工程位置及可选 `wordTimings`。已配置服务经 Python 原有转写入口处理，先用工作区素材登记核实路径和内容摘要。分段缓存按原供应商和模型、素材内容及词时间选项隔离，复用已有 Go 权限和预算检查。返回的词时间从源时间映射到所选片段范围。编辑器核对工程仍是发起时的状态后直接入轨，已有字幕的文字与人工校对继续保留。

原 `wordAnchor.phrase` 和 `offsetSec` 工程可继续读取。保存时由 Go 匹配字幕，记录 `cueId` 和解析状态。新绑定可显式选择字幕。跨词短语使用第一个匹配词的起点。无可核对的词时间时按字幕区间估算。只有唯一匹配且允许移动时才重新排时，使用原动效时长及附带音效偏移。已绑定的字幕消失时标记失效并保留当前位置。对相同时段之外的同词需要重新绑定。

MEP 的 `addClip` 和 `patchClip` 可设置 `wordAnchor`。派生变化随实际保存批次一并记录，撤销原操作时重新解析相应字幕和动效。播放器与桌面渲染读取同一份已保存的时间线。此字段属于 Motion Studio 工程。


## Motion Studio 配乐卡点

`snapBeatCuts` 是依据本机解码结果签名的 MEP 批次。Go 检测可读音频前 10 分钟的起音，把配乐源时间映射到时间线，并为距离现有切点 0.300 秒内的鼓点选择最近的工程帧。每个候选需满足相邻片段的时长、源入点、锁定和对白范围。识别的 BPM 用于显示。应用仅改写实际选中的相邻边界，并沿用视频原声映射。

批次绑定素材摘要、工程版本和时间线标记。保存前再次核对配乐及实际调整的视频。时间线的 `beatGrid` 保存配乐片段 ID、源引用、测量 BPM 和音频源时间，播放器按当前配乐裁切和位置显示标尺。无可改切点时可查看本次测量，后续编辑可重新执行对齐。整批可撤销。切点精度以当前工程帧率为准。


五图卡点在同一 Motion 工作台创建新工程。Go 校验五份本地已登记的图片、实测配乐起音和源摘要，以配乐前 14 秒以内的完整视频帧为总长。四个切点从真实起音对应的工程帧选择，每张图至少显示 0.6 秒。返回的可编辑时间线有五个图片片段、独立配乐和可选片尾。创建前复核当前工程标记与素材摘要。原工程仍可切回。封面 PNG 读取当前播放位置的源画面，沿用导出预览的画幅及照片适配。

照片片段可以保存 `photoMotion: "gallery"`。主照片的透视取决于片段内时间，侧墙读取时间线中紧邻且同样使用画廊的照片。帧缓存按照片摘要、画面设置和片段进度区分。旧工程缺少该字段时保留静态照片表现。

五图工程有片尾文字时，金句动效的属性 `holdUntilEnd` 默认启用，文字到镜头结束仍保持全亮。金句属性可关闭该开关，未保存此属性的动效继续按原有方式淡出。

## Motion Studio 的版本对照

`GET /__motion/snapshots?compare=<id>` 在现有工作区写入队列读取保存版本、当前时间线及恢复参数。UI 使用同一工程播放位置渲染两边，切换试听沿用原音频预览。查看期间时间线保留原保存状态。已有 `POST /__motion/snapshots/restore` 接受对照返回的工程 ID、当前时间线及快照标签，恢复前在同一队列复核这些值并备份原版本。旧版按 ID 恢复的请求继续可用，请求仍受新快照的工程归属约束。

`POST /__motion/snapshots` 以工程和当前时间线标签保存命名版本，保存内容取自已落盘时间线。新增快照记录工程 ID，初期无归属字段的记录照常读取并显示为工作区旧版本。工程仍沿用同一时间线文件和已有历史目录。快照保存时间线和媒体引用，媒体内容依据现有素材路径读取。
