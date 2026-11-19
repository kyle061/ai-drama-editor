# 当前 REST API 边界

主编辑器持久方案：GET `/production/editor-planning`返回`enabled`；POST同路由接受严格`{projectId,requestId,providerId,providerModel,input:{autoCut:true,subtitles:false,goal,durationMs,language}}`，仅保存pending任务，使用原task control开始/暂停/取消/重试。重试可同时指定`providerId/providerModel`，不自动回退。POST `/projects/:id/saved-ai-edit`仅接受`{taskId}`，返回原OperationPreview或只读完整报告；确认仍只提交previewId。Go私有`/api/v1/production/tasks/:id/prepare-editor`不在App公开转发名单中，仅用于脱离Store的回执校验和方案重建，不请求模型、不保存工程。工程或源素材摘要变化拒绝。详见[本轮范围](EDITOR_PLANNING_ACCEPTANCE.md)。

AI Auto Production：GET `/api/v1/production`、POST `/api/v1/production/templates`、POST `/api/v1/production/tasks`、GET `/api/v1/production/tasks/:id`、POST `/api/v1/production/tasks/:id/control`，兼容 `/api`。新增 GET `/production/tools` 及 POST `/production/agents`，接入文章→脚本→分镜→审核→策划报告。既有 App 会话保护，Go 同名内部接口仅独立本机 Bearer 可用。版本、输入/输出、幂等、revision 控制与状态详见 [AI_WORKFLOW.md](AI_WORKFLOW.md)。不是直接工程修改入口；独立文字配音已接入，完整文章成片生产仍未接入。

桌面本机服务：默认 127.0.0.1:3789；开发 UI 5173。`/api/v1` 映射到原有 `/api` 处理器，保持会话、主机和跨站验证，不另外拥有工程状态。

本地成片检查复用同一 tasks 接口，workflowId=`export-quality` / version=1。inspect_export 输出实际 MP4 的 jobId、相对文件名、SHA-256、durationMs/expectedDurationMs、width/height/hasAudio/decodable、findings（code/severity/message/startMs?/endMs?）、findingsTruncated 和 scope。任务 input.inspectExport 标识检查报告类别；没有 MP4、完整解码失败或超时进入 failed，不伪造成功测量。审批只保存复核记录，不修改工程。

- GET /api/session：既有 X-Jingxu-Client: desktop-v1 客户端头初始化本机会话。
- GET /api/v1/bootstrap：工程列表与设置，建立媒体下载 cookie；新增 aiTextTasks（plan/script/translate），含 providerId、providerName、model、ready、code、message，由 Gateway 使用与实际请求一致的配置检查生成，不含凭据，不进行在线请求，不宣称模型能力可用。
- POST /api/v1/settings：保存服务配置、任务分配及数据发送授权。`dataScope.providerPermissions` 为可选的按服务 ID 映射，每个值必须完整包含 `text`、`audio`、`frames`、`video` 四个布尔字段，最多 20 个服务，仅接受本次 `providers` 已登记的 ID。存在该映射时，缺失服务默认无授权，旧 `allowText/allowAudio/allowFrames/allowVideo/authorizedProviderIds` 仅作为服务端归一化的兼容摘要；旧客户端漏传映射不得扩大已有细分权限，仍可撤销。旧磁盘配置没有映射时保留原全局开关与服务名单的交集。设置写盘成功后才替换 live 状态，失败不启用新授权。每次内容请求由 Gateway 检查目标服务的实际权限；保存本身不上传素材。
- POST /api/v1/projects：创建工程。
- GET /api/v1/projects/:id：已保存工程。
- GET /api/v1/projects/:id/edl：校验后的 EDL 2.0。
- POST /api/v1/projects/:id/restore-edl：EDL 恢复预览。
- POST /api/v1/projects/:id/edit：原子命令预览。
- POST /api/v1/projects/:id/upload?name=原文件名：原始文件字节（application/octet-stream），媒体白名单及 UTF-8 SRT / 纯文本 VTT；先写当前工程 imports 副本，再交 Go 准备，返回 OperationPreview。页面手动导入自动确认该 ID；解析或锁定失败不发布工程，并清理上传副本。
- POST /api/v1/projects/:id/transcribe：`{assetId,language?}`，原声语言空值为自动；Python 获取真实结果后由 Go 映射，返回 OperationPreview。确认仅提交暂存 ID，取消不改工程，也不会撤回已发送的请求。
- POST /api/v1/projects/:id/caption-style：`{style}`，统一已有字幕样式的原子预览；日常手势自动确认，可撤销，锁定片段使整批失败。
- POST /api/v1/projects/:id/export-preview：`{atMs,subtitleMode}`，返回 `{image,atMs}`，image 为真实 PNG data URL，不修改工程；style/素材不支持时明确失败。
- POST /api/v1/projects/:id/export：`{subtitleMode?:"sidecar"|"burn-in"}`，默认 sidecar，异步 Go 导出；两种模式均附带 SRT。
- POST /api/v1/projects/:id/preview-frames：真实前后画面。
- POST /api/v1/projects/:id/confirm-operation：确认预览。
- POST /api/v1/projects/:id/discard-operation：取消。

