# AI Auto Studio 开发验收记录

## 2026-11-20：M1.1连续对话、实际画面与原子剪辑

- 代码`ced411ecd2d88dc7191d8810fb3c42310604f7ce`：编辑器新增连续对话与原Go工作流会话，最多12轮历史+当前工程；Python从本工程SHA匹配素材实际抽最多8张JPEG，经唯一Gateway按text/frames和预算复核发送。问答只读，方案仍经原OperationPreview/confirm，未扩EDL或另建Store。接口/边界见AI_WORKFLOW和EDITING_PROTOCOL，详细证据见[EDITOR_CONVERSATION_ACCEPTANCE.md](EDITOR_CONVERSATION_ACCEPTANCE.md)。
- 本轮最终完整执行：App18文件118项、Go8测试包及editor/workflow/httpapi race、Python126项、生产构建、发布门禁3项全部通过。新增真实FFmpeg抽帧/三类协议/授权预算负例/历史持久恢复/实际裁切和MP4；模型夹具与真实调用分开记录。初轮Schema类型规范化与只读预览错误提示已修复后全量重测，没有跳过失败。
- 实际浏览器连续消息→抽帧→第二轮方案→取消→重开→确认→真实两段时间线/播放；刷新保留消息/结果，设置往返保留未发送草稿，1024/700px无横向溢出、最小12px、控制台无错误。右侧对话贯穿桌面工作区；截图是明确彩条/模拟回复夹具，非参考效果成片。
- 真实服务器gpt-6.1-sol使用MDN CC0公开视频，8张实际抽帧正确描述红花、紫边叶和后期开放，人工比对源帧；第二轮按指定0～2秒、3～5秒生成真实方案。两任务各1次请求，输入/输出分别5982/123、1055/307 Token，costUSD=null。取消/重开/确认/导出无额外模型请求；完整解码4.022秒1920×1080 H.264/AAC MP4，1550361字节。不是自主语义高光验收。
- GitHub完整验证/部署44586496881、双平台安装后/发布44586496056全成功；Release desktop-v0.3.0-ced411ecd2d8已发布6资产。两报告同SHA、新对话夹具各2次请求与完整操作/导出PASS，原无Key/ASR/字幕/多范围回归保持；macOS ad-hoc完整seal PASS/未公证，Windows未签名。已下载报告/manifest/SHA256SUMS并核对GitHub摘要；安装包仅核对元数据，未本机重下整包。DMG254238523字节/SHA40bdac3c37a65186208bc2ad4599341bd85ebf53f0b30cdadad47f2b46c8c953；EXE258620021字节/SHA28d9ad7e39efc7796c4ddc2b9f5f47bc25a56ff6bf518b8b67491cbd8dd78ee1。
- 原11工程完整摘要、加密Key/绑定与预算保持，额外新建一个明确公开样片验收工程。两个服务器服务active，剩余814718976字节。隔离浏览器服务已停止，证据保存在`../outputs/ai-auto-studio-conversation-2026-11-20`。M1.1限定闭环关闭；M1.2字幕组合、M1.3三步执行、M1.4长素材与M2/M3视觉成片继续未完成，不宣称达到完整参考效果。

## 2026-11-19：分镜组合

- Go新增来源链、当前基线、手动字幕保留、两镜头实测比例、锁定/必保/未选画面/关联字幕/图片附加音频/时间冲突、图片摘要与符号链接、重启零重发测试；workflow/httpapi race通过。App集成扩展原脚本衔接，实际上传WAV/PNG、审核ASR、真实前后帧、预览取消/确认幂等、撤销/重做、重启、烧录MP4及完整解码/音频质检。
- npm test 11文件/106测试、Go7个受测包、Python109测试、build通过，发布保护3测试、部署策略15测试通过。
- macOS arm64实际Electron目录包通过无Key编辑/PNG/资料包/配音字幕回归及组合方案，最终1.034秒H.264；来源文字请求2次/TTS1次/ASR1次。明确本地计划、提示音、PNG及时间戳夹具，非真实供应商内容质量。
- 浏览器实际表单/时长冲突/取消/确认/工程过期刷新/真实缩略图与前后帧通过，700px无横向溢出、文字≥12px。修复兄弟组件重复key，轮询后只有1个结果区，新加载无警告/错误。截图和JSON证据：`../outputs/ai-auto-studio-assembly-2026-11-19`。
- 最终d68e598a728730d9795a596cbf45f20795e15b4a的完整验证/自动部署Actions44452632818成功；认证HTTPS复核线上精确SHA，8个原Project下载字节SHA、Key绑定标记和预算保持，encryptedStorage=true。只读验收未调用模型或修改工程，证据为同目录server-baseline.json/server-enabled.json。
- 双平台Actions44452632832全部job成功：macOS job135320282691实际DMG只读挂载、Windows job135320282312实际NSIS安装后运行。同SHA报告均为noKey=true/result=PASS，组合取消/确认/撤销重做及1.034秒H.264烧录MP4通过，策划2次/TTS1次/ASR1次。Release desktop-v0.3.0-d68e598a7287的6个资产已发布；两报告/manifest/SHA256SUMS真实下载并核对GitHub大小/SHA，证据在同目录Release标签子目录。manifest记录DMG 252222469字节、SHA256 12d3aaad5e7b0ef32ded94b3ff8beebbb1c3f330c74d419db8c6fab2c8acc377，EXE 258408031字节、SHA256 f9e8252aab73454896dd20af01ce854f01856e05f77a18b3ee76ae1513a5fd61；本机未重复下载完整安装包，不以清单核对冒充整包下载校验。
- 真实供应商质量、自动画面匹配/逐句对齐、渲染质检持久编排、物理设备/原生窗口与正式签名继续待办。

## 2026-11-18：已审核脚本衔接配音

- TypeScript106项、Python99项、Go7包及editor/workflow/httpapi race、生产build通过。Go回归包含未审核/不匹配审批/错误节点/过期版本/过期工程/3001字拒绝/JSON空白等价/来源持久/幂等冲突；App真实HTTP覆盖401/拒绝注入正文、重启零重发、预算零语音请求、两次策划不重算/一次合成、原工程和源任务不变。初次受限测试因本机监听失败，允许监听后全量通过。
- 浏览器明确本地夹具：已审核脚本→选择音色→创建pending→显式开始→播放1秒提示音→批准4/4报告→返回来源策划，1280px scrollWidth1280、700px scrollWidth685，文本最小12px、console无warn/error。截图script-narration-settings.jpg、script-narration-settings-narrow.jpg、script-narration-reviewed.jpg；没有真实供应商内容质量验收。
- macOS arm64未签名`release/script-narration-verified/mac-arm64/AI Auto Studio.app`实际启动，原无Key媒体/字幕/渐变/PNG入轨/资料包/人工记录回归通过。新增包内两次明确模拟策划请求→派生pending不发送→1次WAV→审核→原OperationPreview取消/确认→真实5.022秒H.264 MP4，sourceTask=task_81dc50f05dad28925c009f341836e41c、voiceTask=task_97df4341c8175df919a5b727402f2e89，正文SHA256 7f5adb77c7e8af8bcb7334194dfcf0f24f1418614852d181b953ed49e5a4462d。完整无Key基础导出3.022秒1920×1080，SHA256 f7d77d7f66edcb88ddcb23011104e1cab51e75694b5739dfabe7333aa59ea711。首次流式WAV测试头长度无效被完整解码拒绝，改为本地完整WAV夹具后通过，未修改产品校验。revision=null表示工作树本机打包，不冒充CI对应SHA；新提交部署另记。
- 最终d290fc42a4d6393eb0f21e693457cd5b847eea78通过服务器Actions44286697491全验证及自动部署。HTTPS同SHA、11个文字模型无gpt-image、真实图像请求0；既有审核测试ZIP摘要保持，人工prepared审计正常。来源API使用task_c196d7502bc760576026e34fd524f474创建task_93d99dcb7ac950b0b2f5a5dce41ec108为pending，重复相同请求返回同ID，再取消；所有步骤attempts为空，原策划revision/工程下载字节保持、模型请求0。SSH核对readlink同SHA、两服务active、原52文件/主密钥/Key恢复/budgetLimit=null保持。
- Windows Actions44286697370/job134741083621真实安装后JSON已提取：win32/x64、revision=d290fc4、无Key、2片段/2字幕、原媒体/声音渐变/PNG→MP4/7文件ZIP/人工记录回归通过；新增脚本衔接planningRequests=2/voiceRequests=1，正文SHA256与macOS相同，预览取消/确认后5.035秒H.264 MP4。基础导出3.022秒1920×1080、1307211字节，SHA256 e5d896a32c03d1b32cb626e09b490d8d1276792cfee0221d23b836c8b0962080。artifact14420915007的258678394字节ZIP、GitHub SHA256 c925ba1f913a510a6000d1db3b24ed5f6a133b2df48e9752d9a03d260b36407d，NSIS/blockmap/JSON保留到2026-11-25；此最新整包未本机下载。所有供应商内容均为明确夹具，未声明真人TTS/GPT图像质量、物理Windows/原生窗口或签名。另15项部署策略本机测试通过；GitHub只读查询曾TLS中断，重查后取得实际报告，没有重放部署或模型请求。

## 2026-11-18：22c4e63最终服务器与Windows证据

- 代码22c4e63c8d2c8b104c4874c4f34b411b9a299e43的服务器Actions44278222918和Windows44278223027均成功。HTTPS复核同SHA、图像默认模板已启用、hasKey/encryptedStorage=true、budgetLimit=null；实际models重新读到11个文字模型、gptImageAvailable=false、图像生成POST为0。公开软件测试包新增一条other/prepared操作者记录，原bundle_7492d84509dcf3000bc7dd04f2852055 ZIP SHA256 d15e268141e90dd117bc7434c3f2f0c5e8a63a256b3113aba98cb6d2802e610f保持，无外部发布。SSH复验readlink同SHA、两服务active、原52文件/主密钥摘要保持。
- Windows真实job134711730418安装后报告：win32/x64、无Key、2片段/2字幕、声音渐变首尾/中段RMS0.0673815915/0.2161063225；3.022秒H.264 1920×1080，1308580字节，MP4 SHA256 328e59bf6684be4b5b5c0c528c74b5db3195e7012ced7aa79562c83d5302d8c9。明确绿色PNG→5.022秒MP4→7文件资料包→两条人工记录及幂等通过，包SHA256 32a22f8bf65204768adbe4991f2a347fa53518c1fb29c84f77f4372192263ed2。artifact14415823254（258665850字节，GitHub SHA256 2498647bf96255ef46f53e11bd181c7c27a95d53c518b0c3ce4367d5f56afe9a）含NSIS/blockmap/JSON，保留至2026-11-25；此整包尚未本机下载，不把旧4a安装器当新版。物理Windows/原生窗口、真实模型质量和签名仍未验收。

## 2026-11-18：人工发布记录

- TypeScript105/Python99/Go7包、editor/workflow/httpapi race、生产构建通过。复用真实MP4/JPEG/ZIP测试人工记录幂等、冲突、并发仅一个提交、取消/落盘失败、坏记录/URL/符号链接/篡改ZIP拒绝和64条审计上限；原工程与成片字节保持。重启/ZIP描述记录恢复后完整审计相同。初次文件名与原publication模块冲突，已完整恢复原文件并另存manual_publication，全量重新通过。
- 浏览器实际保存哔哩哔哩失败原因，保留此前抖音申报；重新读取仍为3条，真实下载JSON的events=3、最后failed与备注一致；1280px scrollWidth1280、700px scrollWidth685、最小可见字号12px、console无warn/error。截图docs/screenshots/manual-publication-record.jpg为明确软件夹具的操作者申报，未实际访问或发布到平台。
- 最终macOS arm64未签名目录包release/publication-journal-verified实际启动，包内API通过原无Key编辑/字幕/声音渐变及本地PNG夹具→5.022秒H.264→文案审核→7文件ZIP→两条人工记录与幂等/ZIP摘要不变。包bundle_767245add38644023472ca3a5faf90c4、SHA256 e2f038d8e1d73e581d0d3e5f6490c46f39fd384ad9c73300f7c76bc107fc03d0；没有实际GPT质量、外部发布、原生窗口点击或正式签名验收。
- 图像默认入口42a5ddb的Actions44274287836和Windows44274287692均成功，Windows job134698337390实际安装后图像/Go MP4验证通过，artifact14413559915可下载；线上readlink同SHA/两服务active、原52文件/主密钥/Key恢复/预算null保持。本机再次读models时TLS连接中断，未生成图像；上一实际列表11个文字模型，不能把失败请求记为最新列表已核对。

