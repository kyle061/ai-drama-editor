# AI Auto Production：工作流与 Agent 策划

2026-11-18：Phase A 已交付；Phase B 与 C 的脚本/分镜子闭环已实现。用户提供的系统图是 Phase A～H 的目标参考，不代表图中所有能力已经交付。

## 依赖和数据权威

2026-11-20 M1.1：主编辑器连续对话复用本Engine的`input.editor`、`project_summary`/`plan_editor_edit`、原私有传输和Python唯一Gateway；没有新增队列、节点kind或可编辑Store。软件与真实供应商验证分开记录，见[对话验收](EDITOR_CONVERSATION_ACCEPTANCE.md)。后续M1.2已接入对话内ASR组合，见下节；M1.3已接原预览的Go真实逐项暂存/暂停接管，见[执行验收](OPERATION_EXECUTION_ACCEPTANCE.md)；多图层和模板仍未交付。

### 对话内原声字幕组合（M1.2）

EditorRequest可选`transcription:{providerId,providerModel}`并选择`input.subtitles=true`。Go仅从当前视频轨派生有原声素材，串行`project→asr_0→…→asr_n→plan`，复用已登记`transcribe_audio`而非新队列/工具；plan依赖全部识别回执。素材最多16份，1GB常规工程副本，既有ASR按300秒切段，最多60段；单工具回执60KB、任务依赖1MB、节点120秒，越限明确停止，已有分段缓存保留。这些是防护上限，不是长素材质量/性能承诺。

Python的editor分支复核expectedModel/工程内路径/前后SHA，调用原transcribe→唯一Gateway。每段重查当前音频授权和ASR预算，结果保留真实语言/句段时间、chunks/cachedChunks，未返回的Token/费用标未知。Go核对服务、模型、资产/摘要及原字幕映射；文本规划收到真实transcripts，画面证据仍不声称规划模型收到原始音频。无proposal且选字幕时也返回纯字幕整体预览，不强迫裁切；没有选择时拒绝附加ASR。

