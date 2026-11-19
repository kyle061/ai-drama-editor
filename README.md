# AI Auto Studio · 视频剪辑工作台

## 下载安装

| 系统 | 安装包 |
| --- | --- |
| macOS · Apple Silicon（M 系列芯片） | [下载 DMG](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-macOS-Apple-Silicon.dmg) |
| Windows · x64 | [下载安装程序 EXE](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-Windows-x64.exe) |

[全部版本与验收报告](https://github.com/kyle061/ai-drama-editor/releases) · [SHA-256 校验清单](https://github.com/kyle061/ai-drama-editor/releases/latest/download/SHA256SUMS.txt) · [安装与分发说明](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/DESKTOP_DISTRIBUTION.md)

当前为开发预览版：macOS已校验完整ad-hoc资源签名，但尚无Apple Developer ID和公证，Gatekeeper仍可能阻止启动；Windows尚未签名。旧macOS包的无效资源签名已修复，正式免拦截安装仍待完成，处理方式见安装说明。仓库为私有，需登录有仓库权限的 GitHub 账号下载。安装后无需自行安装 Node.js、Go 或 Python；macOS 当前仅提供 Apple Silicon 包，Intel Mac 尚未提供。

## 在剪辑中使用 AI

导入视频后，在右侧剪辑面板勾选“启用 AI”，选择“AI 自动剪辑”“自动字幕”，输入目标和时长，点击“生成整体预览”。确认后直接应用到当前时间线，可继续编辑、校对、撤销或导出。自动字幕需独立配置支持时间戳的语音识别服务；文字模型Key不能代替ASR。当前剪辑依据字幕与素材信息，不分析画面。

字幕与翻译、创作与配音、任务与导出、参考素材和AI设置复用左侧素材栏，桌面窗口下独立滚动，播放器与底部时间线同时保持可见。字幕按成片顺序显示，可高亮并跟随播放；正在校对时保持输入焦点和滚动位置。900px及以下使用上下排列。AI显示真实处理阶段、完整说明和全部片段源范围；无需修改的方案也会正常返回。准备可停止，截断或失败会说明原因，不将半份结果应用到工程；已确认方案可从原编辑历史查看。

自动剪辑文字方案会保存为任务，直接在AI面板查看模型、实际Token、步骤和完整结果，可暂停/取消、手动换服务重试、恢复目标。重开及确认不会重复请求模型。自动字幕组合目前仍沿用原整体预览流程。[本轮实际验收](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/EDITOR_PLANNING_ACCEPTANCE.md)。

![单一原视频自动拆为两段并入轨字幕，彩条和文字为明确验收夹具](docs/screenshots/automatic-cut-result.jpg)

当前还支持同一未分割原视频的多范围选取：AI可选多个不重叠源片段，整体确认后真实分割、删除中间范围、重排并映射字幕，不要求先手动预切片。参考视频中的自动B-roll、动态图文与视觉模板成片、新AI入口逐步执行高亮、逐处逻辑撤回仍未交付。[实际执行与剩余范围](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/AUTOMATIC_CUT_EXECUTION.md)。

## 剪辑前与后台管理

未导入视频也可以先做策划、配音或整理参考资料。App 会提供选择/新建工程入口，之后在原工作台继续；缺少素材或模型配置会说明原因并提供对应入口。文章等生产输入在当前会话按工程保留，返回 AI 设置不会丢失；刷新或重启尚不保证保留。

[打开管理后台](https://177.0.143.62/admin)：配置公开 RSS/Atom 来源，显式采集，人工校对、收藏、归档/恢复及查看资料操作记录。App 负责浏览与引用，**API Key、模型与发送授权仍在 App 配置**。后台沿用原单操作者登录，桌面与服务器资料不自动同步；订阅资料不冒充平台实时热榜。详见[管理说明](https://github.com/kyle061/ai-drama-editor/blob/codex/protocol-foundation/docs/ADMINISTRATION.md)。

![实际后台来源配置与真实订阅采集](docs/screenshots/admin-sources.jpg)

## 项目与开发文档

产品需求V1.2按指定原作品明确“对话→真实分析→方案→批准→实际剪辑→字幕/图文动效→继续修改→MP4”的操作合同。唯一清单改按M0～M6业务闭环推进，R00～R15保留能力追溯。M0文档基准已修订，下一闭环M1先完成集成对话、真实分析与实际剪辑，M2交付首套视觉模板成片。当前d5f032d仍只有文字方案持久化与同源多范围裁切，连续对话、画面分析和参考视觉效果尚未交付。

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