实际请求仍需原会话 Authorization；媒体/下载 GET 可使用 HttpOnly SameSite cookie。没有新增远程认证、用户管理或云端项目 API。

## Go 本机服务

独立开发默认 127.0.0.1:3792；Electron 启动时分配随机端口和独立随机会话，业务接口仅供本机适配层调用，不向页面暴露服务会话。

- GET /api/v1/health、POST /api/v1/edl/validate：无凭据的健康与纯协议校验。校验体为 EDL 对象，成功 `{valid:true,edl}`，结构/语义错误 422，请求超过 2MB 返回 413。
- GET /api/v1/settings、POST /api/v1/settings：设置唯一读写权威，校验、兼容授权合并、原子落盘后发布；桌面设置路由已接入。
- POST /api/v1/permissions/check：`{providerId,kind,operation?}`，kind 为 text/audio/frames/video；核对已保存且启用服务的授权，未授权返回 403，成功 `{allowed:true}`。内容发送前实际调用，不以客户端勾选状态代替服务端检查。当前可选 operation 仅接受 `production-planning` 且 kind=text：若 Go 当前 settings 有预算上限，因文字价格/费用上界未知返回 409 `budget_unknown`，策划暂停且不发送模型请求；未知 operation 返回 422。省略 operation 保持既有权限检查兼容；此为私有服务接口，不开放浏览器直调。

设置、授权、导出及实验编辑路由均要求 `Authorization: Bearer <独立服务会话>`，限制本机 Host，拒绝带 Origin 或跨站来源的请求。没有远程用户登录、账户或云端工程 API。

### App 已接入：Go 快照导出任务

这些内部路由由桌面适配层调用，Go 编辑标志关闭时也可用，不打开第二个工程 Store。App 原有 `/api/projects/:id/export`、`/cancel-export` 和下载入口保持兼容。

- POST /api/v1/render-jobs：`{id,edl,assets}`，2MB 上限；edl 必须为有效 2.0 core profile，assets 为本机工程素材登记。客户端不能提供输出目录。返回 `{id,projectId,state,progress,phase,outputPath?,error?}`，状态为 running/completed/failed/cancelled。
- GET /api/v1/render-jobs/:id：查询当前进程中的真实执行回执；不存在返回 404。
- POST /api/v1/render-jobs/:id/cancel：等待取消与清理后返回终态；完成先于取消则返回 completed 并保留成片；未到达的 ID 预先记录 cancelled，阻止迟到提交。

同 ID 同快照幂等，不同快照拒绝；每工程一次仅一个任务，终态回执限最近 128 条（活跃任务不淘汰），不替代工程历史。非法快照/不支持能力/素材越界返回 422，请求过大 413；所有路由先验证本机 Host/来源和独立 Bearer 会话。异步 FFmpeg 错误记录 failed，不生成交付文件；本机服务不可用不回退 Node 或自动重发。

### Go 编辑迁移接口（默认关闭）

`POST /api/v1/media/prepare-import` 已接入 App，不受实验标志控制。请求 `{project,path,name}`，project 为 formatVersion 1 不可变快照，path 必须是当前工程 imports 下的真实副本；返回 `{project,operations,warnings}`，不保存工程。媒体复用 Inspect 和 ApplyCommands，返回 registerAsset / addClip；字幕全文件解析后复用 addCue。SRT / 纯文本 VTT 限 UTF-8、8MB、映射后 5000 条，错误或锁定整批失败。VTT 支持头部、字幕标识、NOTE、实体与分钟/小时时间，拒绝 STYLE/REGION、位置、标签及时间映射。时间按现有剪切点分片绑定，各片使用独立校对/翻译组，空隙保留绝对时间。本机 Host/来源/Bearer 校验先于业务；原 App 暂存/确认/保存仍是唯一发布边界，没有新增直接提交内容的端点。

App 已接入的 detached 路由不受实验编辑标志控制：`POST /editor/apply` 接收 `{project,commands}`；`POST /editor/captions` 接收 `{project,assetId,segments}`；`POST /editor/caption-style` 接收 `{project,style}`。返回 `{project,operations}`，只计算独立结果，由原 App 预览/确认权威保存；失败不返回部分结果。`POST /media/inspect` 接收 `{projectId,path,name}`，只接受工程内 ≤1GB 媒体副本，返回真实元数据/内容 SHA-256/缩略图及 warnings。`POST /render-preview` 接收 `{edl,assets,atMs}`，与烧录共用样式和素材检查，响应为真实 PNG data URL；本机会话/来源隔离均适用。

仅独立工作区设置 `AUTO_STUDIO_GO_EDITOR=1` 开启；Electron 适配层强制关闭此标志，防止两个引擎共同写同一工程。当前桌面编辑仍走既有 TypeScript 协调层，以下接口不代表 App 已切换：