2026-11-18声音渐变：TypeScript104/Python83/Go7包、editor/workflow/httpapi race、部署策略15项、生产构建通过；原声/视频替换音频/延迟背景轨三条真实FFmpeg解码曲线测试、App取消/确认/撤销重做/重开/原子批次失败/真实MP4测量与源文件摘要保持。macOS `release/audio-fades-verified/mac-arm64/AI Auto Studio.app`实际启动，独立userData无Key通过2片段/2字幕/Go渐变导出，3.022秒H.264/AAC 1920×1080，首尾/中段RMS0.0672519/0.1734474，包内Go摘要与本次构建核对。页面CUA初始化超时，本次不声称实际控件点击通过。兼容后端392671c已通过Actions44265740806，先上线兼容再发布控件。

Windows4a186cc真实报告来自artifact14407703343：win32/x64、无Key、真实媒体、2片段/2字幕、H.264/AAC 1920×1080、3.022秒、1307244字节、MP4 SHA256 `10ea1d4f3c9c58fb1cbf9972ceffbd13b556fe490b9865896e3e02ab85f34445`。完整258589427字节ZIP已下载并核对GitHub整包SHA-256 `b5eacb11b883758016c7aecd5d609c6a292c3616fdf6004d66d7f513eaeb7cc3`，NSIS/blockmap/JSON已提取到outputs/ai-auto-studio-windows-2026-11-18；该基线包早于声音渐变和图像功能。


2026-11-18追加：4a186cc服务器Actions44260135462成功，线上readlink核对同SHA，两服务active，原52文件/主密钥/Key恢复/预算null保持。Windows Actions44260135190的构建/安装/实际服务导出全部成功。最终声音渐变ffe7e6e的服务器Actions44266907293与Windows44266907135均成功；Windows真实安装/解码测得head/middle=0.06738159149079065、tail/middle=0.21610632254801218，成片1307211字节、SHA256 e5d896a32c03d1b32cb626e09b490d8d1276792cfee0221d23b836c8b0962080；实际日志报告保存为windows-audio-fades-verification.json。artifact14410478862的258594683字节新版ZIP尚未本机下载。Windows物理设备/原生窗口点击与正式签名仍未验收。

## 2026-11-18：GPT图像素材

- TypeScript105/Python99/Go7包、editor/workflow/httpapi race与生产构建通过。Schema/授权/预算/撤销授权/缺模型无POST、发现后撤销、限量/格式/超时/外部URL拒绝和脱敏；PNG完整解码/尺寸/摘要、读取401/206、审核/重启不重发、导入取消/确认/撤销重做/真实Go H.264导出和原文件不变均通过。
- 浏览器实际新建图像任务→已保存PNG预览→批准4/4报告→真实前后预览取消（0片段）→确认（1片段）→撤销（0）→重做（1）。1280px scrollWidth1280、700px scrollWidth685，可见字号最小12px，console无warn/error。截图docs/screenshots/generated-image-operation-preview.jpg与generated-image-review.jpg；单色绿色PNG来自明确本地模拟供应商，不是真实GPT生成画质验收。
- 当前服务器Key的models实际返回11个文字模型，无gpt-image；未向不支持模型发送图像生成请求。兼容代码先部署、后启用默认模板，最终安装包/线上状态另行记录，不宣称完整文章自动成片。
- 兼容c020be8已通过Actions44272738914的验证与生产部署，再启用gpt-image默认模板。最终macOS arm64未签名目录包release/image-verified实际启动，scripts/verify-desktop-package.mjs同时验证原无Key真实编辑/字幕/声音渐变及包内Python图像模块：预算0请求、缺模型仅GET、人工重试后1次明确本地PNG生成→完整解码/401/206→审核→入轨取消/确认→真实Go导出5.022秒H.264 1920×1080；图像SHA256 08c5ccb8439f39bec97399e3ca48c0b22785f0db778846f7d8b335492777a1d6保持，输出MP4 SHA256 349c7e0bfded4b9f72153807f833e62762c2094bd03d7bf8024e369c00042b35。报告revision=null表示本机工作树构建，代码部署SHA另记，不冒充GitHub产物；不是原生窗口点击/真实GPT画质/正式签名验收。


## 2026-11-18：资料包恢复及线上真实模型

- f7aef22ce7b6d496021b35d9efa10f64de54019f通过GitHub Actions44254182092的三语言验证/生成漂移/15项部署策略/Linux构建/自动部署及HTTPS精确版本验收。两个服务active，原52文件和主密钥摘要不变，hasKey/encryptedStorage=true、预算null保持。
- 服务器HTTPS公开黑白测试夹具：真实源切换1/2秒→审核；已绑定gpt-6.1-sol单次文案生成（384输入/121输出Token，costUSD=null）→人工改标题/批准→真实3.022秒H.264成片/对应SRT/JPEG/校对文案/真实质检及manifest共7文件ZIP下载/逐项摘要通过。任务task_6aa7b328e28b19564b26ef112c724506，包bundle_7492d84509dcf3000bc7dd04f2852055，24709字节；没有重复询价、自动切模型或把未知价格记零。
- 恢复代码全量TypeScript94/Python77/Go7包及editor/workflow/httpapi race/构建通过。真实模拟ZIP提交后记录丢失→重启→原记录/时间/摘要恢复并下载；完整ZIP未改，不重发模型。拒绝不完整ZIP及虽重算清单摘要但与审批不符的替换文案，保留无效文件；仅超24小时匹配常规临时被收集，原视频/交付/其他文件/新临时/符号链接保留。
- 最终恢复版本macOS arm64目录包已重新打包、实际启动并重启；模拟记录丢失后从原ZIP恢复出逐字节相同记录/创建时间，下载摘要不变，额外模型调用0次，包bundle_3e8e872c2647c76a6e8903aa3955cd7b。25e6e357f44f73b25816bffca8f368f0ef0f725c已通过Actions44256893701验证/部署/HTTPS；同公开测试工程先备份记录→模拟丢失→列表恢复→受保护下载通过，原记录逐字节/ZIP摘要一致，额外模型请求0次，原52文件/主密钥/Key/预算保持。初次下载脚本漏取bootstrap媒体Cookie返回401，修正脚本后通过，未放宽产品认证。原生窗口/Windows/签名及最新页面截图仍未验收，浏览器连接连续超时不记作通过。

## 2026-11-18：真实发布资料包

- TypeScript94项、Python77项、Go7包、editor/workflow/httpapi race及15项部署策略测试通过；生产构建通过。生产中心按页加载，初始JS466.83kB、生产页35.78kB，EDL Schema未变。首次受限测试被本机端口权限阻断，获准监听环境重跑全部通过。
- 真实FFmpeg2秒H.264夹具与导出SRT，经Go成片质检/截图/ZIP；验证7项、原视频/SRT字节、人工校对文案、JPEG解码及6个文件和ZIP摘要、幂等、不额外模型调用、不改原文件，拒绝未批准/过期/越界/符号链接/篡改及容量上限。App验证401、严格Cookie的206Range、跨站400/origin及重启后列表/下载。
- 浏览器明确模拟供应商生成→修改标题/标签→批准4/4→0.5秒截图→生成并下载资料包，7文件/0.83MB；解包内容及各文件摘要/JPEG/质检验证PASS。重启原工作区后显示已保存包和相同SHA。再次下载/截图的浏览器自动化超时，未把本轮最新窄屏、字号或截图当作通过；此前文案页1280/700px记录仍是此前版本。
- 最新macOS arm64目录包release/publication-verified实际启动，Go包内二进制摘要一致；独立userData/API验证无Key真实视频导入/字幕/Go导出、1/2秒源切换候选→审核、明确模拟文案→校对、真实3.022秒H.264成片与7文件ZIP/各摘要/持久列表通过。使用已安装同版本Electron45.3.3离线打包，未签名；不计作原生窗口点击/Windows/真人模型质量。
- 真实模型与服务器验证另行记录，不把夹具当作TTS/ASR/图片模型能力。


## 2026-11-18：文字配音闭环

- 唯一Python Gateway新增兼容audio/speech；Go工作流登记generate_voice和voice-narration，沿用现有会话/工具审计/Schema/手动重试/审批。当前能力/文字授权/有限预算发送前复核，未估价且有上限时不发送。供应商错误正文不回显，usage和costUSD未提供均为null。
- Python限制16MB与WAV头，Go完整解码/实际时长/SHA-256后持久保存；受保护读取支持Range，缺失/损坏/符号链接拒绝。导入复用Go PrepareImport(audioRole=narration)、registerAsset/addClip和原OperationPreview，取消不保存，确认后支持撤销重做、真实MP4混音。
- 全量TypeScript9文件/92项、Python69项、Go7包通过；workflow/httpapi/editor race通过；生产构建、git diff --check及Impeccable检测通过。App集成同时验证有限预算零请求、429脱敏/人工重试、重启持久音频、401/Range206、导入取消/确认/撤销重做与真实解码音量。
- 浏览器实际运行本地提示音/测试图工程，试听→审批→报告→导入预览取消/确认→专业编辑器MP4导出通过；刷新可读取已保存音频。1280px与700px无横向溢出，最小可见字号12px，控制台无warn/error。截图screenshots/voice-narration-review.jpg。配音模板标题已独立显示，避免沿用策划说明。
- 最终macOS arm64目录包位于release/agent-verified/mac-arm64/AI Auto Studio.app；包内Go/Python SHA-256与输入一致。独立userData实际启动，通过包内API完成提示音生成/试听字节读取/审批/音轨导入/Go混音导出/质检报告。真实3.022秒H.264/AAC，前0.8秒mean_volume=-24.1dB；有限预算0次、明确重试后1次本机模拟供应商请求。任务task_a04df4a3de0c0b9d2262c3153beebc1a，质检task_f2dfa5d1913f6cddf7df5c3ca461d5bb；测试实例结束后关闭。包内UI、传输协调器和EDL Schema与最终构建一致；包内Schema路径为node_modules/@auto-studio/edl/schema。
- 功能7b80c9223355001d2000d98de2afb51024293727已推送并部署/opt/ai-auto-studio/releases/20261118-7b80c92；发布包SHA-256为198211169d3712faf0e499ea63456f07950092827df5313877bdf1c765f4b6b1。两个服务active，原43个文件及主密钥摘要全部一致，已绑定Key可恢复，encryptedStorage=true、budgetLimit=null未变。服务器HTTPS真实编辑/字幕/烧录导出/下载/就绪DAG通过，测试MP4为1920×1080 H.264/AAC、3.033008秒；未调用模型。
- 本机经保存的服务器CA证书实际访问公网HTTPS：登录/绑定Key恢复、3项工具与voice-narration模板登记、本地成片完整解码→审核→报告通过（task_07ba2ff31fd6d75e2759a0dfc34a9c89，3033ms）；工程内容不变、语音能力设置未变、模型调用0次。
- 音频为明确标识的PCM提示音，不是实际真人配音；不计作真实供应商语义质量、多语言/情绪/声音一致性、原生窗口点击、Windows或签名验收。当前服务器现有Key未声明语音模型，不向其发送语音请求。完整文章→字幕→新EDL→成片自动生产仍未交付。

