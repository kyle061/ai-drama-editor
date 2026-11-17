# 操作预览与确认

现有 src/server/operations.ts 是唯一预览协调器。协议 v1 扩展为提供 projectRevision、pending 状态、真实 steps 与原子 operations；原有 baseRevision SHA256 指纹继续用于比单一数字更完整的冲突判断。

## 流程

1. 解析编辑请求，复制工程，在 PreviewStore 上复用实际 Engine。
2. 生成前后 EDL 快照、差异、原子操作记录与步骤；工程尚未改变。
3. 日常手动编辑直接提交暂存 ID 保存，撤销/重做同样自动提交，不挂载确认浮层、不生成对比帧、不显示逐次成功通知。请求互斥直到保存完成，失败重读工程并恢复输入；不自动重放命令。
4. AI 翻译、AI 分镜结果及 EDL 恢复保留整体审阅。只有此时前端通过 TanStack Query 请求 `/projects/:id/preview-frames`，请求只含 previewId。
5. 服务端读取对应 before/after 暂存状态，在同一受影响时间点分别调用 FFmpeg；原始媒体来自真实素材登记，裁切与最终导出共享 videoFilter。空白时间线渲染真实黑场；缺失媒体明确报错，不替换为样片。
6. 浮层展示画面、虚线结果边界、步骤与差异；字幕是与播放器一致的预览叠加，当前 MP4 仍输出独立 SRT。声音变化通过明细说明，静帧不表示已经试听音频。
7. 自动提交或用户确认后检查工程指纹和有效期，先原子保存再发布 live Project。重复确认幂等；失败可重试。
8. 取消恢复 UI 草稿、清理暂存上传与预览帧。确认、过期和正常关闭也清理帧缓存；渲染中的帧任务先取消再清理，避免遗留晚写文件。

## 接口

- 原有编辑 POST 返回 OperationPreview。
- POST preview-frames `{previewId}` 返回 before/after 的实际图片地址、时间、尺寸和字幕。
- GET operation-frame `?previewId=...&side=before|after` 只访问服务端登记路径，需当前会话，校验工程与有效期。
- POST confirm-operation / discard-operation 只接受预览 ID；不能提交替代命令。
- POST restore-edl `{edl}` 同样先返回预览，不直接导入覆盖。

本机路由支持 `/api/v1/projects/...` 别名；实际兼容性与已有冲突协议详见 EDITING_PROTOCOL.md。

高级效果区域定位、动态代理前后对比、AI 整体方案的同款画面对比尚未完成；当前 AI 整体方案继续使用已有批准与未来三步机制。
