# AI Auto Studio 开发约定

本文件于 2026-11-17 根据当前代码与用户约束补齐；此前 checkout 未包含 AGENTS.md 或 DEVELOPMENT_PLAN.md。产品是通用视频剪辑工作台，界面与默认内容使用通用视频文案。

## 现有架构

- React / TypeScript / Vite 界面在 `src/ui`，Electron 壳在 `electron`，本机 HTTP 服务在 `src/server/main.ts`，FFmpeg 负责真实探测、波形和渲染。
- `Project`（formatVersion 1）是工程权威模型。`src/core/edl.ts` 派生毫秒制 EDL，不另建时间线存储。原子命令继续使用 `src/core/edit.ts`，不要创建第二套剪辑引擎。
- `Engine` 管理编辑、撤销重做、方案和任务；`Store` 通过保存队列和临时文件 rename 持久化。
- `src/server/ai.ts` 中的 `ModelGateway` 是唯一模型入口，兼容导出 `AI` 指向同一实现。UI 和新业务模块不得直接请求供应商。

## 编辑协议

- HTTP 内容编辑必须经 `OperationService.prepare/imported → OperationPreview → confirm`。包括导入、分割、裁切、移动、复制、删除、锁定、声音、画幅、字幕、角色与分镜、撤销重做。不得新增直接修改工程的 HTTP 编辑路由。
- 客户端展示真实 before/after 和影响明细，确认只提交服务端预览 ID。取消时不修改工程，并恢复页面草稿状态。
- 服务端保存确认结果后才替换 live 工程；过期、工程变化、错误批次不得部分提交。重复确认幂等。确认日志一批一条。
- AI 自动方案继续使用既有整体批准、未来三步预告与暂停机制。预览服务不可 dry-run 视频生成、付费任务提交或导出。
- 已发生的远程请求与费用不可因取消或撤销伪装成已撤回。模型翻译与分镜结果先取得再预览，确认不得重复请求。
- 上传只操作工程中的副本，取消、过期、正常关闭清理未确认副本，源文件保持完整。
- 协议细节及 API 兼容性变更见 `docs/EDITING_PROTOCOL.md`。

## 产品真实性与验证

- 没有 AI Token 时本地导入、专业编辑、字幕校对、EDL / SRT 下载和 MP4 导出必须可用。
- 不用占位素材、虚构波形、假翻译或假进度冒充真实功能。测试可使用明确标注的夹具与本地模拟供应商。
- 保持现有工程格式、应用内部标识和数据位置兼容，避免改名后丢失工程或凭据。
- 完成开发后运行 `npm run test`、`npm run build`，交互变化需要实际浏览器验收。区分自动化、本机界面、真实供应商和 Windows 实机验证。
- 更新 `docs/DEVELOPMENT_PLAN.md` 的真实完成状态。仅规则或架构变化时改本文件和技术协议；不要把路线图能力写成已实现。
