# 自动剪辑实际执行：单源多段修复

2026-11-20。用户指出参考视频的自动化未交付，这一判断成立：此前主要完成文字方案持久化，自动画面理解、配素材、动态图文/模板和完整生产编排仍未完成，不能用任务面板或几秒样片抵扣。

## 本次实际修复

原Go助手强制每个clipId只能出现一次；一条导入长视频只能保留一个连续范围，不能选多个高光或删除中间停顿。本次允许同一原片段多个不重叠源范围，确认后真正调用既有原子split/trim/delete/move，不要求操作者预切片。

- `services/backend/internal/editor/assistant_ranges.go`在原始字幕上先验断句，再按源时间拆段，稳定推导派生片段ID；`assistant.go`继续复用原裁切/删除/重排和EDL校验。
- 既有同步“剪辑+字幕”及持久文字方案共用这个执行器。没有新队列、供应商适配、HTTP编辑接口、EDL字段或第二个Project Store。
- 原OperationPreview确认才提交；取消不改工程，整批撤销重做。重开持久结果不请求模型；音量/焦点/字幕校对沿用原操作语义。
- 重复/重叠/越界、短于40ms、截断完整句、锁定/必留原片拆分、独立音轨/绝对字幕失同步和不容纳声音渐变均拒绝。

## 已运行的验证

- Go新增两段/三段重排、非零源入点、人工校对保留、确定性重建，以及重叠/断句/锁定/必留/独立音轨/绝对字幕/渐变负例。
- App真实HTTP/Go/Python/FFmpeg：一条未分割视频→真实本地ASR协议→同一clipId两个选段→预览取消/确认→2个可编辑片段/2句字幕→整批撤销/重做→烧录MP4。另验已有SRT的持久方案、重启后稳定重建和取消/确认零模型重放。明确本地供应商夹具，不是实际识别质量验收。
- 本地全套117项App、117项Python、8个Go测试包和editor/workflow/httpapi race通过，构建通过。发布门禁3项通过，新增`multiRangeAssistantFixture`，缺少真实split记录或失败不得发布。
- 浏览器实际点击：原1片段/3秒/0字幕→自动原声识别/规划→预览1→2片段、0→2字幕、3→2秒→确认入轨→烧录导出完成。回执为3条addCue、split、trim、move；完整解码1920×1080 H.264、2.034秒。截图和MP4保存在`outputs/ai-auto-studio-multi-range-2026-11-20`，彩条/字幕均为明确测试夹具。
- 本机DMG完整校验、只读挂载、deep/strict资源签名及包内多段流程均通过；最终CI发布记录见下节。

## 仍未交付

参考效果的视觉/语义候选、自动B-roll/素材匹配、多图层、动态图文和视觉模板、逐处逻辑撤回，以及完整自动导出/质检编排继续待开发。新AI入口的逐步执行高亮/滚动三步预告尚未接齐，目前为整体预览与原子批次应用。自动字幕组合仍走原同步流程，持久化尚未接齐；仅绑定文字GPT不能代替ASR/视觉/图像等实际能力。没有字幕或可用ASR时不编造内容理解。

本次修复解决实际可执行选段限制，不关闭R01、R02、R03或全套参考视频验收。

## 线上实际执行（2026-11-20）

- 代码版本`d5f032ddacc787650e0447be8733091d45c3289b`已自动部署。原有10个工程全文件摘要及Key绑定/加密、预算保持；额外创建1个明确标注的测试工程。
- 已绑定`gpt-6.1-sol`真实单次请求：一条未预切视频＋人工导入的测试SRT→同一clipId两个源范围→持久回执→预览取消/重开→整体确认→真实split/trim/move→2个可编辑片段/2句字幕→Go MP4导出。未调用真实ASR或视觉模型，不冒充内容理解质量。
- 任务`task_f1993999c0f99b1ff6ea400c9ac24aea`，输入611/输出275Token，costUSD=null，1次尝试；确认/重览零重发。完整解码1920×1080 H.264、2.022秒、980571字节，SHA-256 `8c9d1542c80dc6d9e09ec7f5c7f0c74ec4882ef0d84f88027e015e768debe662`。
- 证据：本轮outputs中的single-source-live-task-record.json、single-source-live-media.json、single-source-live-result.mp4、local-automation-verification.json、before-single-source.jpg、after-automatic-ranges.jpg。样片和语音响应均已区分真实模型与明确本地夹具。
- 同SHA[完整验证/部署44569855246](https://github.com/kyle061/ai-drama-editor/actions/runs/44569855246)、[双平台安装验收/发布44569855083](https://github.com/kyle061/ai-drama-editor/actions/runs/44569855083)全部成功。[Release desktop-v0.3.0-d5f032ddacc7](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-d5f032ddacc7)已发布6资产；两个报告精确同SHA，multiRangeAssistantFixture PASS，各3次文字/1次ASR夹具请求。报告/清单/摘要已实际下载核对，安装包仅核对GitHub与manifest元数据，不冒充本机完整下载。
- Windows EXE258599155字节/SHA256 `aae75b4df8a0eabc89f97abe819970713fe716ec26ddc311e7c4cf496bb930de`；macOS DMG254188173字节/SHA256 `d30f6323379bffb440b015ed790aa69158344f66019c387d91739840e8e1884f`。macOS完整ad-hoc seal通过/未公证，Windows未签名，不代替物理设备窗口验收。
- 最终两个线上服务active、剩余1448435712字节；隔离页面服务已停止，DMG已卸载。默认下载页继续提供两平台latest链接。

后续状态：M1.2已将对话字幕组合接入原持久工作流；M1.3已增加Go真实逐项暂存执行及暂停接管。见[当前执行验收](OPERATION_EXECUTION_ACCEPTANCE.md)与唯一DEVELOPMENT_PLAN.md；上文未完成列表保留为d5发布时历史，不再代表这两项当前软件状态。模板/多图层和真实供应商质量仍未通过。
