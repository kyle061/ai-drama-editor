# AI Auto Studio 开发约定

本文件于 2026-11-17 根据当前代码与用户约束补齐；此前 checkout 未包含 AGENTS.md 或 DEVELOPMENT_PLAN.md。产品是通用视频剪辑工作台，界面与默认内容使用通用视频文案。

## 现有架构

- React / TypeScript strict / Vite 界面在 `src/ui`，Electron 壳在 `electron`，本机 HTTP 服务在 `src/server/main.ts`，FFmpeg 负责真实探测、波形和渲染。新增 UI 使用 Tailwind，局部编辑状态由 Zustand 管理，预览请求使用 TanStack Query。
- npm workspace：`apps/desktop` 委托既有桌面构建；`packages/edl` 是独立共享协议包，`packages/editing-engine`、`shared`、`ui` 目前为现有实现的兼容导出，禁止重复实现。
- `Project`（formatVersion 1）仍是保存权威。`src/core/protocol.ts` 适配 EDL 2.0：整数 ticks、分数帧率、稳定 asset:// 引用；`src/core/edl.ts` 保留 @1 兼容视图。恢复通过同一确认边界，渲染从校验后的 2.0 EDL 与本地素材登记构造输入。
- `packages/edl/schema/edl.schema.json` 是唯一 Schema；修改后运行 `npm run protocol:generate` 生成 TS/Go/Python 类型及 Go 内嵌 Schema，不手改生成文件。三种语言复用 `packages/edl/fixtures/cases.json`。新增能力须同时更新协议、执行适配、预览、渲染和测试；未支持能力明确拒绝。
- 原子命令继续使用 `src/core/edit.ts`，不要创建第二套剪辑引擎。实际执行时生成受影响前后状态的 AtomicOperationRecord，随确认批次保存；撤销仍复用既有内容快照。
- `Engine` 管理编辑、撤销重做、方案和任务；`Store` 通过保存队列和临时文件 rename 持久化。
- `src/server/ai.ts` 中的 `ModelGateway` 是唯一模型入口，兼容导出 `AI` 指向同一实现。UI 和新业务模块不得直接请求供应商。文字任务的服务/模型/授权/地址/凭据检查统一由 Gateway.textTaskStatus 提供，bootstrap 仅返回无密钥的配置状态；已配置不代表连接或能力已验收。
- `services/backend` 是 Go 的 health/EDL 校验服务，`services/ai-service` 是 FastAPI 协议服务；尚未接管项目 CRUD、模型和任务。`infra` 的 PostgreSQL/SQLite 索引及 Redis/Compose 为后续基础，不是桌面启动依赖，不另存一套可编辑时间线。

## 编辑协议

- HTTP 内容编辑必须经 `OperationService.prepare/imported → OperationPreview → confirm`。包括导入、分割、裁切、移动、复制、删除、锁定、声音、画幅、字幕、角色与分镜、EDL 恢复、撤销重做。不得新增直接修改工程的 HTTP 编辑路由。
- 日常手动编辑以用户手势作为授权，客户端收到预览 ID 后自动提交 confirm 并保存，不弹确认、不请求 FFmpeg 对比帧，也不逐次显示成功通知；撤销/重做同样直接生效。仍保留服务端暂存、冲突校验和原子保存，不新增绕过协议的路由。
- 服务端保存确认结果后才替换 live 工程；过期、工程变化、错误批次不得部分提交。重复确认幂等。确认日志一批一条。客户端从准备到保存期间保持请求互斥，失败后重读工程并恢复输入；不得因响应丢失自动重放命令。
- AI 自动方案继续使用既有整体批准、未来三步预告与暂停机制。AI 翻译、AI 分镜结果及 EDL 恢复保留真实 before/after 审阅；确认只提交服务端预览 ID，取消不改工程并恢复草稿。手动分镜及本地段落拆分直接保存。预览服务不可 dry-run 视频生成、付费任务提交或导出。
- 服务绑定并授权成功后，不逐任务或逐付费步骤重复询问费用；记录真实用量，未知价格不冒充实际账单。用户主动设置的预算上限必须遵守。AI 方案整体批准仍保留。
- 模型失败时暂停相关任务并说明原因，保留已完成结果，由操作者选择重试、更换已授权模型或取消；不得自动重试或切换供应商。提交状态不明时先核实远程状态，不能直接重发。已有未实现的恢复入口须在计划中如实标记，不得仅凭规则记录声称已交付。
- 已发生的远程请求与费用不可因取消或撤销伪装成已撤回。模型翻译与分镜结果先取得再预览，确认不得重复请求。
- 上传只操作工程中的副本，取消、过期、正常关闭清理未确认副本，源文件保持完整。
- 前后画面只能由实际暂存时间线与 FFmpeg 生成；空时间线显示黑场，缺失素材报错。确认/取消先终止并等待画面任务再删临时文件；字幕叠加不代表 MP4 已烧录字幕。
- 协议细节及 API 兼容性变更见 `docs/EDITING_PROTOCOL.md`。

## 产品真实性与验证

- 没有 AI Token 时本地导入、专业编辑、字幕校对、EDL / SRT 下载和 MP4 导出必须可用。
- 不用占位素材、虚构波形、假翻译或假进度冒充真实功能。测试可使用明确标注的夹具与本地模拟供应商。
- 保持现有工程格式、应用内部标识和数据位置兼容，避免改名后丢失工程或凭据。
- UI 文字不得小于 12px；遵循既有设计变量，确认浮层需保留可见的取消与确认操作。
- 完成开发后运行 `npm run test`、`npm run test:go`、`npm run test:python`、`npm run build`；协议变化另检查生成文件漂移。交互变化需要实际浏览器验收，桌面依赖变化需打包启动。区分自动化、本机界面、真实供应商、Docker 和 Windows 实机验证。
- Go 工具链可在 PATH 或本地 `.tools/go`；Python 使用 `.venv` 与锁定 requirements。工具链、缓存、测试工程和凭据均不提交。代码保持严格类型，禁止用 any 或忽略异常绕过核心校验。
- 更新 `docs/DEVELOPMENT_PLAN.md` 的真实完成状态。仅规则或架构变化时改本文件和技术协议；不要把路线图能力写成已实现。
