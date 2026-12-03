# 参考视频核对与产品差距

初次核对2026-11-19；2026-11-20再次核对用户指定的原作品。产品修订起始为18823a0/d5f032d；已发布基线现为29850a1，M1.3新执行闭环及发布状态另见[执行验收](OPERATION_EXECUTION_ACCEPTANCE.md)，对话/抽样画面/剪辑的实际证据见[EDITOR_CONVERSATION_ACCEPTANCE.md](EDITOR_CONVERSATION_ACCEPTANCE.md)。不把最初未测试草稿计作交付。

## 1. 来源及证据层级

| 编号 | 来源 | 本次取得的证据 |
| --- | --- | --- |
| S1 | [用户提供的抖音分享](https://v.douyin.com/32wVmbP3rw0/) → [作品7709319202280181007](https://www.douyin.com/video/7709319202280181007) | 页面作者阿杜Next；标题为AI代码式可视化自动剪辑的内测更新；播放器总长约1:33。实际查看多个可访问时间点的画面，后续出现登录提示，未进行登录或绕过访问限制 |
| S2 | [作者仓库README](https://github.com/adunext/adudir-open/blob/2923e4680530f5e0d271e2bdef618172d279a7e3/README.md) 中链接的 [57秒官方介绍](https://media.openaicut.com/adudir/site/adudir-intro-720p-525a4411cc21.mp4) | 单独补充来源；查看模板、素材编排、代码场景、逐项修改与撤回画面，不冒充S1本身的内容 |
| S3 | 作者公开 [.motion格式](https://github.com/adunext/adudir-open/blob/2923e4680530f5e0d271e2bdef618172d279a7e3/docs/motion-format.md)、[模板使用流程](https://github.com/adunext/adudir-open/blob/2923e4680530f5e0d271e2bdef618172d279a7e3/docs/using-templates.md)、[编辑器说明](https://github.com/adunext/adudir-open/blob/2923e4680530f5e0d271e2bdef618172d279a7e3/docs/editor-architecture.md) | 文档合同及产品描述；仓库main核对到commit 2923e4680530f5e0d271e2bdef618172d279a7e3，提交时间2026-11-16 |
| S4 | 本项目代码、开发清单和既有验收 | 判断本产品已有/部分/未实现的依据；参考宣传不能替代本项目测试 |

页面自动生成的章节摘要、评论区说法及搜索摘要不作为功能或实现证明。公开视频属于演示材料，不证明其每个能力在任意素材、模型和机器上都已验证。

## 2. 实际画面观察

| 来源/时间 | 实际看到 | 可以据此提出的产品要求 | 无法仅凭画面确认 |
| --- | --- | --- | --- |
| S1约00:10、00:17 | 拍摄显示器上的编辑器、预览、代码内容和多层时间线 | 剪辑结果可在专业工作台继续查看/调整 | AI每个动作的执行协议、识别准确率和调用成本 |
| S1约00:24、00:41 | 多轨/多层工程和具有空间/透视表现的画面 | 素材、图文和动效组成成片；需要多图层编辑与一致渲染 | 该效果的具体算法、技术栈、是否通用支持 |
| S1约00:55 | 模型/开发说明画面 | 保留模型配置与能力检查 | 宣称的性能或费用改善是否适用于本项目 |
| S2约00:10 | 模板库、类型和使用模板入口 | 真实模板预览、素材插槽、可改参数、从模板开始 | 本项目已有同等数量或可直接使用全部模板 |
| S2约00:20 | 选素材/镜头和执行阶段展示 | 内容分析、素材选择、真实阶段进度与结果 | 实际对任意素材的语义理解质量 |
| S2约00:30 | 时间驱动页面场景、参数/代码和时间线 | 可重现的程序化场景，可视化和结构化视图对应 | 开源示例包含这些全部运行实现 |
| S2约00:45 | 逻辑修改的原因、前后值、撤回入口和结果 | 每处修改可解释/定位；安全逻辑撤回与继续对话 | 对后续依赖冲突的具体处理方法 |

本地研究截图在`outputs/ai-auto-studio-reference-2026-11-19`，是参考产品画面，不是AI Auto Studio的交付截图。播放器当前时间与悬停缩略图时间不同，归档以播放器当前时间为准。

### 2.1 2026-11-20原作品复核

从原分享再次进入同一作品，标题/作者一致、播放器总长01:33。出现“登录后免费畅享高清视频”弹层后，通过正常关闭按钮返回可播放画面；没有登录、处理验证码、抓取受限视频或绕过访问限制。正常播放/进度条抽样观察如下：

| 播放器当前时间 | 本次实际看到 | 证据边界 |
| --- | --- | --- |
| 00:10 | 拍摄显示器上的编辑器，图表/图文叠加、代码内容、底部时间线 | 可提出图文合成/代码场景要求；不能核实内部技术与模型执行 |
| 00:17 | 竖屏人物画面、右侧代码/信息、多个时间线片段与曲线/连线 | 可提出可视化编辑、时间线和画面参数对应要求；细字未完整辨读 |
| 00:21 | 人物画面上有图文元素，底部多个素材片段/图层 | 可提出叠加与多图层要求；不能单凭截图确认所有对象都可编辑 |
| 00:35 | 信息卡/叠画面、编辑器及时间线 | 可提出信息组织和动态图文成片目标；不推断具体算法 |
| 00:45 | 人物图标/沙漏等图文叠加，拍摄中的工作台 | 可提出自有信息图动画目标；不复制图标/品牌素材 |
| 00:55 | 代码/模型开发说明画面及图文叠加 | 不把讲述中的性能、费用或开发细节当作本项目承诺 |
| 01:16 | 系统配置说明画面、图文叠加 | 不能从该画面推导本项目硬件/体积指标 |

这是可访问画面的抽样复核，不是完整逐帧观看或参考软件实机试用。本次截图仅用于当前会话观察；既有本地归档仍为2026-11-19，不把新观察伪装成已有截图文件。连续对话、真实分析和自动操作是用户明确要求，结合S2公开介绍定义为本项目验收合同，不冒充已在S1读清每次对话或执行日志。

## 3. 作者公开协议可借鉴的部分

### 新增两条参考：透明操作与集成流程

用户新增[拿铁同学分享](https://v.douyin.com/mY9_gqpJ4V0/)正常定位到[作品7700592340889238193](https://www.douyin.com/video/7700592340889238193)，播放器01:30；新增[徐老师AI分享](https://v.douyin.com/45eHG3oHtPU/)定位到[作品7690934047735844130](https://www.douyin.com/video/7690934047735844130)，播放器05:28。使用正常播放器、关闭可选登录提示，没有登录或抓取受限媒体。

- 第一条约00:28、01:03、01:18可见教程图文、脚本连接配置说明和素材文件夹说明；本次抽样不足以核实其内部自动化协议。借鉴透明流程和本地素材入口，不把讲述当实际执行测试。
- 第二条约01:57可见对话、处理状态和橙色高亮的时间线片段；约03:36可见生成素材提示输入，约03:58可见素材库、监看和多轨时间线中的补充画面；约04:57为手动调整与成片说明。章节标签只作导航，不当作完整字幕、模型质量或每次操作的执行证据。
- 采用的产品合同：素材/分析/对话/时间线留在同一工作区；处理位置和结果可见；粗剪、字幕包装、补充素材、局部修改分阶段推进。用户另行明确的画布审批、默认5秒可调倒计时、否决暂停修订属于本项目要求，不声称参考视频展示了完全相同的审批机制。
- 当前实际交付范围与验证见[画布审批](CANVAS_APPROVAL.md)。动态字幕、自动补素材、完整包装与长素材质量仍按M2/M3/M6清单开发，不因新增参考而标为已完成。研究截图位于本机`outputs/ai-auto-studio-canvas-2026-11-20/reference-*.jpg`；截图保存时播放器可能已继续播放，时间取实际观察而非悬停缩略图。

- 模板包含身份/版本、运行入口、参数合同、使用说明、素材与许可、预览和完整性信息。
- 页面场景由给定时间出帧；模板内容替换和工程编辑分开，素材按源范围引用。
- 操作者和AI修改同一工程，支持时间线、参数和画面入口。
- 输出将动态画面与真实素材合成，音频单独处理。

这些是公开合同与目标描述，不能直接当作本项目的可运行引擎。公开README明确区分当前开放的文档/结构示例与后续计划；示例模板不含完整运行代码，不能通过下载说明文件就声称集成完成。

公开代码/文档标注MIT，模板字体和其他素材另有许可；品牌图标/形象不在该MIT范围。本轮仅分析其产品与协议，没有复制品牌、模板运行代码、人物、音频或字体。

## 4. 对照本项目

| 参考目标 | 本项目真实现状 | 对应需求/任务 |
| --- | --- | --- |
| 同一工作台AI制作和手动调整 | 连续持久对话、抽样分析、字幕组合、方案确认/真实逐项暂存及暂停接管已接；完整供应商质量仍待验收 | FR-02/11，M1，R01/R03 |
| 内容分析后自动选段 | ASR/字幕多段裁切、切镜基础和实际抽样视觉；完整语义/自动高光与长素材质量仍缺 | FR-03/04/05，M1，R02/R03 |
| 多图层包装和素材叠加 | 已支持四层图片/视频合成、独立音轨及字幕，可在工作台调整和导出 | FR-09，R04，[多画面合成](VIDEO_LAYERS.md) |
| 动态字幕和重点词 | 静态统一字幕/翻译/烧录已有，动态强调待补 | FR-08，R05 |
| 代码式动态图文 | 尚无受限场景运行时或真实模板引擎 | FR-07，R06 |
| 选模板/替素材/存模板 | 工作流模板已有，但不等于视频视觉模板 | FR-06，R07 |
| AI完整编排模板成片 | 脚本/配音/字幕/手选图基础，缺自动画面与完整编排 | FR-06/07/20，R08/R12 |
| 每处变更可见/可撤回 | 整体预览/原子记录/整批撤销已有，逻辑依赖撤回待补 | FR-12/13，R09 |
| 任务连续执行和失败恢复 | 对话+字幕组合已有持久任务；执行预览为Go有界临时快照、整体一次保存；完整成片编排待补 | FR-14，R01 |
| 模板/来源后台维护 | RSS和人工参考已有，模板目录及同步尚缺 | FR-17，R11 |

## 5. 本轮产品决策

1. 把“成片效果”和“可视化协作编辑”一起纳入PRD，不以多个孤立生成页面代替。
2. 保留既有Electron、Go/Python、唯一Gateway、EDL和原子操作；参考格式不替代工程权威。
3. 正常使用不要求操作者写代码；高级结构视图和导入内容仍经过Schema、能力校验及原预览确认。
4. 分别交付自有模板、实际运行能力和外部格式兼容；不依赖尚未公开的参考实现。
5. 以真实可编辑工程、实际MP4、变更/恢复记录及人工质量评审验收；演示画面、静态模板图和模拟供应商不能关闭效果任务。
6. 完整范围见[PRD.md](PRD.md)，实施顺序见[DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)，用例见[ACCEPTANCE_CASES.md](ACCEPTANCE_CASES.md)。
7. 最新纠偏以可见业务闭环推进：M1先把对话/真实分析/实际剪辑连起来，M2做首条有图文模板/字幕/补画面的真实成片，M3扩齐参考体验；R任务继续追溯，不以基础模块数量衡量“达到效果”。

## 6. 新作品与 MotionGit 开源资料（2026-11-20）

用户新分享 [Bk7UPJv7odA](https://v.douyin.com/Bk7UPJv7odA/) 正常解析为[作品7709892553767750955](https://www.douyin.com/video/7709892553767750955)，作者阿杜Next，播放器03:54。通过正常关闭可选登录弹层后抽样查看00:17、00:41/51、01:15/53、03:15/22/32；没有声称完整听写。01:53可见mep.json/project.json/captions.json/requests文件协作，03:22可见作者三个GitHub地址；时间线示意图和性能宣传不是本项目执行/性能证据。截图记录于本机outputs/ai-auto-studio-motiongit-2026-11-20/reference-open-repositories.jpg。

| 公开资料 | 固定版本与判断 | 本项目采用边界 |
| --- | --- | --- |
| [adunext/mep](https://github.com/adunext/mep/tree/c033116effa79cdaa7057d6fd64a93f0d6c4e33c) | Apache-2.0；有SPEC、JSON Schema、示例及Node提交参考；不是编辑器 | 借鉴带版本基线的整批校验/执行/一步撤销，Go独立实现受限ops转换；不移植Node业务。未实现文件单/密钥/心跳/look/整单撤回，不能标为MEP 1宿主 |
| [adunext/adudir-open](https://github.com/adunext/adudir-open/tree/2923e4680530f5e0d271e2bdef618172d279a7e3) | MIT；Motion格式/编辑器说明，示例模板缺实际入口运行代码 | .motion ZIP/确定性frame(t)/保留参数与资源为后续场景验收合同；不替换本项目Project/EDL |
| [adunext/adu-motion-video](https://github.com/adunext/adu-motion-video/tree/4ae737a04107083288c02eab5c0861834fcc0364) | 有真实旧版DOM/CSS/JS模板与渲染工具；已读LICENSE、THIRD_PARTY及template/main.js | 工具自身MIT；字体/媒体/品牌另有条款。未复制模板、人物、音乐或品牌；未安装其依赖，不称已集成完整运行时 |
| [adunext/human-video-knowledge](https://github.com/adunext/human-video-knowledge/tree/332748002ec055dc2e6274835e3dd7d0ed1f3752) | 带来源清单的资料收集，需逐来源检查许可 | 不整体导入、不视为统一授权知识库或训练授权 |

该轮优先补充工作台对话中的 ASR、字幕和可审阅操作记录，并以基础 MEP ops 提供高级输入。首个多画面合成闭环已交付，关键帧、旋转、模板运行、代码场景和完整文件协作仍在开发清单。作者公开仓库中的 SKILL 内容仅供研究。

## 7. MotionGit 公开模板与剪辑工具（2026-11-23）

阿杜Next的最新短链定位到作品 `7698057713070148883`。公开页面未取得可播放画面，移动分享页返回加载错误。分享文案提到的模板数量和代码行数尚未通过公开源码核验。以下结论来自可以独立核对的模板和工具资料。[抖音分享](https://v.douyin.com/qRJP3fg9akw/) · [作品页](https://www.douyin.com/video/7698057713070148883)

### MotionGit 模板

- **Kinetic Tech** 公开仓库的固定提交包含 `0.2.7-open-beta` 中文包清单及 `.motion` 合同。默认横屏 1920×1080、60fps，仓库记录了 macOS 横屏测试。`motion.json` 声明格式 `0.1.0-draft.1`、运行 profile `kinetic-user-core/1`、入口 `adapter.py`，并关联 `motion.lock.json`、`params.schema.json` 和 `asset-manifest.json`。中文包清单列出的 SHA-256 为 `472a95af35f8e0c09c0f7dc2ca0992b7c9a3405c5aa8063730c347fc4e015c21`，本次核对了清单，仍待验证包摘要和运行结果。代码及纹理按 MIT，随包字体按 OFL，品牌另有条款，演示人物和原声未随包发布。[README](https://github.com/motiontemplates/385712/blob/9dfbe7d7c6a6d4aa03f6f8e2f2285e631099faae/README.md) · [包清单](https://github.com/motiontemplates/385712/blob/9dfbe7d7c6a6d4aa03f6f8e2f2285e631099faae/PUBLIC-EXPORT.json) · [运行声明](https://github.com/motiontemplates/385712/blob/9dfbe7d7c6a6d4aa03f6f8e2f2285e631099faae/template/motion.json) · [第三方许可](https://github.com/motiontemplates/385712/blob/9dfbe7d7c6a6d4aa03f6f8e2f2285e631099faae/template/licenses/THIRD-PARTY-NOTICES.md)
- **现代图文·口播讲解** 的目录条目列出 `2.7.18-alpha.23`、26 MB、1920×1080、60fps，运行 profile `adu-authored-unit/1`、入口 `adapter/locale_package.py`。目录标注运行状态 `Not verified`。素材插槽需要用户提供口播、原声或匹配字幕及图文。代码按 MIT，个人包与公开模板各有来源和许可，素材与品牌需以各包条款核对。[MotionGit 模板目录](https://motiongit.com/adunext/template-01-integrated)
- 模板版本、参数 Schema、素材清单和按时间确定性出帧可纳入 M2.2。当前先通过已有 EDL 与 FFmpeg 交付自有片头标题，用户填写文字和时长，在原时间线上确认后添加顶部标题。动态场景运行及 `.motion` 导入仍待实现。

### 自动粗剪与程序化画面

- Auto-Editor 的音量阈值、停顿两端留白及最短保留/移除长度可用于剪辑设置。LosslessCut 的检测区间列表和 Kdenlive 的时间码审核可用于工作台定位。本轮以 FFmpeg `silencedetect` 获得真实停顿区间并生成 EDL 原子操作，候选与结果沿用已有画布审批。参考项目分别采用 The Unlicense、GPL-2.0 及 KDE 仓库所列许可。[Auto-Editor 参数](https://auto-editor.com/ref/options) · [Auto-Editor 许可](https://github.com/WyattBlue/auto-editor/blob/master/LICENSE) · [LosslessCut 区间功能](https://losslesscut.app/docs/features) · [LosslessCut 许可](https://github.com/mifi/lossless-cut/blob/master/LICENSE) · [Kdenlive 停顿检测](https://docs.kdenlive.org/en/effects_and_filters/speech_to_text.html#silence-detection) · [FFmpeg silencedetect](https://ffmpeg.org/ffmpeg-filters.html#silencedetect)
- HyperFrames（Apache-2.0）的 HTML/CSS 时间驱动场景可参考动态字幕和信息图。Remotion 的参数化合成仍需按商用场景核对许可。OpenCut 的公开编辑器可作为工作台参考，其 headless automation 当前列在路线图。[HyperFrames](https://github.com/heygen-com/hyperframes) · [Remotion 许可](https://www.remotion.dev/docs/license/pricing) · [OpenCut](https://github.com/OpenCut-app/OpenCut)

## 8. 自动剪辑插件与动态图文设计

最新抖音分享仍缺可播放画面。作者独立发布的 57 秒产品介绍可见模板选择（约 00:10）、时间驱动画面与时间线（约 00:30）、逐处修改和撤回（约 00:45）。本轮从现有片头标题扩展「静态 / 300 毫秒淡入」，文字和时长仍可编辑，选择效果后在原画布按播放头预览，确认后写入字幕轨。素材插槽和逐词高亮随后续模板与词级时间戳任务推进。[抖音作品](https://www.douyin.com/video/7698057713070148883) · [作者官方介绍](https://media.openaicut.com/adudir/site/adudir-intro-720p-525a4411cc21.mp4)

| 工具或能力 | 已核对的能力 | 对本项目的用途 |
| --- | --- | --- |
| FireCut、AutoPod | FireCut 在波形标出停顿，可从候选清单逐段定位、排除。AutoPod 在 Premiere 按多路相机及麦克风自动切换机位，另有跳剪和社交比例剪辑。两者依赖各自支持的剪辑器宿主。 | 去停顿画布已支持逐段定位、保留并重新预览，确认后的选择留在操作历史。多机位切换可参考独立声道和最短镜头时长的设计。[FireCut 停顿审阅](https://learn.firecut.ai/features/remove-silences) · [AutoPod](https://www.autopod.fm/) |
| Premiere、Resolve Studio | Premiere 可在转录稿中单次或批量删除口头禅与停顿。MOGRT 可替换指定媒体槽并沿用动效。Resolve Studio 可用脚本匹配原片，动态字幕预设可跟随词级时间高亮。 | 参考转录稿定位、可替换素材和可编辑动效参数。[Premiere 转录剪辑](https://helpx.adobe.com/premiere/desktop/edit-projects/edit-video-using-text-based-editing/detect-and-delete-pauses-in-transcripts.html) · [MOGRT 素材替换](https://helpx.adobe.com/uk/premiere/desktop/add-text-images/use-motion-graphics-templates/media-replacement-in-motion-graphics-templates.html) · [Resolve 20 官方手册](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_20_New_Features_Guide.pdf) |
| Speaches、Silero VAD | Speaches（MIT）提供 OpenAI 兼容转写服务，`verbose_json` 包含句段和可选词级时间戳。Silero VAD（MIT）可本地检测语音出现的区间。 | 分别作为现有 Model Gateway 的可选本地转写服务和背景噪声场景下的语音检测候选。接入前需用中文素材核对时间精度、模型授权和跨平台运行。[Speaches 文档](https://speaches.ai/usage/speech-to-text/) · [响应源码](https://github.com/speaches-ai/speaches/blob/master/src/speaches/executors/whisper.py) · [Silero VAD](https://github.com/snakers4/silero-vad) |
| Recut、Gling、OpenTimelineIO | Recut 和 Gling 提供可编辑剪辑交换格式。Gling 的专业编辑器时间线导出要求桌面版及支持该功能的计划。OTIO（Apache-2.0）的 FCP7 XML 适配器支持轨道和剪辑，但其兼容表将转场、特效和变速列为不支持。 | 评估将现有 EDL 剪辑转换为交换格式，逐项验证目标编辑器的往返结果。[Recut 导出](https://getrecut.com/remove-silence-from-video-automatically/) · [Gling 导出](https://www.gling.ai/help/first-video) · [OTIO FCP7 XML](https://github.com/OpenTimelineIO/otio-fcp-adapter) |

Lottie-web（MIT）提供按帧定位的 SVG 或 Canvas 动画预览，可作为后续图文场景的可选渲染组件。采用前需一起验证资源、字体、时间轴定位和导出成片一致性。[Lottie-web 用法](https://github.com/airbnb/lottie-web/wiki/Usage) · [许可](https://github.com/airbnb/lottie-web/blob/master/LICENSE.md)

## 9. 胖胖（ai自动剪辑）工作台演示

正常播放约 10 秒的作品，在约 00:02、00:05、00:08、00:09 查看画面。可见大幅视频预览、旁边的执行记录、底部多色轨道，以及轨道中的缩略图、波形和时间范围附近的彩色标记或连线。细小的文字、声音、连线生成条件和自动化操作语义未核实。项目首页、模型设置和管理后台未在抽样画面中出现。[抖音原作品](https://www.douyin.com/video/7711185414136808114)

12 月 1 日复看约 00:03–00:04，镜头从预览和多轨时间线移向预览左侧的操作列表，能看到多条彩色连接线从左侧列表延伸至时间线附近。操作的具体文字和产品内部执行方式仍无法从画面核实。

工作台采用同屏预览、全宽多轨时间线和侧边记录。桌面执行期间把动作列表放在预览左侧，连线按动作的真实时间和轨道定位。收到引擎回执后展示分割、裁切、移位、删除和字幕的实际轨道变化。已保存的操作可从记录定位。具体审批流程见[画布审批](CANVAS_APPROVAL.md)。

## 10. 公开实现与主时间线接入

| 能力 | 公开做法 | 项目落点 |
| --- | --- | --- |
| 画面切点 | PySceneDetect 根据相邻帧变化检测硬切，自适应算法再比较附近帧的变化。Premiere 把切点用于标记或分割。 | 复用 Go 已有 FFmpeg 帧差检测。在主时间线选择一个视频片段后，生成可定位、可审阅的分割批次。[PySceneDetect 算法](https://www.scenedetect.com/api/) · [Premiere 场景剪辑检测](https://helpx.adobe.com/uk/premiere/desktop/edit-projects/change-clip-sequence/detect-edit-points-using-scene-edit-detection.html) |
| 口播粗剪 | Auto-Editor 以音量和运动规则产生可交换的时间线。Premiere 从转录稿定位停顿、填充词或说话人后删除相关片段。 | 保留已有音量去停顿闭环。词级删减需有可核对的词时间戳，并复用现有转写、字幕校对和编辑预览。[Auto-Editor 实现](https://github.com/WyattBlue/auto-editor) · [Premiere 转录剪辑](https://helpx.adobe.com/premiere/desktop/edit-projects/edit-video-using-text-based-editing/detect-and-delete-pauses-in-transcripts.html) |
| 长视频选段 | CapCut 公开描述高光、字幕与多语言的产品流程。 | 后续语义选段可把已转写句段及镜头边界交给现有 Model Gateway，输出带源时间的候选，继续走 EDL 与画布确认。供应商算法细节未由该资料公开。[CapCut 长视频选段](https://www.capcut.com/tools/ai-long-video-to-short-video) |

本地镜头分割仅使用画面变化为切点依据，按所选片段的源入点和时间线位置换算。结果经原子分割生成 EDL 预览，与原画布共用整体批准、逐步执行和整批撤销。导入源文件和总时长保留。声音或画面内容的语义评分后续独立验收。
