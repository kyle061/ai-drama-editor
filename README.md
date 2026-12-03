# AI Auto Studio · 视频剪辑工作台

## 下载安装

| 系统 | 安装包 |
| --- | --- |
| macOS · Apple Silicon（M 系列芯片） | [下载 DMG](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-macOS-Apple-Silicon.dmg) |
| Windows · x64 | [下载安装程序 EXE](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-Windows-x64.exe) |

[全部版本与验收报告](https://github.com/kyle061/ai-drama-editor/releases) · [SHA-256 校验清单](https://github.com/kyle061/ai-drama-editor/releases/latest/download/SHA256SUMS.txt) · [安装与分发说明](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/DESKTOP_DISTRIBUTION.md)

当前为开发预览版：macOS已校验完整ad-hoc资源签名，但尚无Apple Developer ID和公证，Gatekeeper仍可能阻止启动；Windows尚未签名。旧macOS包的无效资源签名已修复，正式免拦截安装仍待完成，处理方式见安装说明。仓库为私有，需登录有仓库权限的 GitHub 账号下载。安装后无需自行安装 Node.js、Go 或 Python；macOS 当前仅提供 Apple Silicon 包，Intel Mac 尚未提供。

## 在剪辑中使用 AI

导入视频后，在右侧勾选“启用AI”，直接发送分析或剪辑要求。可选择“分析实际画面”，模型接收本工程实际抽帧，返回内容说明和可选剪辑方案；先整体预览，确认后才实际分割、删减或重排，继续使用同一播放器/时间线修改、撤销和导出。主编辑器连续对话和任务结果可重开，设置往返保留未发送草稿。

桌面对话面板贯穿右侧工作区，原播放器、素材工具与时间线保持。勾选“自动字幕”后，在同一持久任务识别原声、保存真实时间戳、生成剪辑建议，字幕与裁切整体预览确认，再直接校对、撤销重做和导出。ASR需服务及模型支持转写接口，可以共用App已绑定的统一Key；规划失败和重启不重发已完成识别，失败节点人工选择重试/换服务。画面仅最多8张抽样，不代表完整视频/语义高光识别；只有选择原声识别并授权ASR服务才发送必要音频。

当前统一Key的真实转写请求返回`404 page not found`，任务已暂停，没有自动重试或换模型；不要求重复绑定Key，现有设置/授权/预算保持。该结果不等于Key无效，也不算真实字幕识别通过。[实测及接口诊断说明](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/MOTIONGIT_INTEGRATION.md#统一key的实际转写验证)。

对话与高级剪辑方案都保存为原工作流任务，可查看模型、实际Token、抽样源时间和步骤，暂停/取消或人工换服务重试；查看、重开和确认不重发模型。原剪辑+字幕表单保留在高级工具。[本轮真实模型与双平台验收](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/EDITOR_CONVERSATION_ACCEPTANCE.md)。

![集成对话确认后实际保留两段，彩条与回复为明确界面验收夹具](docs/screenshots/conversation-workbench.jpg)

同一面板的“外部AI批量指令”支持复制去路径/凭据的工程上下文，导入基础MEP cut/move/remove/set.at/time/volume/add，Go整批校验后统一预览确认，一步撤销。未知字段、旧版本、任意路径/代码页和未支持的轨道操作整批拒绝。这不是完整MEP文件宿主或MotionGit模板运行时。[本轮范围和验收](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/MOTIONGIT_INTEGRATION.md)。

![基础MEP音量批次的实际预览；彩条/字幕为明确验收夹具](docs/screenshots/mep-batch-preview.jpg)

整体批准后，右侧显示真实执行进度和未来三步，原播放器/时间线同步显示Go实际暂存的结果；可暂停、继续、取消或接管。全部完成后一次保存/撤销，接管会放弃未提交步骤并回原工程手动操作。执行时对话选项保留；重启需重开原方案预览，不会自动重放。[实际执行验收与边界](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/OPERATION_EXECUTION_ACCEPTANCE.md)。

![真实暂存执行中的工作台；媒体和模型回复为明确验收夹具](docs/screenshots/execution-live.jpg)

当前还支持同一未分割原视频的多范围选取：AI可选多个不重叠源片段，整体确认后真实分割、删除中间范围、重排并映射字幕，不要求先手动预切片。参考视频中的自动B-roll、动态图文与视觉模板成片、逐处逻辑撤回仍未交付。[实际执行与剩余范围](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/AUTOMATIC_CUT_EXECUTION.md)。

## 多画面剪辑

当前[25e7587开发版](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-25e7587d0a43)已通过服务器及macOS/Windows安装后验收；布局逐项执行、暂停/继续、原子保存和真实MP4已实测，Release清单和安装包摘要已核对。

素材卡片直接点击「画中画」，图片或B-roll会在当前播放位置叠加并自动打开属性。支持最多四层画面、铺满/左右分屏、精确位置尺寸、开始时间与层级；日常操作直接保存，可整批撤销重做。原播放器与Go导出使用相同布局，支持原声、替换音频和独立声音混合，无AI Key也能工作。

MEP桥接已支持set.box/null以及add/move的当前画面轨编号（0最上层）或top；仍整批预览确认，版本冲突和不支持的代码/旋转/轨道操作整批拒绝。[实际范围与验收](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/VIDEO_LAYERS.md)。

![原编辑器中的实际画中画与分层时间线，公开CC0样片](docs/screenshots/layers-workbench.jpg)

## 剪辑前与后台管理

未导入视频也可以先做策划、配音或整理参考资料。App 会提供选择/新建工程入口，之后在原工作台继续；缺少素材或模型配置会说明原因并提供对应入口。文章等生产输入在当前会话按工程保留，返回 AI 设置不会丢失；刷新或重启尚不保证保留。

[打开管理后台](https://177.0.143.62/admin)：配置公开 RSS/Atom 来源，显式采集，人工校对、收藏、归档/恢复及查看资料操作记录。App 负责浏览与引用，**API Key、模型与发送授权仍在 App 配置**。后台沿用原单操作者登录，桌面与服务器资料不自动同步；订阅资料不冒充平台实时热榜。详见[管理说明](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/ADMINISTRATION.md)。

![实际后台来源配置与真实订阅采集](docs/screenshots/admin-sources.jpg)

## 项目与开发文档

产品需求V1.2按指定作品明确同一工作台中的分析、方案、批准、实际编辑与成片。操作版25e7587已加入四层画面、画中画/分屏、精确布局及MEP布局指令；M1.3已有真实逐项执行、暂停/接管和最终一次保存。兼容版242dfe0先通过服务器/两平台原生安装后像素验收，再启用新工程字段。实际发布结果和准确SHA见Release与[多画面验收](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/VIDEO_LAYERS.md)。

自动B-roll匹配、动态图文/视觉模板、逐处逻辑撤回及真实长素材质量仍未完成。统一Key的真实ASR接口404任务继续暂停，没有重试或换模型；本轮多画面验收未发送模型请求。

- [产品需求 V1.2](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/PRD.md)
- [参考视频与官方资料核对](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/REFERENCE_VIDEO_REVIEW.md)
- [业务验收用例](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/ACCEPTANCE_CASES.md)

这是软件下载入口。最新安装包从同一源码版本原生构建，分别完成 Windows 安装后和 macOS DMG 挂载后进程/API、无 Key 编辑及真实 MP4 导出验证，通过全量测试后一起发布。每个 Release 提供完整源码 SHA、两个验收报告、文件大小和 SHA-256 校验清单。

最新开发代码和详细说明请查看 [codex/protocol-foundation 分支](https://github.com/kyle061/ai-drama-editor/tree/codex/protocol-foundation)。默认分支仍保留早期代码；安装包对应的准确源码以 Release 的 SHA 和标签为准。

- [唯一执行清单 M0～M6](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/DEVELOPMENT_PLAN.md)
- [实际验收记录](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/validation.md)
- [架构和迁移边界](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/ARCHITECTURE.md)
- [双平台构建与发布流水线](https://github.com/kyle061/ai-drama-editor/actions/workflows/desktop-windows.yml)

已安装的应用无需开发环境；没有 AI Key 也可手动剪辑、校对字幕和导出视频。在线模型按绑定服务的授权使用，AI 重要编辑结果保留预览确认。完整 AI 自动成片仍在开发，安装包交付不代表全部需求已完成。