## 2026-11-18：本地成片检查发布与预算保护补验收

- `0750508` 已推送私有仓库，服务器运行 `/opt/ai-auto-studio/releases/20261118-0750508`。两个服务 active；公网 HTTPS 登录→本地检查→人工复核→报告成功，任务 `task_b7d5724f3c36e47cda35c9386e9d1272`，实际3033ms/1920×1080、无检测候选。发布前20个原工程/成片/任务/模板/凭据文件哈希及主密钥哈希均不变，绑定 Key 仍可恢复。
- 最终 macOS arm64 未签名目录包 `release/agent-verified/mac-arm64/AI Auto Studio.app`：包内 Go/Python 哈希、asar UI/Schema 与最终构建一致，独立 userData 启动 PID18032 / 56301；包内 API 实际导入/Go导出→完整解码检查→复核→报告成功，真实4022ms，黑场/冻结候选21～2021ms，工程和MP4字节不变。未计作原生窗口点击/Windows/签名验收。
- 最终生产页在1280px与700px视口均无横向溢出、可见文字至少12px、控制台无warn/error；截图 `screenshots/export-quality-report.jpg` 来自明确标识的测试素材。
- 预算保护补充：每次策划调用前经 Python 复核 Go 当前 settings；有上限而文字模型价格未知时返回 `budget_unknown` 并暂停，不向供应商发送、不改预算、保留已完成节点。集成测试覆盖创建后设置上限、脚本在途时设置上限、明确重试只补分镜。完整模型价格/预留/结算账本仍未完成。
- 补充后全量 TypeScript 9文件/91项、Python59项、Go7包通过，httpapi/workflow race通过；生产构建通过，UI资源与上一成片检查版一致。首次受限运行被本机监听权限阻止，在获准本机服务环境完整重跑成功，未跳过进程/真实媒体测试。EDL Schema未变，git diff --check通过。
- 预算修复运行版本 `b1687ac396bdaa9a96a68ac3949687169741b9cd` 已推送并部署于 `/opt/ai-auto-studio/releases/20261118-b1687ac`，发布包SHA-256 `52eb143c4886ebb1d6b14ca2c3a73d72deb8a2d93eee0d8b709723186e328de0`。发布前35个已有工作区文件及主密钥（计入35）发布后摘要全部一致；Key恢复、encryptedStorage=true，原预算null未改变。
- 本版服务器真实HTTPS回归通过：访问保护/登录、上传、分割/撤销重做、非法VTT拒绝/取消清理/跨片段映射、EDL、烧录预览和Go导出、MP4/SRT下载、就绪DAG/审核/持久报告。新明确测试成片1920×1080 H.264/AAC、3.033008秒。另运行成片检查 `task_5bdddae26db1672dc830f7de6ba60bff` →复核→报告成功，实际3033ms、无候选，工程/成片字节不变，未调用模型。
- 最新macOS目录包重新构建，使用项目已安装且版本一致的Electron45.3.3；Go/Python二进制及asar UI/协调器/Schema比对一致。独立userData实际启动PID87609/56736，包内API证明：有预算上限供应商调用0次，测试脚本显式解除测试上限并retry后，仅两次明确本机模拟供应商请求完成策划/审核/报告（`task_2b1a5a06667fbbb46252c7ac842678e1`）。本机测试无真实Key，非真实服务计费验收；服务器原预算未修改。
- 同一最新包实际导入测试视频→Go导出→成片检查→复核/持久报告通过（`task_8153b63e648a4bfbc4b9b29646681068`），实际4022ms，工程及MP4字节不变。验证脚本曾误用任务字段type（实际kind）及复用requestId，纠正脚本后完整重跑通过，未放宽应用幂等/数据校验。测试实例验收后关闭；未把API验证当作原生点击/Windows/签名验收。

## 2026-11-18：真实模型与本地成片检查

- `e2bdcb5` 已推送私有仓库并部署到177.0.143.62；HTTPS 回归真实编码/上传/分割/字幕映射/烧录预览/Go导出/MP4与SRT下载/工作流审核通过，成片1920×1080 H.264/AAC、3.033秒。发布前10个原工程/成片/任务文件哈希一致。
- 用户在网页重新保存 Key 后，原 Gateway 实际返回8个授权文字模型，选择原配置 gpt-6.1-sol。真实公开测试文章“公共图书馆使用说明”生成5个脚本段落与5个一一对应的分镜，合计30000ms策划时长；输入1598/输出1557 Token、costUSD:null。测试 API 批准后报告 succeeded，工程文件字节未变。任务 `task_c196d7502bc760576026e34fd524f474`，未冒充已生成配音或MP4。
- 确认无在途任务后实际重启 ai-auto-studio，hasKeys.openai与encryptedStorage仍为true；密文文件0600，未输出/提交真实Key。真实服务列表未提供TTS/图像/视频模型，不以文字模型替代其能力。
- 首轮 macOS 最终包 `release/agent-verified/mac-arm64/AI Auto Studio.app` 已核对 Go/Python SHA-256并启动，PID56027、端口55565，实际包内Python接本机明确模拟供应商执行两次模型调用、审核/报告/工程不变；浏览器查看报告无error/warn、文字≥12px、无横向溢出。截图 agent-planning-report.jpg。此为包内API/浏览器证据，不冒充原生点击或真实供应商证据；测试实例已关闭。
- 新增 Go InspectLatestExport：不拥有工程，复用媒体工具链完整解码最近登记MP4、前后SHA-256、实际时长/尺寸/音轨和blackdetect/freezedetect候选。测试真实编码黑场/静止/运动/无音轨，验证候选范围、不造检测、损坏拒绝、取消与外部符号链接拒绝；macOS系统临时路径别名规范化后回归通过。
- 最终 TypeScript 9文件/90项、Python59项、Go7包及editor/workflow/httpapi race通过，构建成功。App实际FFmpeg导出→本地检查→审核→报告，工程/视频字节不变。UI `index-CMN39tB5.js` 484.30kB、CSS88.85kB；Schema未改。
- 浏览器无Token：实际4秒“2秒黑场+2秒运动”成片，检测0.02～2.02秒黑场/冻结两项候选，人工复核后4/4节点完成、报告保存。1280px可见文字≥12px、无横向溢出、控制台无warn/error；截图 export-quality-report.jpg。候选不是确定错误，不会自动修改成片；音频削波、字幕安全区/同步和语义质量未验收。

## 2026-11-18：Agent 策划与托管凭据

- `73ddcb8` 基线继续实现，复用既有工作流存储/Project/EDL/Gateway，无第二个工程权威。新工具当前只产出脚本与分镜；三模式完整编辑行为、TTS/文章成片不计作已交付。
- TypeScript 9 文件/89 项、Python 59 项、Go 7 测试包通过；workflow/credentials/httpapi race 通过。App 集成启动真实 Go/Python，使用明确标识的本机模拟供应商验证脚本→分镜→审核→报告、实际 Token、429 暂停/不自动重发/人工重试、重开持久结果和工程字节不变。
- 凭据测试覆盖 AES-GCM 密文不含测试 Key、重启恢复、删除后不复活、篡改拒绝、权限检查、并发保存及写盘失败保留旧值。私有 Agent callback 拒绝公开 App Token；撤销文字授权/未知工具不向测试供应商发送内容。模型输出校验失败仍保留用量，分镜不得改写已保存脚本。
- 新增在途分镜请求中断/重开用例：脚本仅调用一次、任务 paused、requiresRetry、resume 拒绝，操作者 retry 后仅补分镜。测试 HTTP 夹具补齐请求体读取和有界清理后通过，无修改生产取消语义。
- 浏览器在独立测试工程检查文章输入、模型/模式/时长、缺 Key 禁用开始和真实配置提示。1280px 与 700px 窗口无横向溢出、可见文字均至少 12px；截图 `screenshots/agent-article-planning.jpg`。Impeccable 源码检测返回 []；未用模拟输出截图冒充在线模型验收。
- 生产构建通过，最终发行版本、桌面启动和服务器验收待下方发布记录补充。EDL Schema 未变更，部署脚本语法与 git diff --check 通过。
- 发布前服务器检查：服务正常、无在途任务、全部 hasKeys=false；已保存 10 个现有工程/导出/工作流记录的 SHA-256 清单用于发布后比对。不能从已选择 gpt-6.1-sol 推断 Key 已持久保存。

## 2026-11-17：AI Auto Production Phase A

- 以干净 `bd41146` 为基线，读取现有约定、PRD/架构/EDL/编辑引擎和真实实现。此前没有 AI_WORKFLOW.md / 持久 DAG，新增 Go 任务元数据模块，未重复创建项目引擎；工程字节仍由原 Store/OperationPreview 权威保存。
- TypeScript 8 文件/87 项、Python 55 项、Go 6 包和 workflow/httpapi/editor race 全部通过；生产构建成功。新增 8 个工作流测试、HTTP 会话/Origin/无效图/越界/未知字段/2MB 边界与故障隔离，以及 2 个真实 App/Go/FFmpeg 集成测试。首次集成夹具使用了不存在的 volume 命令，改为既有 setVolume 后全量通过，未放宽生产校验。
- 覆盖真实工程/EDL/素材、并行依赖和队列上限、不可变模板/幂等、审批/revision、失败不自动重试、最多三次人工重试、上下文超时、取消等待、暂停/重启/已完成节点不重放、存储失败不启动、工程变化拒绝旧审批。原工程 JSON 的前后字节保持一致，专业编辑 setVolume 在任务恢复后仍可用。
- 浏览器使用明确标识的真实 3 秒 FFmpeg 测试文件，创建工作流，看到真实 running→waiting_approval，暂停/恢复后完成批准，节点 5/5，报告已保存；展开 EDL 结果有效，复制模板并保存 v1 成功，error/warn 为空。检查窄视口单列与 1440px 桌面双列，截图 production-workflow.jpg。所有费用为本地检查实际零调用，不是模拟模型账单。
- 未将 Phase A 当作完整 Agent 或文章成片 MVP。Tool Registry/三种模式、TTS、语义画面分析、完整视频质量检查、条件分支、SQL/Redis、归档、多用户、真实在线账号、Windows 和原生窗口点击仍未验收。
- 最终补齐持久记录状态校验和公共接口 409 传输后，重跑两项 App 工作流集成及 workflow/httpapi race 通过。macOS arm64 未签名目录包 `release/production-a-verified/mac-arm64/AI Auto Studio.app` 生成；独立 userData 实际启动 PID 89350、端口 54345，UI `index-DNKX06pq.js` 200。包内 Go SHA-256 `9771ef34b619b28cd1203b48de324c11b547a3b68c9980deee861d25caf603d3` 与最终构建一致，包内 API 实测真实媒体、DAG、暂停恢复、批准和报告，工程字节保持一致，无 Token；仅关闭本轮独立实例。未把包内 API 当作原生窗口点击。
- 发布前复核修正生产页 Tailwind 字号：根字号 13px 时原 text-xs 实际仅 9.75px，现限定生产页 text-xs 为 12px、text-sm 为 13px。生产构建页面实际检查 693px 窄窗口与 1600px 桌面：可见叶子文字最小 12px、无横向溢出，桌面双栏；控制台无 warn/error，更新同名截图。未修改全局字号或工程编辑规则。
- 字号修正后重跑 TypeScript 87 项、Python 55 项、Go 6 包及 workflow/httpapi/editor race、生产构建全部通过。受限沙箱首次阻止本机子服务监听，进程集成测试在获准环境重跑成功，未通过跳过测试规避问题。最终 UI 为 `index-Bes9SgfZ.js` / `index-CHGV-2Tp.css`。
- 最终运行代码为已推送的 `d984cc6`（主功能 `57f3311`）。macOS arm64 未签名目录包在同一 `release/production-a-verified` 路径重建，包内 UI 与构建输入完全一致，Go SHA-256 `4f813f462edd82a546d2e9b6ab9ec8711e5f54d479b98b389f63308d3e710d17` 与当前构建一致。独立 userData 启动 PID 32568，包内 API 真实导入测试视频、5 节点 DAG、暂停恢复、审核与持久报告通过，工程字节未变；仅关闭本次进程组。替代上文旧 UI 包的最终产物，不计作原生点击或 Windows 验收。
- 服务器 `177.0.143.62` 已由 `bd41146` 更新至 `d984cc6`，原账号/证书/工程目录沿用。发布包 SHA-256 `71105ad9c9765b62054d1fb4958586985abea4bedfbfa5a2023c593ef6dbabd2`；发布前无运行中任务，旧工程/成片 4 个文件摘要发布后完全一致，两个 systemd 服务 active。服务器 smoke 实测无 Token 编辑、VTT 原子映射、真实 1920×1080 H.264/AAC 烧录和 SRT、生产 DAG、审核与持久报告均 PASS。
- 本机经公网 HTTPS、使用此前取得的服务器证书验证 TLS：未登录会话 401；登录、bootstrap 媒体 Cookie、最终 JS/CSS、12px 字号规则、真实任务 succeeded 与 1 条审核记录均通过。下载 MP4 为 1,283,224 字节，FFprobe 为 1920×1080 H.264/AAC、3.034 秒。首次公网下载脚本漏 bootstrap 得到 401，补齐真实页面会话流程后通过，未放宽服务端鉴权。IP 自签名证书、真实供应商质量、原生窗口点击、Windows 与签名分发仍未完成。

