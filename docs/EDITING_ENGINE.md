# 编辑引擎与原子记录

Command / Project / Clip / Cue 保持兼容。App 已注入既有 Go `editor.ApplyCommands` 执行手动与已批准方案命令，复用 Go 迁移实现；`src/core/edit.ts` 与 packages/editing-engine 保留兼容导出/测试用途。Go detached 执行不保存工程，原有 OperationService / Store 继续作为单一确认与写盘权威，完整协调迁移仍未完成。

## 命令

首组命令 AddClip、Split、Move、Trim、Delete 已存在并继续复用；声音、锁定、焦点、字幕等也进入同一 Command 系统。外部请求经 Zod 和引擎范围/锁定验证。

applyCommands 克隆工程，逐命令验证并执行；任一步失败则不发布任何结果。每个实际执行命令在同一次执行中产生 AtomicOperationRecord：operationId、operationType、projectId、baseRevision、targetId、参数、受影响的 before/after clips/cues。不会另执行一次命令来伪造差异，分割生成的字幕 ID 与实际结果一致。

Engine 仍通过已有内容快照维护撤销/重做。OperationService 将整批记录随确认日志保存，一次确认增加一次 revision；命令记录里的 baseRevision 是批次基线。保存工程后仍可恢复撤销快照与命令记录。历史撤销窗口仍为既有 30 个快照，连续操作合并尚未实现。

## 边界

所有内容编辑必须通过 prepare/confirm。日常手动编辑、导入、撤销和重做由客户端自动确认暂存 ID，不弹窗；AI 转写/翻译/分镜结果和 EDL 恢复保留整体审阅。AI 自动方案的命令复用同一引擎；远程生成任务保留原批准/预算/幂等机制，不可在 dry-run 阶段提交。

本轮未把轨道模型、特效或速度系统伪装成完成；新能力需要同时扩展共享协议、引擎、预览、渲染和测试。

App 撤销/重做与 EDL 恢复现通过 Go RestoreHistory/RestoreTimeline，复用既有快照和协议转换，原 Store 仍负责最终保存。空/损坏栈拒绝，撤销不伪装回滚远程任务或费用；optional script/activePlanId 缺失时移除旧值，旧无 profile 快照保留当前设置，revision 不回退。操作前后画面使用 Go Renderer 的 operation 模式，原子预览/确认边界不变。