转写沿用已绑定服务的Key与模型快照，不要求重复绑定；不因此扩大发送授权、改预算或推断模型能力。唯一Gateway仅对HTTP404且正文去首尾空白/忽略大小写后恰为`404 page not found`返回`speech_endpoint_unavailable`，说明转写接口不可用并需核对接口后人工重试；JSON的`model_not_found`等仍为原`provider_error`且隐藏Key，不混为接口缺失。沿用原失败暂停/无自动重试边界，不新增节点、配置字段或凭据存储。当前统一Key的真实负向验收见[MOTIONGIT_INTEGRATION.md](MOTIONGIT_INTEGRATION.md#统一key的实际转写验证)，不算识别质量通过。

已完成ASR节点持久保存，规划失败/重启后手动retry不重发ASR；失败或在途ASR暂停，不能用resume重放。操作者retry可改未完成ASR节点服务，Overrides由Go记录，已完成节点保留各自绑定。确认前重验工程/源摘要和完整回执；取消、重建预览、确认均不发模型。人工校对保留，跨分割片段映射复用原算法，最终一次Store提交/一次撤销。

兼容版d0ae647已先关闭默认创建并完成服务器部署、双平台安装后验收与Release摘要校验，此后默认启用对话字幕组合。AUTO_STUDIO_EDITOR_TRANSCRIPTION=1仍可用于隔离验收。旧M1.1版不能读取这类新DAG，必须先安装支持读取的新版本再启用，不能将“旧工具ID”误当完整向后兼容。

### 编辑器对话合同

- `POST /api/production/editor-conversation`：原EditorRequest加可选parentTaskId/inspectFrames。Go强制conversation=true，绑定当前工程/源文件SHA后仅创建pending；显式start才发模型。父链限本工程、最多12轮作上下文，原记录继续保留。历史标为historical并附当时revision，以当前工程为准；历史回复不能当作新授权或事实。
- 完整响应严格为`{message,proposal:null|{summary,keep,conflict}}`。问答只读，不产生可确认编辑；方案复用原Go范围/完整句/锁定/同步校验，保存完整回执和报告。原saved-ai-edit重建OperationPreview，confirm复核当前工程/源文件后一次原子保存，沿用assistantTaskId/整批撤销重做。取消/查看/重启/确认不重发模型；失败暂停，操作者显式retry或换已授权服务。原editor-planning拒绝对话字段，私有prepare-editor仍不公开。
- inspectFrames由Go从当前视频轨均匀选最多8个源定位点；Python检查本工程常规副本、无符号链接、1GB上限及前后SHA，再通过FFmpeg抽最长边960px、单张≤500KB的JPEG。sourceMs是源seek定位点，不是词级或逐帧语义时间。供应商只接文字和内嵌JPEG，本机路径不外传。
- 图片协议仅在Gateway：OpenAI兼容image_url、Anthropic base64 image、Gemini inlineData。每次发送前重新核实Go的text/frames授权与analyze-video预算；未知价格且有预算上限则零发送。不由模型名推断图片能力，不支持时真实报错，不自动重试/切换。evidence保存assetId/sourceMs/实际图片SHA、sampled与audioAnalyzed=false，Go复核数量/时间对应；无图时sampled=false。
- UI直接显示连续消息、真实阶段/模型、抽样证据与时间定位、完整回答、预览和人工恢复。桌面右侧贯穿工作区，原播放器/时间线/工具保持；未发送草稿仅存既有Zustand内存，已发送消息与结果持久化。无视频可以文字问答，没有ASR不能声称听过对白。

Project formatVersion1/EDL2不变，沿用旧工具ID/节点kind和可选会话字段。上一版能加载新任务元数据，但不能预览或重试新对话结果，会拒绝执行；专业工程仍可用，不声称旧程序具有新对话功能。

2026-11-19 R01子闭环：主编辑器的自动剪辑文字方案复用本Engine、状态/日志/工具调用和原OperationPreview，不再只保留未确认结果于内存。依赖、回执、恢复及范围详见[持久剪辑方案验收](EDITOR_PLANNING_ACCEPTANCE.md)。仅依据现有字幕/素材信息；勾选自动字幕时仍使用原组合流程，R01整体继续进行中。

```mermaid
flowchart LR
  UI[生产中心 React] --> Session[既有会话及 HTTP 传输]
  Session --> Engine[Go workflow.Engine]
  Engine --> Records[production 模板版本及任务记录]
  Engine --> Read[只读工程与素材文件]
  Engine --> EDL[既有 editor.ProjectEDL 校验]
  Review[操作者审核] --> Engine
```

现有 Project formatVersion:1 / OperationService / Store 仍是工程内容和确认发布的唯一权威。新 Go 模块只拥有任务、模板、步骤和审核日志，不打开第二个 editor.Store，不保存另一条可编辑时间线。EDL 校验直接导出既有 Go protocol，未改 Schema。新 TypeScript 仅类型、传输和 UI；调度规则在 Go，模型协议和 AI 工作流仍归唯一 Python Model Gateway。

当前数据库只有尚未接入业务的 SQL/Compose 定义，因此沿用 JSON 原子持久化，保持数据库不是离线编辑启动依赖。模板位于 `<workspace>/production/templates/<workflowId>-v<version>.json`，任务位于 `production/tasks/<taskId>.json`；0700/0600，写临时文件、Sync、rename 成功后才发布内存状态。不同时写 JSON 和 SQL 两套任务，未来数据库迁移必须显式切换单一权威。

当前桌面/托管服务器都是单操作者，审计 `operatorId: local-operator`，由既有 App Session / 服务器登录保护；没有虚构多租户隔离。工作流存储损坏只使生产中心不可用，不阻止专业编辑器启动。

## 实际可运行的闭环

1. 从已打开工程和模板新建任务，读取真实工程，绑定版本与文件 SHA-256，输出片段/素材/字幕数量。
2. EDL 校验与素材归属/存在性/常规非空文件检查并行执行。
3. 保存结果并停在人工审核；批准、拒绝都有审计记录。
4. 批准后保存就绪检查报告，可下载含输入/输出、尝试、审批与日志的 JSON 记录。

这是工程就绪检查，不是成片画质、黑场、冻结、爆音、字幕同步或内容准确性检测，不生成 MP4。缺失素材列为真实问题，任务完成不等于素材全部可用。全部是本地只读执行，模型调用/模型费用确实为零；无 API Token 可运行，专业编辑器继续正常工作。

每个检查及审批重查工程 SHA-256；工程变化拒绝旧结果继续，操作者取消后基于当前工程新建任务。任务不锁定工程编辑、不修改内容。模板版本不可变，任务内嵌创建时版本，后续修改模板不影响旧任务。

## 调度、状态与恢复

- 状态：pending、queued、running、waiting_approval、succeeded、failed、cancelled、paused。
- 模板校验 ID、版本、已开放执行种类、节点数量、超时、缺失/重复依赖及 DAG 环。最多 32 节点；执行超时 100～120000ms。保存修改必须是连续新版本，复制生成新 ID。
- 最多两任务×每任务两就绪节点并行，依赖全部 succeeded 才执行下游。运行前落盘状态/输入/尝试，完成后落盘输出/错误/时间/日志再推进。队列同样持久化。requestId 创建幂等，相同 ID 不允许改参数。
- 控制携带 revision，旧控制拒绝且不自动重放。暂停/取消先保存意图、取消上下文并等待在途节点退出，不发布迟到结果。完成节点保留；审批只批准指定节点。
- 失败停止后续工作，保留结果/尝试，仅操作者点击重试才执行，任务最多三次人工重试；无自动重试、供应商切换或无上限循环。
- 关闭暂停在途工作；重启将旧 running/queued 转 paused，在途节点记录中断，完成/等待审核结果保留。必须显式恢复，不自动重放。Phase A 仅可安全重算的本地只读节点；未来远程/付费节点必须先有提交状态核对、幂等和授权，不能直接复用本地恢复语义。
- 节点输出限 64KB、依赖输入限 128KB，日志保留最近 1000 条且序号递增，工作区最多 1000 任务，列表返回最近 200 条；自动归档/删除尚未实现。文件读取有大小边界。
- 存储失败停止新执行，不发布未落盘状态；原工程和成片不由工作流模块删除或覆盖。

审批节点 timeoutMs 不包含人的等待时间；实际 runner 使用上下文截止时间，必须遵守取消并完成清理。不开放任意脚本/网络 runner；模型工具仅允许下述已登记工具经私有桥调用 Gateway。

## Agent 策划子闭环（2026-11-18）

生产页选择“文章策划与分镜”后，保存文章、制作要求、目标时长、服务 ID 和 assistant/copilot/auto 模式，生成持久 Agent Session。默认模板 `article-planning` v1：读取真实工程 → generate_script → generate_storyboard → 审核 → 策划报告。可以复制和修改不可变模板版本；上下游使用实际节点依赖，分镜读取已保存脚本，不再次生成脚本。所有工具当前只产出策划，三种模式均需最后审核；此模板尚无时间线写工具或成片生产；独立配音模板见下文，不能声称完整三模式 Agent 已验收。

Go Tool Registry 对每个工具登记 ID/描述/JSON 输入与输出 Schema/`model_text` 权限/120 秒超时/人工重试策略，拒绝未知工具和额外字段。Go 保存 call ID、tool ID、权限和输入后调用随机 Token 保护的本机桥；桥只接受独立服务 Token，不接受页面会话或 Origin，不写入任务文件。桥将请求转交 Python `production`，供应商协议只使用原 `ModelGateway.execute(action=text)`，每次发送前复查 Go 当前文字授权。

Python 校验结构化结果、唯一段落 ID，并以段落正文派生完整旁白。分镜必须逐一保持脚本 ID、顺序、正文和策划时长，不能偷偷改写。策划时长不是实际 TTS 测量。保存真实模型、服务、Token 用量及 `costUSD:null`（未知价格），校验失败也保留可用用量回执。当前没有模型单价或预算预估能力，不把 Token 换算成虚构费用。

预算保护复用 Go settings 唯一权威：Python 每次策划发送前向 `/permissions/check` 提交 `operation:production-planning`，复核当前授权及预算；只要存在预算上限，就因文字价格/最大费用无法核验而返回 `budget_unknown`（409）并暂停。不会清除上限、改动累计费用或把未知费用当成零；没有上限时沿用绑定时授权。创建后或脚本调用中设置上限，同样阻止后续分镜发送。此保护覆盖两项策划工具和新增配音工具，不宣称已交付所有模型的统一预算账本/预留与结算系统。本地检查和专业编辑不受影响。

模型失败、暂停/关闭中断均标记 `requiresRetry` 并暂停，保留之前完成输出；普通 resume 明确拒绝重放。操作者可明确 retry 或 cancel；重试最多三次，可选择另一个已绑定服务，后续调用再次检查其授权。更换服务不改写已完成结果及其模型回执。HTTP 文字调用没有可查询的远程任务 ID，故中断视为结果未知，只能人工决定是否再次产生请求，不承诺取消能撤回已发送内容或费用。重启不自动调用模型。

Go 仍只读工程并校验创建时 SHA-256；任意工程修改会使旧审批/后续节点失败，不替换工程内容。后续编辑工具必须通过现有 OperationPreview 与原子执行，不能让 Agent 直接保存 EDL。

## 文字配音子闭环

`voice-narration` v1：读取工程 → generate_voice → 试听审核 → 保存报告。复用同一个 Agent Session、工具注册、队列、人工重试和持久记录，不创建第二套任务系统。生产页默认 Copilot；Assistant 禁止执行此付费生成工具。Auto API 仍必须停在审核节点，不代表完整三模式自动生产已经交付。

服务必须在 AI 设置中明确启用 `supportsSpeech`，仅 openai / compatible / local 类别且模型实际支持 `/audio/speech` 才可使用；勾选能力不是已经连通的证明，普通文字模型不能当成语音模型。复用绑定时文字内容授权，Python 每次发送前检查 Go 当前授权、能力和预算（`operation:generate-voice`）；有预算上限且价格未知则暂停，未发送请求。此版本未提供价格注册/预留结算，不修改用户预算、不记录虚假零费用。

正文最多3000字，操作者填写服务支持的音色 ID 和0.25～4倍语速。Python 唯一 Gateway 请求 WAV，无自动重试/切换；超时或中断视为结果未知，任务暂停并要求明确 retry（最多三次）。供应商错误正文不回显，防止输入或密钥泄漏。供应商未提供用量/价格时回执 `usage:null,costUSD:null`。

Python 限制结果16MB及RIFF/WAVE头；Go 复用真实 FFprobe/FFmpeg 验证0.1～300秒PCM纯音频、完整解码并测量时长。以调用前已持久保存的 call ID 命名，临时0600文件 Sync/rename，输出工具Schema通过后保存回执（artifactId/SHA-256/size/durationMs/format/voice/speed/provider/model）。媒体位于 `production/media`；API 不接路径，读取时从成功步骤解析、拒绝符号链接并核对大小和哈希。暂停/取消不发布迟到结果；应用重启保留已完成音频，不自动重新调用。保存异常可能留下不可访问的孤立文件，自动回收尚未实现。

页面通过受保护接口读取 Blob 试听/下载，完成报告后提供“预览加入音频轨”。导入复用原上传、Go PrepareImport 的 `audioRole:narration` 和原子 registerAsset/addClip；在原音频轨末尾追加、音量100%，既有手动背景音导入仍为30%。原 OperationPreview 展示影响，取消不保存，确认后才发布，可撤销重做；已有视频随后使用既有Go导出。任务报告完成不等于已自动生成字幕或视频，生产任务尚不自动编排渲染/质检。

本轮以明确标注的本地提示音及视频测试图验证传输、解码、保存、审批、导入和真实MP4混音，不作为真人语音/多语言/情绪/声音一致性验收。当前服务器绑定Key只列出8个文字模型，未启用其语音能力、未向这些模型发送语音请求。真实TTS供应商验收及“脚本→配音→真实时间戳字幕→新EDL→预览→渲染/质检”仍待完成。

## 本地成片检查模板

`export-quality` v1：读取工程 → inspect_export → 人工复核 → 报告。该本地节点复用 `editor.InspectLatestExport`，仅从本工程已完成 export Job 选最近 MP4；拒绝缺失、损坏、越界/符号链接与超过32GB的文件。执行完整首个视频/音频轨解码，记录实际时长、尺寸、音轨和成片 SHA-256；检查前后哈希不同则失败。时长和画幅比对当前工程，若工程在导出后改过，差异只列为人工核对警告。

FFmpeg blackdetect（黑像素阈值0.10、画面比例0.98、≥0.5秒）及 freezedetect（-50dB、≥1秒）输出真实候选范围。静态图片/有意黑场会触发，不能宣称为确定错误；最多保留100项并标记截断。120秒节点截止时间覆盖哈希、探测与解码；超时/取消/解码错误不发布成功结果。复核只记录已看过，不自动修复/渲染，也不代表所有质量通过。字幕安全区/语音同步和语义仍待开发，渲染后的自动编排未开放。

音轨使用原声道/采样率完整解码为流式float32，不先混单声道或重采样，以免掩盖单声道削波。报告记录样本数量、≥0.999满幅比例的样本数量、峰值和RMS（dBFS）、EBU R128 `ebur128=peak=true` 的综合响度（LUFS）与真峰值（dBTP）。同声道连续≥3个接近满幅样本产生削波候选，间隔≤100ms合并、保留最多100个范围，结合音轨起始时间定位；不是确定的失真诊断，不自动降低音量。峰值≤-100dBFS列为接近静音，精确静音峰值/RMS为null；综合响度≤-70LUFS门限时为null，不把测量下限当真实响度。未配置平台响度目标，不据此宣称平台合规。页面显示真实指标和人工复核提示；旧报告没有audio字段仍可读取。

报告持久化在原任务记录内，不另建质量数据库或工程副本。无 AI Key 可用；没有已完成 MP4 时给出先导出的错误，不造检测结果。

## 源视频场景切换检测

本地 `detect_scenes` 节点复用 `editor.DetectSourceScenes`，读取当前工程的1～16份ready视频，每份≤1GB。真实FFprobe后，FFmpeg完整解码首个视频轨，将画面缩放至320像素宽，`select=gt(scene\,0.30),metadata=print`提供实测源时间和变化分数。全任务最多保存300候选，更多结果明确标记truncated；零候选不编造场景。报告记录assetId、SHA-256、实测时长、源时间及分数，检测前后摘要一致且与已登记hash匹配才保存。源文件/工程只读，拒绝外部路径、工程内部符号链接、缺失/损坏、超时和取消；允许macOS工作区根目录自身的/var别名。

`source-scenes` v1模板：读取工程→detect_scenes→人工复核→保存报告。结果展示、队列、暂停/取消/人工重试、重启恢复和工程版本校验均复用现有实现，无模型和Token依赖。它只检测画面变化，不理解叙事场景、人物、精彩程度，不切时间线，尚未登记为Agent可调用工具；关键帧/Video Blueprint/高光仍待后续。

新kind持久化会影响旧版模板校验，因此分两次发布：先上线识别并执行detect_scenes的兼容代码，不自动seed默认模板；验证线上后再启用scenesDefinition。第二次失败时上一版已能读取模板和任务，避免回滚使生产中心不可用。只读节点失败仍保留已完成结果，人工决定重试。

## 发布文案与人工校对

`generate_publish_copy`复用文字策划输入、Model Gateway、当前文字授权和`production-planning`预算检查。按提供的最终脚本/准确内容说明与发布要求，生成title/description/hashtags/coverText；不读取视频、不生成图片、不对外发布。输出同时由Python Pydantic及Go JSON Schema校验；标题1～120字、简介1～2000字、封面文字1～40字，1～10个唯一标签、每个1～40字且不含空白或#。模型失败与未知费用沿用暂停/人工重试/真实用量，不自动切换。

`publish-copy` v1：读取工程→生成文案→校对审批→报告。审批接口可带`publishCopy`，仅approve且直接依赖成功generate_publish_copy时有效；拒绝向工程检查等其他审批注入文案。通过同一revision、工程哈希和原子任务保存边界，将校对版、sourceNodeId和humanEdited保存至approval输出，保留原模型输出及checks。后续report保留审批结果；不会写Project、EDL或建立第二个内容Store。仅完成报告后页面开放UTF-8文案下载，完整任务JSON含原稿、校对、用量与审批。

新增工具须先发布识别代码再启用默认模板，与detect_scenes同样保证相邻发布可读取新模板/任务；兼容版本b51af7f已先上线，本次再seed publish-copy，回滚上一版仍可读取。多平台规格与AI封面生成继续待办。

## 真实发布资料包

成功的发布文案任务可创建本地ZIP。Go `workflow.CreateDelivery`读取原审批保存的校对文案，校验任务revision/工程哈希，并复用`editor.InspectLatestExport`的登记、路径、完整解码及前后SHA校验。只支持最近登记完成的≤1GB MP4；SRT必须是该次导出的真实sidecar（UTF-8、≤8MB），不能用当前字幕替换。FFmpeg从实际时长内指定时间取得最大1280×1280 JPEG，封面文字单独提供，不冒充AI图片或自动叠字。

ZIP含video.mp4、subtitles.srt、cover.jpg、publication.txt、publication.json、quality-report.json、manifest.json；内清单记6个内容文件的真实大小/摘要，外部记录再记ZIP大小/摘要，避免自引用。保存于`production/deliveries`（0700目录、0600文件），临时写入/Sync/rename；包构建前后复核工程，视频复制摘要须与完整质检一致。ZIP、SRT与JPEG真实可读；质检候选仍需人工复核，不能将打包成功当作全部质量通过。

同任务/工程版本/审核文案/截图时间产生稳定ID，重复请求核对已有包并返回，不再次调用模型。每次只构建一包，120秒截止；页面“取消打包”或离开页面会中止请求，经原App传输传播Go上下文，停止未完成处理，若结果已保存则保留；不持有工作流全局锁。每任务≤8包，工作区≤128包/4GB，达到上限明确拒绝，不自动删除。打包是同步派生导出，不是持久DAG作业。ZIP rename成功而记录未提交时，列表或同请求会从已有ZIP恢复：校验固定7个常规Store条目、单项大小/CRC/SHA、任务/工程/操作者/截图时间/稳定ID、原审批文案/元数据、JPEG解码/尺寸、UTF-8字幕及质检对应视频摘要后原子补回记录，ZIP字节和创建时间不变，不访问源媒体或模型。无效包保留并明确报错，不覆盖或当作成功。仅回收派生目录中符合`.bundle-数字.tmp`且超过24小时的常规文件；新文件、其他名称、符号链接、ZIP、记录与原工程/媒体保留。此处理在请求的独立打包互斥内运行，不拖慢编辑器启动；未完成的FFmpeg/ZIP不能自动续跑，仍需操作者重试。

- `POST /api/v1/production/tasks/:id/packages`：`{revision,coverAtMs}`，返回DeliveryRecord。
- `GET /api/v1/production/tasks/:id/packages`：读取该成功任务已持久化包，页面刷新和重启后可选取旧结果；列表核对常规文件/大小，下载再完整核对摘要。
- `GET /api/v1/production/tasks/:id/packages/:bundleId`：受原本机会话保护，校验任务归属/规则ID/常规文件/大小/SHA后流式ZIP与Range。App只对精确规则路径开放既有严格媒体Cookie，列表和创建仍需Bearer；拒绝跨站Origin，不放查询Token，不构造大Blob。

页面在已审核文案下选择截图时间、创建/下载并展示大小/摘要，原工程和素材不变。先导出后创建文案任务；工程变化须创建新任务。生产中心按页加载，避免初始JS超过500kB。没有Key时已有工程编辑与本地导出保持可用；新文案生成依然必须走绑定服务及Gateway。

## GPT图像素材

`generate_image`复用原Agent Session/Tool Registry/任务落盘/唯一Gateway，权限为`model_text_image`。设置增加可选`supportsImageGeneration`和独立`imageModel`，旧配置缺省关闭；文字模型不被替换。只向已授权OpenAI兼容服务发送图像描述。发送前复核Go `generate-image`文字授权/能力/预算，模型发现后再次复核，未知价格且有预算上限时不发送，不记假账单。

每次先GET当前Key的真实模型列表，显式imageModel必须在列表且为gpt-image系列；自动选择优先gpt-image-2.5、gpt-image-2，再取列表中其他gpt-image模型。没有可用项则暂停，生成POST为0。只调用同服务`images/generations`，单张1024×1024 PNG；不切换供应商、不重试、不跟随重定向或下载URL回执。响应≤24MB/内嵌图像≤16MB，实际Token若服务未提供为null、费用为null。Go先校验尺寸再完整PNG解码，按已持久callId原子写production/media并保存SHA-256、尺寸和真实模型回执；迟到结果丢弃。

`gpt-image` v1：读取工程→生成/解码图像→人工审核→保存图像报告。Assistant拒绝执行，Copilot/Auto同样停在图像审核；暂停、中断、重启不重发，人工retry最多3次。页面从已保存回执受保护读取/预览/下载，审核后可预览加入视频轨：原上传→Go PrepareImport→真实OperationPreview→confirm，不直接写Project或EDL。取消不入轨，确认可撤销重做，已生成图像与实际用量不随撤销删除。图像任务不展示视频时长或脚本报告。

先发布识别工具/回执/配置字段的兼容代码，再单独seed默认模板，保证紧邻上一版可读取新任务并回滚。当前服务器Key的models返回11个文字模型，无gpt-image；未发送真实图像生成请求。明确本地PNG夹具验证了协议/权限/保存/审核/入轨/MP4，不代表GPT画质或完整自动成片验收。

## 人工发布状态与审计

已有资料包可记录抖音、快手、哔哩哔哩、小红书、视频号、YouTube、TikTok或其他平台的prepared/published/failed/withdrawn状态。状态全部由操作者申报，未经平台核验；选填HTTPS链接与备注，不自动打开链接、登录账号、发布或请求模型。保存按钮是此元数据更新的用户手势，不修改时间线，不新增编辑确认弹窗。

Go workflow是唯一写入权威。每包的`production/publications/<bundleId>.json`绑定taskId/projectId/bundleId/bundleSha256，0700目录/0600原子文件；读写均核对原真实ZIP完整摘要与归属，拒绝符号链接、损坏/不符身份和不支持字段。文件与ZIP描述记录分开保存，因此已有ZIP的元数据恢复不丢操作者审计；不把记录注入ZIP、Project或第二个工程Store。上一版忽略这个派生目录，可回滚；坏文件只使本包人工记录不可用，不阻断专业编辑器。

更新携带revision和requestId；同ID同参数幂等、同ID不同参数/旧revision返回409，并发只提交一个版本。最多64条追加历史，不自动删旧记录；保存失败返回错误，不发布假状态。取消或响应未知后先重读，页面不自动重放。事件保留时间/操作者、原提交revision、平台/状态/链接/备注，页面显示各平台最后一次申报、完整审计并可下载JSON。Bearer保护，不允许资料包Cookie扩展到这些元数据端点；HTTPS链接禁止内嵌用户名/密码。

## 接口

App `/api` 与 `/api/v1` 前缀兼容，既有 Bearer Session 保护；Go 同名私有端点仅独立本机服务会话可用，拒绝浏览器 Origin/跨站/外部 Host。

| 路径（省略前缀） | 输入或输出 |
| --- | --- |
| GET `/production?projectId=...` | 所有模板版本和该工程最近任务；省略工程返回最近全部任务 |
| POST `/production/templates` | `{id,version,name,description,nodes:[{id,label,kind,needs,timeoutMs}]}`；id 为空复制/新建 v1，修改保存新版本 |
| POST `/production/tasks` | `{projectId,workflowId,version,requestId}`，保存 pending，不直接开始 |
| GET `/production/tools` | 五个已登记工具及其输入/输出 Schema、权限、超时与重试策略 |
| POST `/production/agents` | `{projectId,requestId,workflowId?,version?,article,goal,providerId,targetSeconds,mode,voice?,speed?,voiceProviderId?,asrProviderId?,language?}`，保存 pending Agent 任务 |
| GET `/production/tasks/:id` | 已保存的任务、步骤/输入输出/尝试、日志和审批 |
| GET `/production/tasks/:id/audio/:node` | 从成功 generate_voice 回执读取真实WAV；Bearer保护、支持Range、校验哈希；不接受路径 |
| GET `/production/tasks/:id/image/:node` | 从成功generate_image回执读取已完整解码的PNG；Bearer保护、Range/摘要校验，不接受路径或查询Token |
| GET `/production/tasks/:id/packages/:bundle/publications` | 返回绑定真实资料包的人工发布记录及revision；无记录时revision=0、events=[] |
| POST `/production/tasks/:id/packages/:bundle/publications` | `{requestId,revision,platform,status,url,note}`追加操作者申报，不执行外部发布；HTTPS链接≤2000字节、备注≤1000字 |
| POST `/production/tasks/:id/control` | `{action,revision,nodeId?,providerId?,publishCopy?}`；start/pause/resume/retry/cancel/approve/reject，审批须指定 nodeId；providerId 仅 retry 用于明确更换模型服务 |

kind 开放 project_summary / validate_edl / check_assets / inspect_export / detect_scenes / approval / report，以及已登记 toolId 的 tool。未知字段、任意路径、Shell/URL/编辑命令及未实现工具拒绝；2MB 请求上限。输入/图错误 422（过大 413），missing 404，conflict/state/stale 409，storage/unavailable 503。UI 错误后刷新状态，不重放；start 响应失败仍可在列表查已创建任务。内部 `/production/runtime` 仅用于注入本机传输配置，不向页面代理。

## 后续阶段

### 自动化系统目标架构

以下图示区分现有能力与后续模块。后续模块仍是开发目标，不能从图示推断已经可以生成视频。

```mermaid
flowchart TB
  subgraph Current[已交付：Phase A / Agent 策划子闭环及复用能力]
    Desktop[Electron / React 专业编辑器]
    Production[AI Auto Production 生产中心]
    HTTP[既有会话与 HTTP 传输]
    DAG[Go Workflow Engine：DAG / 队列 / 超时 / 暂停恢复]
    State[(production：版本 / 任务 / 节点 / 日志 / 审批)]
    Checks[只读工程 / EDL / 素材检查]
    Approval[人工审核与持久报告]
    Preview[既有 OperationPreview / 整体确认]
    Commands[Go 原子命令与 EDL 校验]
    Project[(原有 Project Store：唯一工程内容权威)]
    Gateway[Python Model Gateway：既有模型适配]
    Agent[持久 Agent Session / Schema Tool Registry]
    PlanTools[脚本与分镜工具 / 实际用量回执]
    Render[Go Renderer / FFmpeg：既有媒体执行]
    Desktop --> Preview --> Commands --> Project
    Project --> Render
    Production --> HTTP --> DAG
    DAG <--> State
    DAG --> Checks --> Approval
    DAG --> Agent --> PlanTools --> Gateway
    PlanTools --> Approval
    DAG --> Voice[generate_voice / WAV测量与持久化] --> Gateway
    Voice --> Approval
    Voice -.审核后手动导入.-> Preview
    Checks -.只读.-> Project
  end
  subgraph Future[后续阶段：尚未交付]
    EditingAgent[Phase B：编辑工具 / 完整三模式权限]
    Planning[Phase C剩余：时间戳字幕 / 完整可编辑成片编排]
    Analysis[Phase D/E：Blueprint / 场景 / 高光 / 多版本]
    Scenes[Phase F：Remotion / HyperFrames 评估与场景媒体]
    Series[Phase G：人物与场景设定 / 连续剧集状态]
    Batch[Phase H：批量生产 / 预算与用量账本]
    Quality[成片质量检查 / 修复方案 / 发布资料包]
  end
  Agent -.后续接入.-> EditingAgent
  Agent -.-> Planning & Analysis & Scenes & Series & Batch
  Agent -.生成操作方案.-> Preview
  Render -.后续自动编排.-> Quality
  Quality -.修复需审阅.-> Preview
```

- B：补齐编辑工具权限、完整三模式执行边界与 OperationPreview；条件分支与恢复策略明确支持后才开放。
- C：接续已有文章→脚本/分镜，增加 TTS/ASR→EDL/OperationPreview→整体批准→原子执行→FFmpeg→质量检查→真实 MP4。

### 已审核脚本到配音

`POST /production/tasks/:id/narration`（Go内部有`/api/v1`前缀，App沿原`/api`适配）复用原Bearer保护，参数为`revision/nodeId/requestId/providerId/voice/speed`，拒绝未知字段与客户端正文。Go要求来源任务成功、目标为成功generate_script节点、输出Schema有效、直接审批checks与原回执语义相同且有对应操作者approve记录；JSON格式空白不影响比对。当前工程SHA必须仍匹配审批，超过3000字明确拒绝，不截断。

返回原voice-narration v1的pending任务，不请求模型。其AgentSession.scriptSource保存来源taskId/revision/nodeId及receiptSha256/textSha256；创建幂等且参数变化冲突。旁白为完整已审核narration，非原始文章；服务独立选择，不复用原文字服务的能力假设。正常start时继续经唯一Gateway检查当前supportsSpeech/文字授权和预算，无自动重试/回退。失败、重启与试听/审核/OperationPreview入轨沿用既有实现；原策划和Project不变，无新增Project Store或EDL编辑旁路。

界面在已完成脚本节点提供配音设置，创建后切到真实待开始任务，并支持返回来源策划。此子闭环衔接已审核旁白与独立配音；配音字幕衔接见下节，完整文章自动成片编排仍未完成。macOS及Windows包验收脚本加入本地计划/提示音→审核→预览取消/确认→真实H.264 MP4链路；夹具不代表真实TTS内容质量。
- D/E：参考视频 Blueprint、场景/高光与长视频多版本、完整质检。
- F：评估 Remotion/HyperFrames 许可证、跨平台及资源隔离；先生成登记媒体后进入现有 EDL，不替换编辑器。
- G/H：连续剧集设定/状态/一致性与批量生产、预算和用量账本。

最新产品规则优先：绑定授权后不逐任务询问费用，但不得突破预算；模型失败暂停由操作者选择，不自动重试或切换；模型只走 Gateway。重要内容修改沿用 EDL / 原子操作 / OperationPreview 的整体批准，不新增逐次手动弹窗。删除源文件、覆盖工程、外部账号和对外发布均不在本轮执行能力中。


### 已审核配音到持久时间戳字幕（2026-11-19）

依赖：已审核 generate_voice 原回执 → 原上传/Go PrepareImport/OperationPreview 确认导入 → 当前工程音频资产 → 原 workflow.Engine/transcribe_audio → Python transcription/唯一 Gateway → 人工审核 → 原 Go TranscriptCommands → 原 OperationService 预览/确认。没有新增时间线 Store 或供应商协议。

- `POST /api/production/tasks/:voiceTaskId/transcription`：`revision/nodeId/requestId/providerId/assetId/language`。仅使用成功配音节点与直接审批，核对原 WAV、工程内常规音频副本的完整 SHA；限制16MB/300秒，拒绝外部路径、符号链接、错来源、过期版本和未知字段。创建只保存 pending，不发送模型请求。新任务绑定导入后的当前工程 SHA，保留 `agent.voiceSource` 的来源任务/版本/节点/回执摘要/音频摘要/素材/语言。请求幂等且参数变化冲突。
- `transcribe_audio`：独立 `model_audio` 权限，只支持明确选择的 OpenAI/compatible/local 音频协议与 verbose_json 分段时间戳；复用原 FFprobe/FFmpeg、300秒分段、缓存、语言及时间戳校验。每次发送和缓存读取前复核当前 Go 音频授权及 `operation:transcribe-audio` 预算。有未知价格预算上限则暂停且零发送；不推算时间戳、不虚报 Token 或费用。结果最多500句/每句2000字/60KB，失败暂停、最多三次人工重试，重启不重放；重试服务在本任务内独立选择。
- 已审核后 `POST /api/projects/:projectId/production-captions` 仅收 `taskId/nodeId`。Go 私有 `/api/v1/production/tasks/:id/prepare-captions` 验证项目归属、当前基线、音频摘要与直接审批，再从原回执调用 TranscriptCommands；不写工程。App 暂存原子结果，真实预览取消不落盘，确认才保存；按已裁切/分割音轨映射，保留人工字幕，支持原撤销/重做、EDL/SRT/烧录 MP4。确认与重试预览都不会重发 ASR。私有 prepare-captions 不进入公网传输白名单。
- 页面仅从已完成配音节点派生任务，新建模板列表隐藏此专用模板。显示配音素材、服务/模型、语言、真实逐句源时间、审批与来源链接；无服务/未导入有明确引导。专业编辑器不依赖 ASR 或 Token。
- 兼容版本9bbc94a先登记工具、来源字段和执行/读取能力，不 seed 默认模板；经Actions44447341840和HTTPS验证已部署后，本次启用默认模板，保证紧邻版本可读取新模板/任务并回滚。隔离测试工作区可显式保存模板验收，不影响操作者数据。

此闭环使用已有素材画面和已审核配音，非完整文章自动配图/批量生产或自动渲染质检编排。真实供应商识别质量仍需单独验收；本地计划/提示音/ASR回执夹具只验软件协议和真实媒体验收。

### 已审核分镜组合为可编辑画面（2026-11-19）

依赖：成功转写及其直接审批 → voiceSource指向的原配音回执/直接审批/原WAV → scriptSource指向的原脚本及直接审批 → 同策划任务的已审核分镜。Go核对工程/操作者/任务revision/回执与正文摘要、逐镜脚本对应关系；不接受客户端传入正文、字幕、文件路径或编辑命令。复用原Go原子执行与App Store，未增加持久模板、任务kind、数据库或供应商协议。

- `GET /api/production/tasks/:id/assembly?projectId=...&nodeId=...`：返回真实来源分镜、当前工程完整SHA/revision、任务revision、planningTaskId、voiceAssetId及实测总时长。导入与字幕校对改变工程后，原内容审批仍可作为来源证据，新编辑必须重新绑定当前工程并单独预览确认。原配音素材SHA和时长须与原WAV一致，且从0秒完整使用一次。
- `POST /api/projects/:projectId/production-assembly`：`taskId/nodeId/revision/projectSha256/shots:[{segmentId,assetId,durationMs}]`。App只校验传输形状，Go私有`prepare-assembly`重查来源/当前基线并返回detached结果，私有路由不进入公网代理白名单。每镜头100ms～300s、最多20镜头，总长必须与实测完整配音一致；默认按策划时长比例分配，明确不代表ASR语义对齐。操作者可改图和时长；内容无法完整放入时不给自动截断方案。
- 只接受本工程已登记ready PNG/JPEG，≤16MB/3200万像素，常规文件、无符号链接、完整SHA、尺寸与完整解码一致。仅删除当前视频轨中的已选图片片段，再按选定顺序和时长铺画面；有视频、未选画面、锁定/必保、图片关联字幕或超出配音范围的其他音频/绝对字幕则整批拒绝。工程素材文件不删除，独立音频不改；已有配音字幕完整保留（包括人工校对/翻译/样式），不补写重复转写，尚无配音字幕时映射已审核ASR回执。
- OperationPreview展示真实EDL差异与FFmpeg前后帧，取消不写工程；确认一次原子保存及历史，重复确认幂等，可撤销/重做。原子历史`productionSource`保留来源任务、版本、当前基线、逐镜素材/时长和策划比例说明；预览/确认/重启都不重发模型。编辑器后续仍可逐镜裁切、移动、修改字幕并导出烧录MP4。

生产中心在成功转写下提供“组合分镜画面”，显示原分镜描述/旁白、真实缩略图、素材和时长选择、总长及冲突说明。当前是已审核结果的手动选图组合，不是自动素材匹配、逐句对齐、完整Auto模式或渲染后自动质检编排。最终模型内容质量仍未验收。

带附加声音的图片片段也作为冲突拒绝，防止重排图片时移除其手动附加音轨；操作者需先处理该声音。此保护与锁定/必保及图片字幕保护使用同一整批拒绝边界。


## 专业编辑器内统一 AI 剪辑与字幕（2026-11-19）

这是一条现有编辑器的组合预览入口，不是新建生产中心任务系统。用户导入素材，勾选“启用 AI”，分别选择自动剪辑/字幕，填写目标与时长，生成整体预览后确认；之后继续使用原播放器、时间线、校对、撤销/重做和导出。

依赖：原 OperationService 的工程副本 → Go AssistantContextFor → 原配置预检 → Python transcription/唯一 Gateway（仅选择字幕时）→ Go 补全上下文 → 原文字 Gateway（仅选择剪辑时）→ Go PrepareAssistant/TranscriptCommands/ApplyCommands → 原 OperationPreview → confirm/唯一 Store。取消不写工程，确认不重发模型，已发生模型请求不能撤回；重复生成预览可复用ASR缓存，但文字规划是新的显式请求。不自动重试或切换服务。

模型只接收当前画面片段的源/时间线范围、已有原文字幕和所选真实ASR，不发送本机路径。Go严格解析 `{keep:[{clipId,sourceInMs,sourceOutMs}],conflict}`，拒绝未知字段、多余输出、重复/越界、锁定/必留、句中裁切和目标时长冲突。每个原片段最多保留一段，最多100画面片段；字幕最多16份带原声的素材。转写结果沿用源时间映射，已有字幕/人工校对保留。结构改变遇独立音轨或绝对字幕时拒绝，操作者可改为只生成字幕或先人工处理同步。

所选文字与ASR服务分别预检；ASR需要当前音频授权与OpenAI兼容verbose_json时间戳协议。Python每次发送前复核Go当前授权/预算（production-planning或transcribe-audio）；未知价格且设置预算上限时零发送，不修改上限或伪记费用。已配置只代表配置齐全，不代表真实能力已验收。没有Key的本地编辑/校对/导出保持。

此入口目前是同步准备请求；未加入持久Agent队列/断点恢复，无视觉理解、高光评分、说话人分离或长视频性能承诺。本地文字/ASR夹具加真实FFmpeg验证技术闭环，真实供应商内容质量继续独立验收。


### 同一工程工作台与完整方案

剪辑器内的字幕校对/翻译、创作/配音、任务导出、参考和AI设置复用原组件，展开工具不会替换播放器、卸载时间线或另存工程。AI主操作固定可达，确认自动字幕后直接展开校对；句段定位控制同一播放器，手动校对仍直接原子保存。懒加载资源失败仅影响工具区，并提供手动重新载入，不自动刷新当前工程。

统一剪辑可选阶段流反馈真实校验/ASR/规划/执行校验，停止传给已有Gateway；无改动也展示完整只读方案。已确认报告随原历史保存，本机表单偏好仅保存目标与功能选择，不保存Key或扩大服务授权。工程后续改变时，旧报告标为上次记录。模型被长度截断、拒绝或JSON不完整时保留错误和输入，由操作者调整后显式重试；重试不是自动续写或自动模型回退。未确认准备仍是有时限的原OperationPreview，不把它写成持久DAG任务或应用重启后可恢复。


## 文章生产试验流程

`article-production` v1 复用原 Agent Session 和工具注册，顺序为脚本、分镜、自动校验、WAV、时间戳转写、自动校验、报告。规划使用 `providerId`，配音使用 `voiceProviderId`，转写使用 `asrProviderId` 和可选 `language`。仅接受 Auto。脚本段落和分镜按顺序对应，配音读完整校验后旁白，最多 3000 字。使用当前授权和预算，重启保留完成节点，显式重试仅替换失败节点所用服务。实际服务和模型写在各节点回执。

转写从已解码配音回执解析 WAV，并以摘要验证私有工程分析副本。转写结束清理该副本。保留原任务回执、WAV 及既有转写缓存。用户从工程图片选择分镜素材后，原 Go 导入和编辑命令准备整批结果。图片、配音和字幕通过原 OperationPreview 保存为一步。确认时复核任务与工程版本、图片及配音摘要。已有独立音轨或不适于重排的画面时暂停应用并保留产物。导出及成片检查沿用专业编辑器现有入口。

文章生产默认开放创建。将 Go 服务环境中的 `AUTO_STUDIO_ARTICLE_PRODUCTION` 设为 `0` 可关闭创建，已有任务仍可读和显式重试。

完成任务后，`production-assembly?deliver=mp4` 可在同一工程操作内保存原子组合并启动导出。`useImageOrder` 由 Go 优先按已有时间线的图片顺序选图，其余按素材库顺序，图片不足时重复使用。手选继续使用原 `shots` 输入。Go 导出从已保存的组合历史和工程版本读取实际 EDL，重新核对使用素材 SHA-256，编码烧录字幕 MP4 并检查该文件。项目的导出记录携带文章任务 ID、组合操作 ID 以及报告或检查错误。相同组合保留一份已完成导出，撤销时间线保留交付和报告。


`article-production` v2 的创建请求同时将任务持久排队，页面可以通过原任务列表读取进度。先核对工程图片，空工程在模型调用前停止。模型节点之后添加本机 `article_assembly` 与 `article_export` 两个顺序节点。Go 负责调度、状态、重试及回执，通过专用本机服务会话调用原 App OperationPreview/confirm 与导出传输。编排仅在对应运行节点和原工程摘要匹配时准备，导出绑定已保存的组合操作。重启保留完成节点，未完成节点可显式恢复或重试。成片检查未完成时保留文件和实际检查错误。旧 v1 仍通过显式开始执行。未开启创建入口时可继续读取已有 v1/v2 任务记录。


`article-production` v3 增加 `match_article_images` 节点，依赖已校验的分镜和旁白。最多比较 8 张当前工程 PNG/JPEG，优先纳入时间线上使用的图片。Go 核对素材登记和内容摘要。Python 通过唯一 Gateway 发送压缩 JPEG、分镜描述及旁白，发送前复核文字、画面授权与预算。模型必须按分镜顺序返回已知素材 ID 和理由，失败则保留已生成脚本等待显式重试。组合提交再次校验原素材与选图回执。工程记录关联选图节点及回执摘要，任务保留附件摘要和理由。未选的候选图片保留在素材库。


自动成片 v2/v3 可随创建请求保存 `techTitle:true`。组合阶段从已校验脚本标题创建原生 `tech-line` 顶部 Cue，随画面、配音与字幕一起提交。自动标题最多显示 32 个字符（过长加省略号），保留完整策划标题，显示时长取首镜头与 2.4 秒中的较短值。自动标题标记为自动生成。成片和导出预览渲染该效果，对白 SRT 不含它。

自动成片 v2/v3 也支持 `techFlow:true`，与 `techTitle` 二选一。Go 使用已校验的脚本标题和分镜描述，保持分镜顺序，每页最多五个节点，编号连续。每页绑定这一组首个分镜的第一张图片，显示至该片段结束或 3.6 秒。标题和节点分别限制为 60 和 28 个字符，过长时显示前文与省略号。所有页面随画面、配音与对白字幕一次保存。工程组合记录保存 `productionSource.openingEffect = "tech-flow"`。动效生成复用已有模型结果，预览和编辑均在同一工程进行。

在实拍剪辑工作台打开「更多 → 创作」，选择文章到成片模板，在「画面动效」选择「科技流程图 · 分镜节点」。出片后从「字幕 → 科技流程图」定位并调整每页内容。

自动成片 v2/v3 使用同一份已保存的 ASR 回执尝试对齐画面。Go 忽略转写和脚本的空格、标点、大小写及全半角差异，核对完整顺序。分镜的旁白起点与实际转写分段起点一致时，使用该分段的实测时间。两个可核对切点之间仍按分镜时长比例分配。回执不匹配、无可靠分段起点或画面时长不足时，保存原因并按原分镜比例继续出片。此步骤复用现有转写，不增加模型调用或人工审批。

组合历史与自动编排回执提供 `voiceTiming`。其中记录 ASR 原回执摘要、切点总数、逐个已匹配分镜的起始时间和转写分段序号，或者比例编排原因。基础组合来源标记 `timing: "proportional-plan"` 延续用于旧版导出兼容，实际是否采用旁白锚点由 `voiceTiming.anchors` 说明。当前工程仍处于这次编排时，可以从执行记录中的「旁白对齐」定位。后续修改和撤销后可继续阅读原时间记录。转写字幕、配音原文件、素材匹配结果随原工作流保存。


### 知识讲解使用原稿

为文章生产提供 `sourceNarration: true` 时，Go 按原稿的非空行建立本地脚本回执，最多 20 段和 3000 字。分镜返回内容必须逐段对应，配音使用任务保存的完整原稿。此模式使用同一音频授权与预算，向转写服务请求词时间。Go 核对转写正文与原稿，校验通过后按实测时间拆分字幕并还原原文标点。跨段切点需要与文字相符的词级边界。匹配失败时保留配音，在转写步骤可显式重试。任务格式沿用 v1/v2/v3，普通文章改编仍使用原来的脚本与分镜流程。

知识讲解默认勾选「添加背景音乐」。v2/v3 任务记录 `backgroundMusic: true` 后，Go 本地生成与配音等长的「轻柔脉冲」WAV，按 22% 音量、最多 500 毫秒淡入和 900 毫秒淡出放入独立配乐轨。旁白仍在原音频轨，两轨可同时试听。提交前复核两份工程副本，画面、声音和字幕一次保存、一次撤销。取消、过期或校验失败时清理暂存。配乐开关关闭或既有任务缺省该字段时，仍按原配置编排。已有独立音轨的工程继续报告冲突，避免静默修改人工剪辑。

### 单段重配

在当前讲解成片任务的「重配一段讲解」里选择时间范围并修改正文，点击「重配此段」即排队。Go 以保存的逐段或逐词切点核对段落，绑定当前组合操作及工程摘要。新任务只请求所选段落的配音及转写。短旁白填充静音，允许在保留音高的前提下最多加速至 1.35 倍。转写使用适配原时长的 WAV，保存前核对待入轨副本与转写摘要一致。过长、锁定、过期或该段存在经校对字幕时，界面返回具体原因。

两侧旁白继续引用原素材的相同源区间。画面切点和独立配乐维持原时长。新的段落文字、配音、字幕及来源记录以同一操作保存，支持撤销和重做。成片按原流程导出并检查。继续修改时从最新成片选择段落，可以复用之前重配过的内容。原稿、旧配音和旧成片可在来源任务中查看。

撤销或重做后，Go 按持久化的操作记录核对恢复出的片段和字幕，匹配原组合后返回对应任务及工程版本。旧任务记录也可恢复入口。重新打开同一工程时，创作页显示当前成片的段落；撤销、重做和读取历史均不请求模型。时间线已变更且无法匹配原组合时，保留历史成片供查看，继续重配需先恢复到匹配的版本。