- GET/POST /api/v1/projects，GET /api/v1/projects/:id、/edl、/srt。
- POST /api/v1/projects/:id/import：`{path}`，复制本机源文件后返回待确认预览，不直接修改工程；不是桌面 multipart 上传接口。
- POST /api/v1/projects/:id/edit、/profile、/undo、/redo、/restore-edl：返回待确认预览。
- POST /api/v1/projects/:id/confirm-operation、/discard-operation：`{previewId}`，确认原子保存或取消；冲突拒绝、确认幂等。
- POST /api/v1/projects/:id/export、/cancel-export：真实 FFmpeg 任务；状态随工程 jobs 返回。尚无桌面全量上传、前后帧、AI 方案执行等兼容路由。

## Python AI 本机服务

独立开发默认 127.0.0.1:3793；Electron 按需启动随机端口 worker。提供相同 health/EDL validate 路径与 FastAPI /docs、/openapi.json，health 列出 timestamped-transcription，videoAnalysis 仍为 not-implemented。

POST /internal/gateway 是唯一供应商协议入口，要求独立随机服务会话，限制本机 Host 并拒绝浏览器来源；不允许 UI 直接调用。接收 action、服务配置、系统密钥、已保存授权及相应任务参数；支持 models、text、submit-video、query-video、video-content、transcribe、production。production 接受 generate_script / generate_storyboard / generate_voice（WAV二进制回执），结构化输入/输出及回执校验见 AI_WORKFLOW。Python 复核权限、限制地址、处理真实响应与流式视频内容，不自动重试或切换服务。错误脱敏后返回，语音工作流已接入真实音频准备和分段时间戳，但真实供应商识别质量、画面理解仍须分别验收。

Go 设置不保存 API Key；桌面系统密钥由 Electron safeStorage 保护。托管模式配置主密钥后，Go 独立 credentials.Vault 加密保存，不混入 settings/project/task。内部 GET `/api/v1/credentials` 返回 enabled/available 及供可信传输层启动用的密钥；POST `/api/v1/credentials/:id` 接收 `{key}` 并加密保存。二者只允许 Go 独立本机会话，不向公网或页面代理；失败 503，不发布新凭据。内部 `/production/runtime` 同样不向页面代理，仅注入严格限定的本机 callback URL/随机 Token。Go/Python 服务均由桌面管理生命周期；打包附带可执行文件，用户无需安装 Go/Python。完整业务迁移与未交付接口见 REQUIREMENTS_MATRIX.md。

`transcribe` 接收 projectId/assetId/mediaPath/language，经已分配服务的 audio 授权；仅 openai/compatible/local 的 `audio/transcriptions` multipart 协议。Python 使用 runtime 注入的工作区与 FFmpeg/FFprobe，拆成最长 300 秒的 16kHz 单声道 WAV；必须由服务返回 verbose_json segments，拒绝缺失/越界时间戳，不虚构句时长。每段（含缓存命中）前通过私有 Go 会话重查当前授权；父连接中断时取消工作流和本地进程。最多 60 段/5 小时；单段遵循服务 timeoutMs，无自动重试。结果缓存于工程 `.analysis/transcripts`，内容哈希、模型/服务/地址、语言与版本共同隔离，不含 API Key。

### App 恢复与操作画面

私有 Go 服务 `POST /api/v1/editor/history` 接收 `{project, redo}`，`POST /api/v1/editor/restore-edl` 接收 `{project, edl}`（2.0 或合法 @1）；返回 detached Project，不打开/保存第二个 Store。App 沿用原暂存 ID → confirm/discard 边界；手动撤销直接确认，EDL 恢复保留审阅。历史不回滚已发生远程任务/生成素材/导出记录/费用，不接受快照覆盖 identity/path/jobs/revision。

`POST /api/v1/render-preview` 默认保持导出 PNG/全分辨率；内部 `mode: "operation"` 返回 JPEG 与 atMs/width/height/empty/captions，保留字幕独立元信息，支持空时间线及已删除范围的黑场。App 只保存返回的 JPEG；取消断开请求并由 Go 停止 FFmpeg/清理临时目录，不传入输出路径。

## 配音接口（2026-11-18）

复用 POST `/production/agents`：workflowId=`voice-narration`、version=1、article为正文（1～3000字）、voice为实际音色ID、speed为0.25～4；保留Agent兼容字段targetSeconds（10～300，配音实际时长以测量为准）与mode（assistant拒绝，界面默认copilot）。请求幂等和控制revision规则不变。

GET `/production/tasks/:id/audio/:node`（App `/api`或`/api/v1`；Go私有同名接口）从成功工具输出解析并验证已保存WAV，支持Range206；没有会话401，结果缺失/损坏404。输出记录包含artifactId、sha256、size、durationMs、format、voice、speed和真实服务/模型；usage/costUSD未知为null。

POST `/projects/:id/upload?name=...&audioRole=narration` 仍返回原OperationPreview，必须走confirm-operation；不增加直接写工程路由。Go私有 `/media/prepare-import` 同样接受可选audioRole，仅空值或narration，非音频拒绝；默认音量100%，普通手动音频不变。服务配置可选supportsSpeech，默认false；Go `/permissions/check` 的generate-voice操作仅允许text，当前能力/授权撤回拒绝，有限预算且价格未知409。