## 2026-11-17：Go 导入准备与 WebVTT

- 从干净且与远程/服务器一致的 `46f25b4` 继续；App 导入使用 Go PrepareImport，无第二个 Store。媒体复用探测/哈希/缩略图和原子命令，SRT / 纯文本 VTT 全文件校验、时间线片段映射、独立校对/翻译组、锁定整批失败，保留旧 SRT 小数秒归一化。
- TypeScript 7 文件 / 85 项、Python 55 项、Go 5 包及 editor/httpapi race 通过；最终 SRT 兼容性补充后重跑 editor/httpapi 与生产构建通过。Schema 未改，无生成文件变更。新增真实 App → Go 集成覆盖视频原子登记、VTT 取消清理/确认幂等/撤销重做/EDL、坏文件与锁定不部分写盘，以及真实 1920×1080 H.264/AAC 烧录与 SRT；测试样片明确标识为 FFmpeg 夹具。
- 浏览器访问生产构建页面：导入 3 秒真实测试文件、1.5 秒处分割，从字幕页导入 500～2500ms VTT，得到 500～1500 与 1500～2500ms 两段；只校对第一段，第二段原文不变。无 AI Token，无逐次确认弹窗。截图 `screenshots/go-vtt-import.jpg`。
- 最终 macOS arm64 未签名目录包生成于 `release/go-import-verified/mac-arm64/AI Auto Studio.app`；包内 Go SHA-256 与最终构建一致：`d2edfdc01c36a1c8436f99fc8862a0b932b785e21f6ad303101dfad54ecf4d42`。
- 独立 userData 实际启动最终包（主进程 85347、包内 Go 85398），页面及最终 JS `index-Bk4jo98c.js` 均 200；通过包内本机 API 导入真实 3 秒测试媒体、1.5 秒分割、VTT 跨切点得到两个独立组，并验证撤销/重做，无 Token。受限沙箱中的首次原生启动退出，获准后正常启动；这是包内进程/API 验收，不是原生窗口点击验收。
- 服务器既有 smoke.py 扩展 VTT 错误整批拒绝、取消清理、跨切点映射/独立组、确认幂等、字幕撤销重做、真实烧录预览及 MP4/SRT 下载；服务器执行结果单独随发布核对。
- 完整 Go 项目/上传字节/暂存发布/保存/方案/任务协调、ASS 与高级 VTT 仍未完成；真实供应商、长视频、Windows、签名与原生窗口点击未计作通过。

## 2026-11-17：177.0.143.62 单操作者托管

- 基线 `6afba24` 工作区干净且与远程一致。新增 Go HTTPS access gateway、服务器安装 / 构建 / 验收脚本与媒体路径环境配置，沿用原 Project / 预览确认 / Model Gateway，无第二个工程 Store。
- `npm test` 83 项，`npm run test:go` 5 包（含网关 5 项），`npm run test:python` 55 项，生产构建全部通过；网关 `-race` 通过。初次在受限沙箱内监听失败，获得运行权限后重跑全部相关测试通过，不把跳过计作通过。
- Debian 13 amd64，独立 Node 22.22.0（官方 SHA-256 校验）、Python 3.13 venv、Linux Go 程序、FFmpeg 7.1.5 与 Noto CJK。两个 systemd 服务运行于 `auto-studio`，enabled、active/running、NRestarts=0；业务 API 与 Go 子服务仅监听 127.0.0.1，公网只有 HTTPS 网关 443（原 SSH / 系统端口保留）。
- 服务器 `smoke.py` 经 HTTPS 实际登录，验证无 AI Key 的真实媒体上传、预览 ID 确认分割、撤销重做、2.0.0 EDL、Go 导出、Cookie Range 播放与成片下载。FFprobe：1920×1080、H.264/AAC、3.021333 秒。样片是明确标注的 FFmpeg 测试信号，不是业务演示素材。
- 从用户本机公网通过 SSH 取回的证书验证 TLS，登录 / bootstrap / 工程读取 / 下载成功，实际成片 1,308,316 字节；无登录 `/api/session` 401，携带无关站点 Origin 403。未绕过浏览器证书拦截；浏览器入口经 SSH 隧道检查远程页面、真实播放到 2.99 秒、导出设置与已完成记录，验收截图保存在工作区 outputs 部署目录，不含凭据。
- 重启协调器后重新建立 App Session，工程保留 2 段、1 个成片及相同 mutationGeneration，导出文件存在。以非 root 服务账号实际启动服务器 Python Gateway，health 为 ok，未发送供应商请求。
- 使用 IP 自签名证书，首次浏览器访问仍有信任提示；真实 AI 账号、长视频负载、受信任域名证书、Windows 与原生 Electron 交互不在本轮验收范围。浏览器版 API Key 仅服务内存，重启需重新输入。

部署和回滚操作见 [SERVER_DEPLOYMENT.md](SERVER_DEPLOYMENT.md)，未把单操作者托管标记为完整多租户云平台。

## 2026-11-17：继续迁移 App 恢复与操作画面

