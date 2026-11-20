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

同一面板的“外部AI批量指令”支持复制去路径/凭据的工程上下文，导入基础MEP cut/move/remove/set.at/time/volume/add，Go整批校验后统一预览确认，一步撤销。未知字段、旧版本、任意路径/代码页和额外轨道整批拒绝。这不是完整MEP文件宿主或MotionGit模板运行时。[本轮范围和验收](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/MOTIONGIT_INTEGRATION.md)。

![基础MEP音量批次的实际预览；彩条/字幕为明确验收夹具](docs/screenshots/mep-batch-preview.jpg)

当前还支持同一未分割原视频的多范围选取：AI可选多个不重叠源片段，整体确认后真实分割、删除中间范围、重排并映射字幕，不要求先手动预切片。参考视频中的自动B-roll、动态图文与视觉模板成片、新AI入口逐步执行高亮、逐处逻辑撤回仍未交付。[实际执行与剩余范围](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/AUTOMATIC_CUT_EXECUTION.md)。

## 剪辑前与后台管理

未导入视频也可以先做策划、配音或整理参考资料。App 会提供选择/新建工程入口，之后在原工作台继续；缺少素材或模型配置会说明原因并提供对应入口。文章等生产输入在当前会话按工程保留，返回 AI 设置不会丢失；刷新或重启尚不保证保留。

[打开管理后台](https://177.0.143.62/admin)：配置公开 RSS/Atom 来源，显式采集，人工校对、收藏、归档/恢复及查看资料操作记录。App 负责浏览与引用，**API Key、模型与发送授权仍在 App 配置**。后台沿用原单操作者登录，桌面与服务器资料不自动同步；订阅资料不冒充平台实时热榜。详见[管理说明](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/ADMINISTRATION.md)。

![实际后台来源配置与真实订阅采集](docs/screenshots/admin-sources.jpg)

## 项目与开发文档

产品需求V1.2按指定作品明确“对话→真实分析→方案→批准→实际剪辑→字幕/图文动效→继续修改→MP4”的合同。运行版29850a1保留M1.2对话字幕工程闭环与基础MEP ops桥接，并补明确的转写接口不可用提示；服务器及双平台安装后验证通过。此前M1.1已用真实gpt-6.1-sol与公开CC0视频验证画面及指定范围剪辑；成功ASR链路使用明确模拟供应商；统一Key真实转写返回404并暂停，不冒充真实识别质量。服务器另以公开CC0视频真实完成4操作与3.022秒1080p H.264/AAC导出，完整解码通过，模型请求0次。下一项M1.3/M1.4；完整三步自动执行、多图层/B-roll、动态图文模板与完整参考成片仍未完成。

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
