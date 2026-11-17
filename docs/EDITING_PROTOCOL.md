# EDL 与确认编辑协议 v1

2026-11-17 引入。保留现有 Project、Command、Engine、Store 和 formatVersion 1；新增的是服务端暂存与确认边界。

## 权威数据与 EDL

`Project` 是唯一权威。`toEdl(project)` 返回 `ai-auto-studio/edl@1`：工程 ID、单调递增 revision、画幅、fps、总时长、素材摘要、原始 Clip 与 Cue。单位全部为毫秒。clip 的源入出点和时间线起点保留，字幕继续通过 clipId / offsetInClipMs 或 absoluteInMs 绑定。素材摘要不暴露本机路径。

EDL 是本产品的 JSON 时间线交换视图，不是 CMX3600，也尚未提供 EDL 导入或 Premiere 工程互通。`GET /api/projects/:id/edl` 下载当前已确认时间线；全工程下载仍使用既有 project-file。

## 操作生命周期

1. 已有 POST `/edit`、`append`、`duplicate`、`update`、`undo`、`redo`、`storyboard`、`shot`、`characters`、`add-cue`、`translate`、`cite` 和 `/upload` 返回 `OperationPreview`，不返回已变更 Project。**这是 HTTP 客户端需要适配的响应变更**；本仓库界面已同步适配。
2. OperationService 克隆工程，在 PreviewStore 上复用既有 Engine 和 applyCommands，PreviewStore.save 不写磁盘。原子命令全部成功后才产生预览。
3. 预览包含 kind、protocolVersion、id、projectId、action、label、baseRevision（完整工程 SHA256）、createdAt、expiresAt、before/after EDL、真实 changes 和 warnings。客户端修改返回对象不会影响服务端暂存结果。
4. 客户端展示变化，等待用户选择。`POST /confirm-operation` 仅接受 `{ "previewId": "op_..." }`，多余字段拒绝。服务端验证所属工程、有效期与完整工程指纹；随后先保存 draft，再发布到 Store.projects。
5. 一个确认批次增加一次 revision、一次确认日志和一个已有 undo 快照。undo / redo 同样先预览、再确认；工程设置也进入可恢复快照。旧快照没有 profile 时仍兼容。
6. 重复确认根据已持久化的 history ID 幂等返回，避免网络重试或应用重开后重复分割。客户端重试必须保留原 previewId。
7. `POST /discard-operation` 接受同样的 ID，不修改工程。取消时页面恢复字幕、名称和属性草稿。

## 冲突、失败和文件

- 默认预览 10 分钟有效。同工程准备新操作会作废旧预览；最多同时保留 20 个工程的预览。
- `preview_missing`、`preview_expired`、`preview_stale` 返回 HTTP 409。客户端停止确认，取消并重新准备，不能自动把新结果当成用户已批准。
- 磁盘保存失败时 live Project 与已有磁盘文件保持不变；有效期内可重试同一 ID。确认进行中锁定暂存结果，避免到期清理上传文件；并发确认共用一次保存。
- HTTP mutation 锁维持同工程请求互斥；Engine 保持原有运行任务互斥。异步任务改变工程也会导致旧预览失效。
- 真实媒体先写入工程 imports、经 FFprobe 探测，可生成缩略图，但未确认前不加入素材库或时间线。正常取消、过期、服务关闭清理暂存副本与缩略图；原文件不改变。
- 预览暂存在内存；进程重启后需要重新操作。崩溃或强制终止可能留下未确认上传的孤立副本，当前不做自动扫描删除，避免误删既有工程文件。工程本身不会应用未确认编辑。

## Model Gateway 与边界

ModelGateway 复用原有供应商适配、授权范围、超时、Key 存储与错误脱敏；`AI` 只是兼容别名，没有第二套模型实现。

翻译与 AI 分镜在准备预览时通过 Gateway 获取真实结果；取消仅放弃本地修改，请求可能已产生费用。确认复用暂存结果，不再发起模型请求。未配置模型、授权或在线 Key 时明确报错，不能生成假译文。

本地导入、手动编辑、校对和导出不依赖 Gateway Token。自动剪辑 `/plan → /start` 保留已有整体方案批准、未来三步和暂停流程；真实视频生成与导出不可作为本协议的试运行。`analyze` 只更新分析信息，不修改时间线。