- 基线 38d229a；复用现有 Go UndoRedo/RestoreEDL/Renderer，提取无 Store 执行器，App 实际注入恢复与前后画面传输。没有第二个 Project 保存者，日常撤销仍直接保存，EDL 恢复保留真实审阅。
- TypeScript 7 文件 / 83 项、Python 55 项、Go 4 包及 editor/httpapi race 全部通过；生产构建成功。新增真实 App HTTP 测试直接验证 Go recovery 被调用、取消不写盘、确认幂等、@1/2.0、跨工程/损坏输入拒绝及撤销/重做。
- Go 新回归验证旧无 profile 快照、optional script/activePlanId 删除、ID/目录/任务/revision 不被快照覆盖、未知工程/方案信息保留、已提交任务/生成素材/交付记录及累计费用保留、恢复方案失效、坏栈失败不部分提交。
- Go operation 模式真实解码 JPEG 验证 960×540、字幕元信息、空时间线纯黑、缺失媒体报错、取消/失败清理。既有两个写入者失败等待测试改为显式注入执行器，继续确保另一侧结束后才删除文件。
- macOS arm64 未签名目录包重新构建，独立 userData 启动 PID 46643，包内页面端口 52213；Go/Python 二进制 SHA-256 与构建输入一致。页面通过文件选择加载真实测试工程 EDL，显示真实 before/after JPEG 和 100%→150% 音量变化。取消返回原工程；重新载入确认，片段属性 150%；撤销100%、重做150%，无逐次确认浮层。
- 磁盘实读 volume=1.5、revision=7，原有两条交付记录保留；previews/*、.render-preview-* 和 .render-native-* 均为空，浏览器 error/warn 为空。截图 go-recovery-preview.jpg、go-recovery-workspace.jpg。最后补齐损坏历史栈保护后重跑 Go 并重新打包；UI/供应商/Python 未改动。最终包再次启动，页面 200，保存的 volume=1.5、两条交付记录均保留；最终 Go SHA-256 为 f8467c0f753ad0d9916fbda5302f2f3cda66741377277ab4e0746fe3fac0f6b7，与包内相同。
- 原生窗口点击、Windows、签名/公证、真实在线识别质量及长视频内容质量仍未验收；完整 Go 项目/上传/暂存发布/方案/任务协调仍未完成。

## 2026-11-17：App 转写、字幕与媒体闭环

- 基线 c80d7c9；App 原子命令和媒体探测注入现有 Go 服务，Python 唯一 Gateway 分段 ASR，Go 字幕映射/样式与共用 ASS 的 FFmpeg 预览/烧录；单一工程 Store 不变。
- TypeScript：7 文件 / 82 项；Go：4 包及 editor/httpapi race；Python：55 项全部通过。生产构建通过，UI JS 463.77kB、CSS 83.28kB。新增真实 FFmpeg、301 秒分段、缓存/授权撤销/断连取消、时间映射/去重/锁定、样式/路径注入、预览像素/烧录像素、导出解码 PCM 两倍 RMS 回归。
- EDL 新增可选 render.subtitleMode；共享正反例和三种语言类型已生成，旧文档默认 sidecar。
- 最终 Python worker 重新构建后重新打包 release/captions-verified/mac-arm64/AI Auto Studio.app；包内 Go/Python 可执行文件 SHA-256 与最终构建一致。使用独立 userData 实际启动，本轮进程 92659，页面端口 51156。
- 包内页面服务浏览器：从真实 4 秒合成媒体请求 ASR，明确标注的本机模拟供应商收到真实 WAV；取消不保存，重试复用缓存，再确认后保存两条字幕，供应商回执 requests=1。人工校对与统一 64px/顶部样式直接保存，无逐次浮层。
- 最终包再次验证片段 200% 音量后播放；无浏览器 error/warn。独立 OfflineAudioContext 实测增益 [0,0.5,1,2] 对应样本 [0,0.0625,0.125,0.25]；Go 实际成片解码的两倍 RMS 回归通过。未据此声称人耳试听验收。
- 导出对话框生成真实烧录预览，预览高度增加后底部“继续编辑/开始导出”仍可见；实际完成新 MP4 + SRT，FFprobe：1920×1080、H.264/AAC、48kHz、4.034 秒，无 .render-native-* 或 .preview-native-* 遗留。截图 caption-burn-preview.jpg、caption-export-complete.jpg。
- 仅使用明确标识的合成音频/视频与模拟供应商；没有真实在线账号识别质量、三类 10～30 分钟视频、原生窗口点击、Windows、签名公证验收。场景/精彩片段与统一持久任务仍未完成，不计作完整 AI MVP。

## 2026-11-17：App 的 Go 成片渲染接管

- 基线 `8f5ed8c`，工作区干净。复用现有 Go `projectFromEDL` / `renderDocument`，App 将不可变 EDL 2.0 与本地登记提交给独立任务执行器；不打开第二个工程 Store。旧 Node 成片渲染实现已移除。
- `npm run test`：7 文件 / 77 项通过。实际 HTTP/FFmpeg 工作流验证相对工作区、MP4/SRT、1920×1080/音频/2 秒输出；App 取消实际 Go 渲染后清理临时目录和半成品，缺失素材不发布交付记录。传输测试覆盖响应丢失不重发、取消/完成竞争、无法核实状态明确失败。
- `npm run test:go`：4 个测试包通过；`go test -race ./internal/editor ./internal/httpapi` 通过。新增真实媒体用例覆盖分数帧率输入、间隙、画面淡入/裁切、替换音频/背景混音、Unicode SRT、快照独立、工程文件不读写、ID 幂等/冲突、先取消后提交、取消/关闭等待、损坏媒体清理、外部素材/输出符号链接拒绝及终态回执上限。
- `npm run test:python`：43 项通过，保留原有 Go 独立编辑与 Python Gateway 进程工作流。首次沙箱内运行不能监听本机端口；按本机服务所需权限重跑后通过，不将环境限制当作业务测试通过。
- `npm run build` 通过：共享协议、TypeScript strict、Vite、服务端和 Go；UI JS 452.82kB、CSS 79.20kB。Schema 未变更，`git diff --check` 通过。
- `npx electron-builder --dir --mac --config.mac.identity=null --config.directories.output=release/go-render-verified`：macOS arm64 未签名目录包成功。使用独立 userData 启动新包，不影响原有实例；包内 Go 可执行文件与最终构建 SHA256 相同，FFmpeg 使用包内 unpacked 资源路径。最后补齐终态回执上限后重新打包，再次实际启动并通过同一本机 API 完成无 Token 导出，随后只关闭本轮独立实例。
- 浏览器连接新包实际内置页面服务：创建工程，导入明确标注的 4 秒彩条/正弦音测试视频及 SRT，手动导入直接保存；未配置任何 AI Token，从导出对话框启动任务，页面显示“导出完成/已导出成片”及 MP4/SRT 链接。截图 `screenshots/go-render-export.jpg`。
- FFprobe 实际成片：1080×1920、H.264、30 fps、AAC、4.022 秒；实际 SRT 时间 00:00:00,500～00:00:03,500、文本“Go 导出实测字幕”；源媒体与工程副本 SHA256 一致，无 `.render-native-*` 残留。截图和短夹具不代表 AI 内容理解或长视频质量验收。
- 本轮完成 Go 导出执行子项；工程/上传/原子编辑/预览/方案与统一任务协调仍待迁移，ASR/场景分析仍未实现。当前任务回执仅内存保留最近 128 个终态及所有活跃任务，工程历史仍由原 Store 保存；崩溃恢复/持久队列未交付。
- 未完成：原生窗口内点击验收、Windows/Intel Mac 实机、签名公证、真实供应商和长素材性能。本轮不把浏览器验收记作原生交互通过。

## 2026-11-17：Electron 与 Go / Python 服务集成

- 基线 e10d828，最终桌面使用 Electron / React；临时 Qt 源码未纳入交付。Go 已接管设置/授权，Python 已接管供应商协议；桌面编辑协调仍有存量 TypeScript，完整差距见 REQUIREMENTS_MATRIX.md。
- `npm run test`：6 文件 / 73 项通过。包含权限隔离、旧配置兼容/旧客户端不扩权、HTTP 保存、磁盘重开、撤销及唯一 Gateway；既有真实 FFmpeg 编辑/导出回归通过。
- `npm run test:go`：editor、edl、httpapi、settings 四个测试包通过。设置先写盘再生效、失败不发布，空授权映射重开后不退回旧全局授权；迁移编辑器覆盖原子预览/确认/取消、保存失败、幂等、冲突、未知工程元信息和旧快照恢复。
- `npm run test:python`：43 项通过，含协议 23、Gateway 18、Go/Python 真实进程 2。Gateway 覆盖三种文字协议、真实模型列表解析、视频幂等提交、权限拒绝、错误脱敏、不自动重试以及内部会话/本机 Host/浏览器来源隔离。会话检查先于敏感请求体验证，拒绝响应不回显输入密钥。
- 进程测试使用明确标识的三秒彩条/正弦音夹具，实际导入副本、添加字幕、分割、取消、撤销重做、生成 EDL 和 FFmpeg 导出。FFprobe：1920×1080、H.264、约 3 秒，独立 SRT 存在，源文件 SHA256 不变且不配置 AI Key。此项验证独立 Go 迁移执行器，不代表桌面编辑已切换。
- 供应商测试均为明确标识的本机模拟 HTTP 服务，没有真实账号、在线计费或语义质量验收。服务细分授权由 Go 检查，Python 复核；浏览器验证不同服务不继承授权、真实列表下拉选择、保存/刷新及撤销，截图 provider-permissions.jpg。测试配置已清理。
- `npm run build` 通过：Go 编译、共享协议、TypeScript strict、Vite、服务端编译；UI JS 452.82kB、CSS 79.22kB（未压缩）。`git diff --check` 通过，EDL Schema 未变更。
- `npm run ai:bundle` 和 `npx electron-builder --dir --mac --config.mac.identity=null --config.directories.output=release/electron-verified` 成功。当前产物为 release/electron-verified/mac-arm64/AI Auto Studio.app；旧 release/mac-arm64 仍属于此前版本，不用作本轮证据。
- 包内 Electron 壳、当前 UI、共享 EDL、Go/Python 可执行文件和唯一 Schema 均与构建输入比对一致，不包含 PySide6。直接以包内 Python 可执行文件运行进程测试：2 项通过，实际请求本机模拟供应商并验证撤销授权阻止发送。
- 设置 AUTO_STUDIO_USER_DATA_DIR 为独立测试目录实际启动新包；加载新 app.asar，Go 子进程来自新包 Resources/backend。内置页面与当前 JS 返回 200，Go health 为 ok。浏览器连接此包的内置页面服务，创建 Electron 包验证工程、保存默认未授权设置，工程与 settings.json 实际落盘，截图 electron-package-settings.jpg。验证后关闭本次独立测试进程，旧实例保持运行。
- 原生窗口检查持续超时；上述截图是包内页面服务的浏览器视图，不能当作原生窗口点击通过。Windows/Intel Mac、签名公证、Docker/数据库、长视频性能和真实供应商仍未验收。safeStorage 同步可用性检测在 Electron 45 有弃用提示，当前加密路径可用，后续需迁到异步安全存储接口。

## 2026-11-17：手动编辑与模型配置修复

- 干净基线 e31eca3；手动操作自动提交原暂存 ID，保留原子保存、EDL、操作历史与撤销。AI 结果/方案和 EDL 恢复仍整体审阅。
- TypeScript：5 文件 / 67 项通过。新增自动保存与撤销重做、失败不发布草稿/不重放命令、审阅取消、非编辑响应不重复确认；Gateway 按实际任务分配检查空白模型/禁用服务/地址/凭据/授权，失败不请求供应商、不把旧方案冒充新结果。
- Go：2 个测试包通过；Python：23 项通过。生产构建通过，UI JS 451.34kB、CSS 79.03kB（未压缩）。EDL Schema 未变更。
- 127.0.0.1:3795 独立测试工作区浏览器：水平焦点 50%→51% 直接落盘、音量 100%→95%、1.5 秒处分割后 2→3 段、撤销回到 2 段、重做回到 3 段，均无确认浮层或逐次成功通知。导入真实验证样片后自动入轨，revision 与操作历史实际保存。
- EDL 恢复仍显示 FFmpeg 原始/预计画面和确认操作；取消后工程与片段数不变。
- 默认缺少模型时在线规划按钮禁用，显示当前服务和缺失项；配置入口直达该任务服务。本机明确标注的协议测试服务 3796 返回模型列表，实际下拉选择、授权、保存并分配兼容服务后，通过 Gateway 获得可审阅方案；恢复默认测试设置后，本地规则仍能生成方案。未调用真实在线账号，不作为语义质量或计费验收。
- 新截图 direct-edit-workspace.jpg、ai-model-guidance.jpg 来自本轮真实运行页面，彩条仅为明确的验证夹具。
- macOS arm64 未签名目录重新打包成功；当前运行的旧实例需要重启。未复验本轮原生窗口点击、Windows、签名公证和真实模型账号。

## 2026-11-17：共享协议基础轮

- 起点 3ca9f3e，工作区干净，基线 TypeScript 34 项通过。本轮保留现有实现，增加协议包和 Go/FastAPI 边界。
- 最终 `npm run test`：5 文件 / 61 项通过，包含同一组 22 个跨语言 EDL 正反例、NTSC 时间映射、@1 迁移、恢复确认与撤销、真实 HTTP/FFmpeg、原子记录一致性、画面失败等待写入结束再清理、相对工作目录渲染。
- `npm run test:go`：edl/httpapi 2 包通过；含共同夹具、编解码、非法序列化、尾随 JSON、Schema 漂移、health 与 200/422/413 路由。
- `npm run test:python`：23 项通过；使用 Python 3.9.6 的隔离环境。Go 使用本地官方工具链 1.27.4 darwin/arm64（go.mod 最低 1.23）。工具链/缓存未提交。
- `npm run build` 通过：独立协议编译、TypeScript strict、Vite、服务端编译。最终 UI JS 448.50kB，CSS 78.85kB（未压缩）；生成脚本前后 SHA256 相同。
- Go 3792、FastAPI 3793 均实际启动；health 200、有效共享 EDL 200/valid:true，无效版本 422。不代表业务数据库、队列或真实模型工作流已接入。
- 独立测试工作区 + 127.0.0.1:3794：创建工程，真实 6 秒验证样片导入预览/确认；3 秒处分割展示 1→2、FFmpeg 原始/预计画面和虚线框，确认保存；撤销预览/确认后回到 1 段。
- 从页面实际下载 2.0 EDL，检查 ticksPerSecond=35280000、2 个片段、没有本机路径。读取文件恢复：取消保持 1 段，确认恢复 2 段。工程 revision=4、4 条确认历史及对应原子记录均实际落盘。
- 无任何 AI Token，从页面启动 EDL 驱动导出。发现相对目录 concat 清单重复拼接问题后修复并加入回归；重新导出成功。FFprobe 实际文件为 H.264、1080×1920、30 fps、AAC 48kHz、6.022 秒。原失败任务保留，不伪装成成功。
- 浏览器计算样式检查：修复剩余 7/8px 标签后，650px 与实际 1000px 布局中可见叶子文字无小于 12px，页面 scrollWidth 等于 clientWidth。弹窗前后画面真实加载，固定确认区可见。
- 当前截图：protocol-preview.jpg（分割与真实画面）、protocol-workspace.jpg（本轮工作区）、protocol-export.jpg（成功导出与保留的前次失败记录）。彩条/正弦音仅为明确标注的测试夹具。
- `npx electron-builder --dir --mac --config.mac.identity=null` 成功，产物为 release/mac-arm64/AI Auto Studio.app。asar 检查包含 @auto-studio/edl/dist 与 Schema；实际启动的进程路径指向本轮产物，加载 app.asar，内置 HTTP 页面和当前构建资源返回 200。
- 原生窗口自动检查持续超时，未能复验原生点击/撤销；不将上述浏览器业务验证记为原生 UI 通过。Windows、Intel Mac、签名公证、真实在线账号均未验收。
- [GitHub Actions 44058498183](https://github.com/kyle061/ai-drama-editor/actions/runs/44058498183)：代码提交 38eb3d7 在 Ubuntu / Node 22 / Go 1.23 / Python 3.12 下，生成漂移检查、三语言测试和生产构建步骤全部成功。Docker 不可用，Compose/容器镜像和数据库/Redis 运行未验收。

## 2026-11-17：确认编辑闭环

- 基线工作区干净（ad9a6c3），既有测试 3 文件 / 21 项通过；未找到旧 AGENTS.md 或 DEVELOPMENT_PLAN.md，本轮依据实际代码补齐。
- 本轮 `npm run test`：4 文件 / 34 项通过。覆盖真实 FFmpeg / HTTP、EDL 前后差异、取消不写盘、错误批次、跨工程 / 过期 / 工程冲突、重复确认（含重开）、磁盘保存失败回滚及重试、保存中到期文件保护、工程设置撤销、字幕时间联动、无 Token 拒绝在线翻译。
- 本地模拟供应商验证翻译经 Gateway 获取协议响应，取消不保存，确认不重复发送请求；这不代表真实账号验收。
- `npm run build`：类型检查、Vite 生产构建与服务端编译通过。
- 独立测试目录 + 127.0.0.1:3791 浏览器实际验证：真实 6 秒样片导入显示预览，确认才入轨；分割取消仍为 1 段、确认后为 2 段；新增字幕经确认保存，修改原文后取消恢复原值。
- EDL 实际下载，解析 schema 为 ai-auto-studio/edl@1，2 个片段 / 1 条字幕；素材摘要不包含本机路径。
- 未配置任何 AI Token，从页面启动 FFmpeg 导出并看到完成。FFprobe 检查实际文件为 H.264、1080×1920、30 fps、AAC，时长 6.022 秒。
- 当前截图：screenshots/workspace.jpg（空工程浏览器窗口）、operation-preview.jpg（分割确认）、export-complete.jpg（实际导出完成）。样片是明确用于验证的彩条和正弦音，不作为产品素材。
- 本轮未重新验收 Electron 原生壳、Windows 或真实在线账号；以下原生测试属于前一基线，不可当成本轮安装包验收。未重新打包的旧 release 目录不能代表当前源码。

## 上一基线：0.3 原生开发预览

验证日期：2026-11-17。环境：macOS、Apple Silicon、Electron 45.3.3。

## 编译与自动化

- `npm run build` 通过：TypeScript、Vite 生产构建、服务端编译。
- `npm run test`：3 个测试文件、21 项通过。覆盖剪辑命令、字幕联动、工程恢复、导入、波形、真实 FFmpeg 导出和本地模拟供应商协议。
- `npx electron-builder --dir --mac --config.mac.identity=null` 通过，生成 arm64 未签名应用目录。

## 界面与实机

- 浏览器实际验证播放、逐帧、1.5 倍速、复制片段、片段属性和导出确认。
- 窄窗口检查：900×700 与 375×812；页面宽度分别为 885 与 360px，未发生横向溢出，窄窗口按区块纵向排列。测试后已清除尺寸覆盖。
- 原生应用打开已保存工程，真实导入 6 秒验证视频，产生缩略图与音频波形。
- 原生全屏进入／退出通过，包含播放器控制条与预览区域。
- 原生应用导出任务完成。ffprobe 检查实际文件为 H.264、1080×1920、AAC 48kHz，时长 6.022 秒。
- 原生应用当时的截图已由本轮浏览器截图替换。

## 尚未验收

- Windows 构建、安装与实机运行。
- 真实在线模型／视频供应商账号、计费和生成质量；自动化中采用本地模拟服务。
- 大型长视频、多种专业编码、长时间压力测试。
- 安装包签名、公证及正式分发。

自动语音转写、剧情理解、实时热点采集、配音与复杂转场尚未接入；具体功能边界以 README 为准。
## 2026-11-18：双平台 Release 分发

- 本机 TypeScript 106 项、Python 99 项、Go 7 个测试包、生产构建通过；新增发布完整性 3 项测试通过，覆盖草稿分页发现/读失败保留、混合 SHA / 错架构 / 失败回执、名单排除、安装格式、资产数量 / 大小 / GitHub 摘要校验。`git diff --check` 通过。
- 原 Windows NSIS 构建/安装验收复用，新增 macOS 15 ARM 原生 DMG 构建、hdiutil 校验/挂载及同一包内 API / 真实媒体验收；发布前等待同 SHA 完整测试、六个显式文件先草稿上传校验再发布。
- 首轮 fa8b432 的完整验证/服务器部署 44292611111 成功；桌面 44292599858 的 Windows 安装与 macOS DMG/包内验证均通过，6 文件成功上传草稿。发布前按标签读取无 Git tag 的草稿返回 404，流程安全停止，没有发布不完整资产。已改为认证 Release 列表分页查找，并加入回归，后续同 SHA 重建发布另记。
- 最终代码 70ab552d42b1eefca01f2111bf1e96def45bf1cf 的完整测试/部署 [44294238318](https://github.com/kyle061/ai-drama-editor/actions/runs/44294238318) 成功；桌面 [44294238418](https://github.com/kyle061/ai-drama-editor/actions/runs/44294238418) 的 Windows 安装、macOS DMG 只读挂载/包内真实 MP4、3 项发布检查及发布 job 全部成功。[desktop-v0.3.0-70ab552d42b1](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-70ab552d42b1) 为常规 Release，标题/正文明确标记未签名开发预览，以支持 GitHub latest/download；源码精确 SHA、两个报告、摘要和安装包均保留。
- 六个 Release 资产已通过认证 GitHub 下载完整取得，大小 / SHA-256 与 GitHub 一致：DMG 252146845 字节，`55d5d2c01c8495f4e118a8757c900b8239a35312f2a442fcf02d92c6825da33c`；Windows EXE 258370687 字节，`4491acc21e9c56fa322880fcd05b753629b64a6dc639a893e247a4e066411532`。本机证据在 outputs/ai-auto-studio-release-2026-11-18/desktop-v0.3.0-70ab552d42b1/download-verification.json，不将安装包提交源码。默认分支仅 README 更新 a37e268，让仓库首页展示同一双平台下载入口，未合并旧主分支业务代码。
- 两平台均无 Key 通过 2 片段 / 2 字幕 / 声音渐变 / 1920×1080 H.264/AAC、3.022 秒真实导出，以及明确 PNG/策划/提示音夹具的 5 秒 MP4、资料包/人工记录。macOS 为 ARM，Windows 为 x64；不代表 Intel Mac、原生窗口/物理设备、签名公证或真实模型内容质量验收，完整文章自动成片清单仍待完成。


## 2026-11-19：配音到持久字幕

- `npm test`：11文件/106项；`npm run test:go`：7包；`npm run test:python`：109项；`npm run build`；Go workflow/httpapi/editor race均通过。
- Python新增10项：真实WAV/FFmpeg准备、明确模拟ASR返回的125～875ms字幕、源摘要/路径/注入拒绝、独立音频授权/预算拦截、缓存复用、无时间戳/越界/空/超长结果不编造不重试。Go新增来源/当前基线/直接审核/幂等/参数冲突/裁切分割映射/跨工程/损坏和符号链接拒绝/重启无重发回归。
- App HTTP：完整配音→预览导入→ASR待开始→有限预算零发送→明确重试→审批→字幕预览取消/确认→原撤销/重做→重启保留→烧录H.264 MP4和真实音频测量。客户端不能传字幕正文/路径，确认不调用模型。
- macOS arm64实际Electron目录包：原无Key编辑、SRT、声音渐变、PNG→MP4/ZIP保持；脚本→配音→ASR→审核→预览取消/确认→5.034秒H.264字幕烧录通过。两次策划、一次TTS、一次ASR请求，报告保存在.tools/desktop-verification.json。模型均为明确夹具，不代表真实供应商质量。
- 浏览器真实点击新字幕设置/创建/start/审核/预览取消与确认/人工校对。1280/700px无横向溢出，字号12/13px，console warn/error为0；一次ASR请求，重载及人工校对不重发。截图在outputs/ai-auto-studio-transcription-2026-11-19，夹具明确标注；测试后复位窗口覆盖。
- 新工具遵循先兼容识别再启用默认模板发布，部署与Windows新版包另记。真实ASR/TTS/GPT图像内容质量、全文章画面编排/自动渲染质检、物理设备/签名仍未验收。

- 分阶段发布：9bbc94a兼容代码的Actions44447341840完整验证/部署成功，44447341755双平台安装及发布成功。8888cc6启用默认模板的Actions44447978911全测试/部署成功，HTTPS已确认精确SHA/新工具/默认模板；8个原Project字节SHA与绑定状态/预算均保持。读取当前Key模型列表仍只有11个文字模型，没有发送不支持的TTS/ASR/图像请求。

- 最终双平台Actions44447978948所有job成功，Release desktop-v0.3.0-8888cc6626fa已发布6文件。Windows NSIS实际安装、macOS ARM DMG只读挂载后均通过无Key/真实编辑/配音→一次ASR→审核→字幕预览→烧录MP4；两份报告的revision精确等于8888cc6626fa30a7eea0d12be363355181a4ce5a，transcriptionRequests均为1。两份报告、manifest、SHA256SUMS已下载并核对GitHub大小/SHA，证据在outputs/ai-auto-studio-transcription-2026-11-19/desktop-v0.3.0-8888cc6626fa；本机未重复下载两个完整安装包。


## 2026-11-19：编辑器统一 AI 剪辑/字幕及 macOS 资源签名

- 复现旧应用 `codesign --verify --deep --strict` 失败：资源缺失但签名声明应存在。移除CI跳过签名配置，新包完整ad-hoc重签，DMG校验、只读挂载和严格资源seal检查通过。当前无Developer ID身份，ad-hoc的Gatekeeper评估仍拒绝；不计作正式签名/公证/Chrome免拦截验收。
- 应用12文件/107项、Python110项、Go全量7个受测包及editor/httpapi race、生产构建、发布守卫3项通过。Go覆盖重复/越界/句中裁切/锁定必留/时长/音轨同步冲突、来源映射及入参不变；Python验证当前预算拦截为零请求。
- HTTP真实3秒样片分割→ASR两句→裁切重排为2.6秒→一次统一预览取消/确认/幂等/撤销/重做→真实烧录MP4与受保护下载。预算上限未知价格时文字/ASR均零发送；再次明确生成复用一次ASR、两次规划。模型为明确本地夹具，不代表真实供应商质量。
- 浏览器1280×720与700px真实操作，统一入口/两功能勾选/前后预览/取消/确认/撤销/重做已验证。700px scrollWidth685、可见文字至少12px，控制台warn/error为0。截图位于 `outputs/ai-auto-studio-integrated-2026-11-19`：integrated-editor.jpg、integrated-preview.jpg、integrated-narrow-full.jpg与integrated-narrow.jpg，彩条为明确测试素材。修正功能说明文字色以满足小字号对比度。
- 本机ad-hoc变化会触发系统钥匙串检查；移除打开无Key编辑器时的无条件钥匙串探测，实际保存/读取Key仍严格使用系统加密，无明文降级。
- Impeccable复核唯一文字对比度问题已修复，最终评分为resolved/ship（6.02:1），保留既有DESIGN.md体系。
- 最终 `release/integrated-ai-final/AI Auto Studio-0.3.0-arm64.dmg` 校验和有效、只读挂载后严格seal通过，真实Electron进程/API全套验收通过：原无Key2片段/2字幕/3.022秒1080p H.264/AAC、声音渐变、PNG/策划/配音/ASR/分镜组合/资料包保持；新增统一剪辑字幕预算零发送、取消/确认/撤销/重做与烧录导出通过（ASR1次、文字2次）。报告 `outputs/ai-auto-studio-integrated-2026-11-19/local-macos-verification.json`。GitHub/线上发布结果完成后补记，不把本机包或网页验收当作Windows、真实模型质量或物理设备验收。

- 最终功能SHA `311d30457ec8e6ed2b32608c4e164c5b9245098a`：完整验证/自动部署 [44457889377](https://github.com/kyle061/ai-drama-editor/actions/runs/44457889377)、双平台/发布 [44457889375](https://github.com/kyle061/ai-drama-editor/actions/runs/44457889375) 全部成功。Windows job135337275205实际NSIS安装，macOS job135337275606只读挂载DMG；两份包内报告均PASS，统一AI取消/确认/撤销重做及真实导出通过，一次ASR、两次文字规划；macOS资源签名PASS/ad-hoc/notarized=false。Release `desktop-v0.3.0-311d30457ec8` 已发布6文件，报告/manifest/SHA256SUMS实际下载并核对GitHub大小及摘要；本机未重下两个完整CI安装包，不当作物理设备或真实模型质量验收。
- 线上HTTPS精确同SHA，原8个工程字节摘要、加密Key绑定标记和预算保持；未选功能的ai-edit返回400且原工程不变。当前ASR任务配置为OpenAI/gpt-6.1-sol，ready只代表配置齐全，其真实语音能力尚未验收，需要实际ASR服务/模型。默认分支README `f2d530d` 已推送集成操作说明、开发包信任边界与真实截图。


## 2026-11-19：集成工作台与完整 AI 方案

- 服务器真实已绑定文字服务＋独立3秒彩条验收工程复现：要求完整保留片段，旧版返回400“没有需要应用的编辑变化”，原工程不变。真实供应商修复复验及发布结果完成后补记，不能用本地夹具冒充。
- Go完整方案汇总、全部源范围/排序/原因、完整JSON围栏和无变化回执通过；未知/混杂/截断/越界/锁定必留/句段边界保护保持。无改动回执只读，确认明确拒绝、不伪造原子修改；实际有改动仍一批确认/撤销重做，历史保留报告。
- 应用13文件/110项、Python114项、Go7受测包及editor/httpapi race、生产构建、发布守卫3项通过。新增真实HTTP阶段流、预算零发送、完整无变化/确认拒绝、截断错误无result、取消释放工程；浏览器传输验证中文跨包、不完整终止和HTML登录过期不重发。ASR/文字均为明确本地夹具，FFmpeg真实执行。
- 包内脚本已覆盖fullPlanReport与truncatedResponseRejected门禁；本地macOS应用完整资源seal、无Key编辑/字幕/声音渐变/PNG/配音/ASR/分镜组合/ZIP保持，统一流程一ASR/四文字请求（两次明确剪辑、一次无改动、一次截断），真实H.264导出通过。最终UI的DMG、双平台发布结果完成后补记。
- 浏览器1280×720与700px验证统一剪辑+字幕的完整预览/取消/确认、只读方案关闭、截断失败、停止、表单选择重载保留、字幕人工校对直接保存和定位画面；全部工具在同一工程打开，播放器/时间线各保持一个。受控懒加载404时局部错误区保留工程，恢复资源/手动重载后创作工具正常；日志含构建旧hash失效和故意404的预期错误，正常恢复后无新增错误。
- 修复700px内层裁切：素材横向列表、单栏完整播放器、按stage容纳目标aspect、控制组换行。最终播放器x68～685/617px；16:9画框481.77×270.99，控制组最右≤673。9:16/1:1/16:9实际切换，比例与可用空间一致。700px页面scrollWidth685、可见字体≥12px；只读窗口显式operation-dialog保持完成按钮可见。截图在outputs/ai-auto-studio-workbench-2026-11-19，均为明确验收素材。Impeccable复核该项resolved/ship，既有DESIGN.md保留。
- 最终UI构建的`release/workbench-final/AI Auto Studio-0.3.0-arm64.dmg`通过hdiutil校验和与只读挂载；挂载内真实Electron进程/API全套验收PASS，macSignature.integrity=PASS/identity=ad-hoc/notarized=false。统一AI流程fullPlanReport=true/truncatedResponseRejected=true，一次ASR、四次文字规划；原无Key编辑、声音渐变、PNG/配音/ASR/分镜组合/ZIP与真实MP4保持。报告保存于同证据目录local-macos-verification.json；revision=null为提交前工作树构建，不冒充CI版本、Apple公证、原生窗口或真实供应商质量。
- 功能SHA`838b0df7db3037811d90468b23d9f8f419e4c7f1`：完整验证/部署[44476747964](https://github.com/kyle061/ai-drama-editor/actions/runs/44476747964)、双平台安装/发布[44476747936](https://github.com/kyle061/ai-drama-editor/actions/runs/44476747936)最终全部成功。macOS job135399031792真实DMG只读挂载、Windows job135399032133实际NSIS安装后均通过；两报告fullPlanReport/truncatedResponseRejected/cancelConfirmUndoRedo/exported=true，一次ASR、四次文字规划，明确本地协议夹具。macOS资源seal PASS/ad-hoc/notarized=false；不冒充Apple公证、物理设备/原生窗口或真实ASR质量。
- 首次部署job135400179812在依赖准备阶段npm ci因ENOSPC失败，20GB磁盘99%仅剩314MB；线上仍为311d304、两服务active，原8工程/加密绑定/预算保持。取得部署锁后仅清理18个历史成功版本的.npm-cache，保留当前311d304和上一d68e598目录全部内容，其余版本代码、工程/凭据也未删除；空闲恢复2675568640字节。核实未切换后仅重跑失败部署job135401799647成功，未重发模型或修改发布策略；后续版本保留/容量预警仍待办。证据deployment-recovery.json。
- 线上HTTPS复核精确SHA838b0df，server-enabled.json与baseline的原8个工程下载字节SHA、Key绑定标记和预算相同，encryptedStorage=true；另有本次明确命名的第9个验收工程。已绑定真实文字模型仅一次请求，经实际HTTPS NDJSON返回checking/planning/validating/ready及最终result；HTTP200/readOnly=true/summarySource=model，原文完整说明保留0～3000ms唯一片段并给出原因。工程SHA保持，预览已关闭；旧版同类请求HTTP400/no_changes，故该真实缺陷修复已验证。real-model-baseline.json/real-model-after.json包含证据；无ASR请求、无画面理解声明，不据此关闭真实内容质量/完整文章成片需求。
- [Release desktop-v0.3.0-838b0df7db30](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-838b0df7db30)已发布6资产。两报告/manifest/SHA256SUMS已真实下载、大小/SHA与GitHub一致，安装包清单也与GitHub元数据一致：DMG254001992字节/SHA256 b867945697b1761432b92d7bbb8f5f4a4e14ab386debb8671f4acdb63bec6656，EXE258434718字节/SHA256 df2a818b0e92706e4829e9db660649eaab4639f462d30615475cc4438b734d45。本机未重下这两个完整CI安装包，不把清单核对写成整包本机校验。默认main的下载页4ee285b已同步集成说明和真实截图；代码与详细验收仍在codex/protocol-foundation分支。

## 2026-11-19：工具侧栏与字幕播放联动

- 原工具区最多占46vh、会把时间线推下屏；改为复用素材栏的独立滚动工具面板，保留播放器与原时间线各一个。1280×720实测侧栏x68/456px、播放器x524/480px、时间线y438～697；1024×768播放器340px、时间线底745；所有工具无横向内容溢出。700px采用上下排列，scrollWidth685、617px播放器内完整16:9画框481.77×270.99，字体最小12px；不声称小窗口全部区域同屏。
- 浏览器使用明确本地ASR/文字夹具完成整体方案→确认→字幕侧栏，源句按裁切重排后的成片时间排序；原文校对后字幕/时间线更新，重开保持。另12秒真实FFmpeg样片和明确SRT，在正常播放4172.532ms时已进入第二句并自动滚动（scrollTop271.5）；播放中输入第一句，跨第二句后焦点仍为字幕原文、草稿保持、scrollTop前后均121。短2.6秒样片的等待检查未捕获短暂状态，未记为通过；改用长样片真实验证，不修改产品时间戳或伪造回执。
- 任务/参考/创作与配音/设置各工具打开时播放器与时间线各一、scrollY=0、桌面时间线保持可见；截图docked-editor.jpg/docked-captions.jpg/docked-production.jpg/docked-settings.jpg/docked-narrow.jpg与browser-acceptance.json、playback-edit-acceptance.json在outputs/ai-auto-studio-docked-2026-11-19。最终正常控制台warn/error为0；浏览器验收脚本的parseFloat沙箱和等待选择器错误已修正，未计作产品异常。
- 最终应用14文件111项、Python114项、Go7包、生产构建通过。重跑曾在既有agent集成中109/110通过，导出状态先显示完成而最终保存尚在途，紧接的Go成片检查读取旧摘要后误报workflow_stale。工程GET现在只等待原Store排队保存；新增阻塞真实rename的确定性测试，验证旧磁盘仍running时屏障未返回，放行后completed和最后排队快照均已落盘；既有导出→质检完整链路重新通过。无新增模型调用、工程Store、写路由或任务重试。
- 最终`release/docked-complete/AI Auto Studio-0.3.0-arm64.dmg`通过hdiutil校验和/只读挂载，介质内真实Electron进程/API全套验收PASS、macSignature.integrity=PASS/identity=ad-hoc/notarized=false；原无Key编辑、声音渐变、图像/配音/字幕/分镜组合/资料包保持，统一AI完整报告/无改动/截断拒绝/预算/取消确认/撤销重做及真实3.022秒H.264导出通过。报告local-macos-verification.json的revision=null为工作树构建；不代替原生窗口、Apple公证或真实供应商质量。
- 同步屏障后补齐等待期间原子提交替换对象的边界：GET响应重新从唯一Store读取当前工程，应用111项/构建再次通过。上述本机包为d017f4d之前工作树；这项一行读取修复的最终0aabad454ac7d33c0d7e9ecccc467aaf5b6a18bd由同SHA双平台CI另验，不将旧本机包冒充最终CI产物。前一d017f4d的服务器44499262860成功，尚在构建的安装包44499262647被最终提交替代后主动取消；未取消在途服务器部署，也未发布该中间安装包。
- 最终完整验证/部署[44499560789](https://github.com/kyle061/ai-drama-editor/actions/runs/44499560789)、两平台/发布[44499560829](https://github.com/kyle061/ai-drama-editor/actions/runs/44499560829)全部成功。macOS job135476614024只读挂载真实DMG、Windows job135476614649实际NSIS安装后进程/API验收PASS；两报告精确同SHA、noKey=true，统一AI完整/只读/截断拒绝、取消确认/撤销重做与实际MP4保持（一ASR/四文字请求，明确夹具）。macOS seal PASS/ad-hoc/notarized=false；不代表物理设备/原生窗口或真人ASR质量。
- [Release desktop-v0.3.0-0aabad454ac7](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-0aabad454ac7)发布6资产，两报告/manifest/SHA256SUMS已真实下载、大小和SHA与GitHub一致；安装包元数据也与清单相同：DMG254012321字节/SHA256 595f10c46d83191e4f1ad9e25c762c719b39919fbdf3de96fe804ef929d61bba，EXE258436250字节/SHA256 3b97b2bbf1e983adc7ee2fb34d39426c2dc2fa678d8ac6fabf21b85bf75c9007。本机未重下两个完整CI安装包，不将元数据比较记作本机整包下载校验。默认main下载页c779743已同步侧栏与跟随播放说明/实拍。
- 线上HTTPS实际核对精确0aabad4、9个既有工程下载字节摘要、Key绑定和预算与发布前相同，encryptedStorage=true；只读验收未调用模型。证据server-baseline.json/server-enabled.json/github-runs.json及Release标签子目录；本轮不新声明真实ASR、完整文章自动成片或持久AI编辑队列完成。

## 2026-11-19：后台来源与多入口可操作性

- 本次基于77f7800；Go settings保存来源，Go trends接管既有trends.json，Node仅保留工程引用镜像。真实HTTP集成验证配置/Key隔离、引用预览取消/确认/撤销/重做、归档后引用保持及重启持久；并发和磁盘失败测试覆盖不发布半成品。未知热度null，不声明平台实时排行。
- 最终应用16文件116项、Python114项、Go8测试包、settings/trends/httpapi race和生产构建、发布守卫3项通过。默认沙箱禁止httptest和Go服务监听，初次产生端口错误；获运行环境放行后全量通过，没有跳过或放宽断言。
- 真实浏览器独立工作区（无Key/初始无工程）：文章草稿→App AI设置→返回保留；创建工程后原工具自动展开且草稿迁入。发现并修复project-id effect覆盖显式工具选择；复测通过。当前草稿仅会话内存，不承诺刷新/重启恢复。引用可先选工程接原原子操作，手动保存不增加重复确认框。
- 浏览器从后台配置https://sspai.com/feed并显式采集，Go真实HTTP得到10条；发布时间/采集时间和链接来自订阅，未使用夹具冒充。人工校对、归档/恢复和App读取/引用通过，未调用模型。后台1280px与700px宽度/排版通过，无横向溢出、可见字≥12px；App本轮1280px，控制台warn/error为0。证据与实际截图在outputs/ai-auto-studio-admin-2026-11-19。
- 最终本机macOS ARM DMG经hdiutil校验、只读挂载及包内真实进程/API验收PASS；新增adminFixture全部true，拒绝Key字段，来源/资料保存、原子引用确认、归档后快照保持，原模型/预算/授权一致。原无Key编辑/导出、统一AI完整/只读方案/截断拒绝及取消/确认/撤销/重做保持，实际3.022秒H.264成片。完整ad-hoc seal PASS、未公证、revision=null为工作树构建；本地供应商夹具不能代替真实AI质量。镜像已卸载，报告local-macos-verification.json。
- 线上发布前HTTPS基线9工程、已有绑定及预算保持。20GB磁盘仅余782979072字节；部署锁内只删除3个历史成功构建的.npm-cache，当前/上一程序全部保护，所有版本代码、工程、凭据不动；可用空间恢复1174179840字节。此处为容量维护，不扩大为磁盘预警/自动清理功能。
- 首次CI 44511196306在应用115/116处失败，新增HTTP测试的/admin静态路由依赖本机旧dist，而干净CI按约定在Vite构建前测试；部署未运行，线上仍旧版。测试改用显式临时index.html路由夹具，继续断言200和完整正文；不跳过检查或改变产品路由。随后临时移走本机dist/ui重跑全部116项，确认无隐式构建依赖，原构建产物恢复。真实UI/安装包验收另行保留，不能用路由夹具代替界面。
- 最终f8f331313b2909e6b07a7921bfb331745b697598由完整验证/部署Actions44511927640全部成功，HTTPS release.json精确同SHA；原9工程下载字节摘要、Key绑定和预算与baseline相同，encryptedStorage=true，后台/API/配置真实可读。线上来源和资料仍为空，不把本地公开RSS验收自动写入用户服务器。只读验证没有发送模型。证据server-baseline.json/server-enabled.json。
- 发布后仅再移除2个历史成功版本的再生npm缓存，所有程序代码、工程、凭据保持，磁盘可用804114432字节；原辅助脚本用目录mtime判断上一版会受缓存清理影响，已改按不可变成功回执mtime排序。没有删除历史程序；容量预警/版本保留仍待落实。

- 最终同SHA双平台[44511984701](https://github.com/kyle061/ai-drama-editor/actions/runs/44511984701)与完整验证/部署[44511927640](https://github.com/kyle061/ai-drama-editor/actions/runs/44511927640)全部成功。macOS job135518305810 DMG挂载后、Windows job135518306788 NSIS安装后进程/API验收PASS；两报告精确f8f331313b2909e6b07a7921bfb331745b697598、adminFixture全部true、noKey=true、3.022秒H.264导出。原ASR1次/文字4次完整/只读/截断拒绝及取消确认撤销重做保持，明确本地夹具，不代表真实供应商或物理设备验收。macOS完整ad-hoc seal PASS/未公证。
- [Release desktop-v0.3.0-f8f331313b29](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-f8f331313b29)已发布6资产。两报告、manifest和SHA256SUMS已实际下载，字节数/摘要与GitHub一致；清单中两安装包元数据与GitHub一致：Windows EXE258570173字节/SHA256 13952bb9e3ee8c3eef5884a624ddfb3cdba13a2c251b0a9b8dfb03f3df35e070；macOS DMG254179613字节/SHA256 ef770fe590800a00b3ba5e1f28e6bb6bf260ae70fea1a2c78e1f28707243d129。未本机重复下载两个完整CI安装包，不将元数据核对当作本机整包校验。证据github-runs.json及Release标签目录/download-verification.json/github-asset-metadata.json。
- 默认main软件下载页7496a08已推送，增加后台入口/App配置边界/剪辑前流程和实际截图；latest/download两平台链接保持，默认分支早期代码与实际源码分支/SHA区别仍明确。本轮隔离浏览器服务已停止，DMG已卸载。

## 2026-11-19：参考效果产品基准 R00

- 本次用户先要产品文档，再按文档出清单并顺序实施。检查基线768da43，当前实际业务/安装包仍f8f3313；本轮仅更新产品/任务/验收文档，不把目标当作新功能交付。
- 通过浏览器打开用户短链并跳转到douyin.com/video/7709319202280181007，查看实际可访问画面和播放器时长；登录提示后未登录/绕过。补充查看作者README直接链接的57秒官方介绍，模板/镜头编排/代码场景/修改撤回分别记录为另一来源。作者公开仓库固定2923e4680530f5e0d271e2bdef618172d279a7e3，明确结构示例没有完整运行代码、品牌与素材许可独立；未执行外部代码或复制其品牌/运行资源。
- PRD V1.1定义FR-01～FR-20；既有DEVELOPMENT_PLAN顶部为唯一R00～R15顺序，AC-01～AC-21为业务用例。R00文档交付完成，R01～R15均待开发/验收；保留此前计划全文和原矩阵缺口，增量规则未改变现有架构，因此AGENTS/EDL技术协议不改。
- 文档一致性检查PASS：20项需求全部映射开发任务/用例，16任务依赖只指向前置任务、无环，21用例编号完整，62个本地链接存在，旧计划历史完整保留，git diff --check通过。研究截图与product-baseline-validation.json保存在outputs/ai-auto-studio-reference-2026-11-19。
- 本轮未变更业务代码，未把上一轮116应用/114Python/Go/安装包通过记录当作参考效果验收；新业务用例尚未执行。纯文档提交不触发服务器或新安装包，下一项按R01实施。


## 2026-11-20：R01持久剪辑文字方案子闭环

- Go `workflow/editor_planning.go`复用原队列、工具注册与原子落盘；新`input.editor`记录目标/功能、服务模型、工程及源文件SHA-256。Python `editor_planning.py`仅经唯一Gateway，Go校验完整回执；App `EditorPlanningTasks.tsx`在原工作台直接显示任务/恢复/完整方案。`saved-ai-edit`复用原OperationPreview/Store，确认前再验源文件，历史保留taskId；不另建时间线或扩EDL。
- 本地App17文件/117项、Python117项、Go8包、workflow/httpapi race、发布门禁3项、运维15项和构建全部通过。真实HTTP/FFmpeg覆盖预算0发送、明确失败/换服务重试、重启零重发、源文件在预览后变化拒绝、取消/确认/重复确认、撤销重做、只读/截断/在途暂停及真实MP4。浏览器创建/取消/重新预览/确认、重开、手动无AI锁定解锁通过；12～17px、无横向溢出/控制台错误，截图docs/screenshots/editor-task.jpg为明确夹具。
- 先兼容e277de2、后启用8b9202719068a89a1ec4857aca7009435fb727e1。兼容及启用的服务器/双平台安装包都按精确SHA全部通过；最终完整验证/部署44562818838、桌面安装/发布44562818887成功，Release desktop-v0.3.0-8b9202719068六资产已发布。报告/manifest/摘要已实际下载核对，安装包只做GitHub清单元数据比较，不冒充本机完整CI包下载。两平台持久剪辑夹具各5请求，macOS deep/strict ad-hoc seal通过/未公证，Windows未签名。
- 线上原9工程全文件摘要、Key绑定/加密和预算未变；新增1个明确验收工程。两次真实gpt-6.1-sol场景各1次尝试：裁切完整性不确定→暂停保留回执（467/360Token，未应用）；独立完整片段倒序→取消/重览/确认→真实3.022秒1080p H.264 MP4（507/230Token），完整解码通过，未知费用均null。无ASR/图像/视觉质量宣称。完整记录/任务ID/摘要/下载见[验收说明](EDITOR_PLANNING_ACCEPTANCE.md)。
- 只清理6个较旧成功发布中的可重建node_modules，保护当前/上一版及所有源码/工程/素材/任务/凭据；最终剩余约2.08GB、两个服务active。隔离浏览器服务停止，DMG卸载。
- R01整体仍进行中：自动字幕/剪辑+字幕组合接持久任务、真实长素材/供应商和物理设备验收待完成，不以本轮子闭环关闭清单。


## 2026-11-20：纠偏——单源多段自动执行

- 用户指出参考视频自动化未交付，优先修复Go助手“每个时间线片段只能保留一段”的实际限制。现在允许同一原片多次引用互不重叠源范围，真实split/trim/delete/move；先在未分割字幕上校验完整句，再生成稳定片段ID。仍整体预览确认、取消不改工程、整批撤销重做；EDL/HTTP形状不变，没有第二Store。
- 117 App、117 Python、Go8包和editor/workflow/httpapi race、构建、3项发布门禁均通过。新增三段/非零源入点/人工校对保留、保护内容负例；App与包内覆盖1片段→2片段/2字幕、真实烧录MP4和已有SRT持久方案重启零重发。浏览器实际操作/导出及本机DMG/资源seal通过，明确本地ASR/文字夹具不代表语义或识别质量。
- d5f032d已部署；原10工程与Key/预算保持。真实gpt-6.1-sol一次请求输出同一clipId两个范围，确认后split/trim/move、2个片段及字幕、2.022秒1080p H.264完整解码通过，611/275Token、费用未知。详见[AUTOMATIC_CUT_EXECUTION.md](AUTOMATIC_CUT_EXECUTION.md)。
- 视频里的自动视觉理解、B-roll/素材匹配、动态图文与视觉模板、多图层和逐处逻辑撤回继续未完成；不将本次执行修复写成参考效果全交付。R01组合持久化、R02/R03语义能力仍待补齐。

- 最终同SHA完整验证/部署44569855246、原生安装验收/发布44569855083全部成功，Release desktop-v0.3.0-d5f032ddacc7六资产已发布；两报告multiRangeAssistantFixture PASS、各3文字/1ASR夹具请求，报告/manifest/摘要实际下载核对，安装包只做元数据校验。macOS完整ad-hoc seal通过/未公证，Windows未签名。服务active、剩余约1.45GB，测试服务关闭、DMG卸载。
- 新AI入口整体预览/批次应用已接实际分割，不把它写成逐步动画执行已完成；真实逐步高亮/滚动三步反馈也继续待补。


## 2026-11-20：参考效果产品基准V1.2（仅文档）

- 用户再次要求指定原作品的效果，并先产品文档、后清单、再依次实施。再次正常访问原分享/作品7709319202280181007，抽样核对播放器00:10/17/21/35/45/55、01:16；记录可见编辑器/代码/时间线/图文画面和无法核实的范围，不把S2介绍/章节摘要冒充S1证据。
- 修订原PRD、DEVELOPMENT_PLAN、ACCEPTANCE_CASES、REFERENCE_VIDEO_REVIEW和README；定义同一编辑器9步操作合同，执行按M0～M6业务闭环，保留FR-01～20/R00～15/原矩阵/历史，新增AC-22～25。当前d5f032d仍无主编辑器连续对话、画面分析和视觉模板成片，未扩大已实现声明。
- 自有未完成/未测试Go对话草稿保存到忽略目录.tools/editor-conversation-wip，发布代码恢复HEAD；本轮不含业务代码、API、协议或架构变更，因此不改AGENTS/技术协议，不重发安装包/部署。
- 本轮实际执行：文档相对链接、20FR/16R/7M/25AC唯一编号、git diff --check及只修改文档检查全部通过。证据为outputs/ai-auto-studio-product-baseline-2026-11-20/documentation-check.json。未重跑应用/Go/Python/构建/供应商测试；既有d5测试/发布证据保留为历史，不算本轮功能验收。
- M0文档基准完成。M1～M6均未整体完成；下一开发子闭环M1.1为集成对话+真实抽样画面分析+原子剪辑/预览/MP4，之后组合ASR和三步真实执行；不以文档本身关闭参考效果。
