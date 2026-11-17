# AI Auto Production：工作流基础

2026-11-17，Phase A，基线 `bd41146`。用户提供的系统图是 Phase A～H 的目标参考，不代表图中所有能力已经交付。

## 依赖和数据权威

```mermaid
flowchart LR
  UI[生产中心 React] --> Session[既有会话及 HTTP 传输]
  Session --> Engine[Go workflow.Engine]
  Engine --> Records[production 模板版本及任务记录]
  Engine --> Read[只读工程与素材文件]
  Engine --> EDL[既有 editor.ProjectEDL 校验]
  Review[操作者审核] --> Engine
```

现有 Project formatVersion:1 / OperationService / Store 仍是工程内容和确认发布的唯一权威。新 Go 模块只拥有任务、模板、步骤和审核日志，不打开第二个 editor.Store，不保存另一条可编辑时间线。EDL 校验直接导出既有 Go protocol，未改 Schema。新 TypeScript 仅类型、传输和 UI；调度规则在 Go，模型协议和 AI 工作流仍归唯一 Python Model Gateway。

当前数据库只有尚未接入业务的 SQL/Compose 定义，因此沿用 JSON 原子持久化，保持数据库不是离线编辑启动依赖。模板位于 `<workspace>/production/templates/<workflowId>-v<version>.json`，任务位于 `production/tasks/<taskId>.json`；0700/0600，写临时文件、Sync、rename 成功后才发布内存状态。不同时写 JSON 和 SQL 两套任务，未来数据库迁移必须显式切换单一权威。

当前桌面/托管服务器都是单操作者，审计 `operatorId: local-operator`，由既有 App Session / 服务器登录保护；没有虚构多租户隔离。工作流存储损坏只使生产中心不可用，不阻止专业编辑器启动。

## 实际可运行的闭环

1. 从已打开工程和模板新建任务，读取真实工程，绑定版本与文件 SHA-256，输出片段/素材/字幕数量。
2. EDL 校验与素材归属/存在性/常规非空文件检查并行执行。
3. 保存结果并停在人工审核；批准、拒绝都有审计记录。
4. 批准后保存就绪检查报告，可下载含输入/输出、尝试、审批与日志的 JSON 记录。

这是工程就绪检查，不是成片画质、黑场、冻结、爆音、字幕同步或内容准确性检测，不生成 MP4。缺失素材列为真实问题，任务完成不等于素材全部可用。全部是本地只读执行，模型调用/模型费用确实为零；无 API Token 可运行，专业编辑器继续正常工作。

每个检查及审批重查工程 SHA-256；工程变化拒绝旧结果继续，操作者取消后基于当前工程新建任务。任务不锁定工程编辑、不修改内容。模板版本不可变，任务内嵌创建时版本，后续修改模板不影响旧任务。

## 调度、状态与恢复

- 状态：pending、queued、running、waiting_approval、succeeded、failed、cancelled、paused。
- 模板校验 ID、版本、已开放执行种类、节点数量、超时、缺失/重复依赖及 DAG 环。最多 32 节点；执行超时 100～120000ms。保存修改必须是连续新版本，复制生成新 ID。
- 最多两任务×每任务两就绪节点并行，依赖全部 succeeded 才执行下游。运行前落盘状态/输入/尝试，完成后落盘输出/错误/时间/日志再推进。队列同样持久化。requestId 创建幂等，相同 ID 不允许改参数。
- 控制携带 revision，旧控制拒绝且不自动重放。暂停/取消先保存意图、取消上下文并等待在途节点退出，不发布迟到结果。完成节点保留；审批只批准指定节点。
- 失败停止后续工作，保留结果/尝试，仅操作者点击重试才执行，任务最多三次人工重试；无自动重试、供应商切换或无上限循环。
- 关闭暂停在途工作；重启将旧 running/queued 转 paused，在途节点记录中断，完成/等待审核结果保留。必须显式恢复，不自动重放。Phase A 仅可安全重算的本地只读节点；未来远程/付费节点必须先有提交状态核对、幂等和授权，不能直接复用本地恢复语义。
- 节点输出限 64KB、依赖输入限 128KB，日志保留最近 1000 条且序号递增，工作区最多 1000 任务，列表返回最近 200 条；自动归档/删除尚未实现。文件读取有大小边界。
- 存储失败停止新执行，不发布未落盘状态；原工程和成片不由工作流模块删除或覆盖。

审批节点 timeoutMs 不包含人的等待时间；实际 runner 使用上下文截止时间，必须遵守取消并完成清理。本轮没有任意脚本、网络或模型 runner。

## 接口

App `/api` 与 `/api/v1` 前缀兼容，既有 Bearer Session 保护；Go 同名私有端点仅独立本机服务会话可用，拒绝浏览器 Origin/跨站/外部 Host。

| 路径（省略前缀） | 输入或输出 |
| --- | --- |
| GET `/production?projectId=...` | 所有模板版本和该工程最近任务；省略工程返回最近全部任务 |
| POST `/production/templates` | `{id,version,name,description,nodes:[{id,label,kind,needs,timeoutMs}]}`；id 为空复制/新建 v1，修改保存新版本 |
| POST `/production/tasks` | `{projectId,workflowId,version,requestId}`，保存 pending，不直接开始 |
| GET `/production/tasks/:id` | 已保存的任务、步骤/输入输出/尝试、日志和审批 |
| POST `/production/tasks/:id/control` | `{action,revision,nodeId?}`；start/pause/resume/retry/cancel/approve/reject，审批须指定 nodeId |

Phase A kind 只开放 project_summary / validate_edl / check_assets / approval / report。未知字段、任意路径、Shell/URL/模型/编辑命令及未实现工具拒绝；2MB 请求上限。输入/图错误 422（过大 413），missing 404，conflict/state/stale 409，storage/unavailable 503。UI 错误后刷新状态，不重放；start 响应失败仍可在列表查已创建任务。

## 后续阶段

### 自动化系统目标架构

以下图示区分已交付的 Phase A 与后续模块。后续模块仍是开发目标，不能从图示推断已经接入供应商或可以生成视频。

```mermaid
flowchart TB
  subgraph Current[已交付：Phase A 及复用能力]
    Desktop[Electron / React 专业编辑器]
    Production[AI Auto Production 生产中心]
    HTTP[既有会话与 HTTP 传输]
    DAG[Go Workflow Engine：DAG / 队列 / 超时 / 暂停恢复]
    State[(production：版本 / 任务 / 节点 / 日志 / 审批)]
    Checks[只读工程 / EDL / 素材检查]
    Approval[人工审核与持久报告]
    Preview[既有 OperationPreview / 整体确认]
    Commands[Go 原子命令与 EDL 校验]
    Project[(原有 Project Store：唯一工程内容权威)]
    Gateway[Python Model Gateway：既有模型适配]
    Render[Go Renderer / FFmpeg：既有媒体执行]
    Desktop --> Preview --> Commands --> Project
    Project --> Render
    Production --> HTTP --> DAG
    DAG <--> State
    DAG --> Checks --> Approval
    Checks -.只读.-> Project
  end
  subgraph Future[后续阶段：尚未交付]
    Agent[Phase B：Agent Session / Tool Registry / 权限与 Schema]
    Planning[Phase C：文章 / 脚本 / 分镜 / 配音 / 字幕]
    Analysis[Phase D/E：Blueprint / 场景 / 高光 / 多版本]
    Scenes[Phase F：Remotion / HyperFrames 评估与场景媒体]
    Series[Phase G：人物与场景设定 / 连续剧集状态]
    Batch[Phase H：批量生产 / 预算与用量账本]
    Quality[成片质量检查 / 修复方案 / 发布资料包]
  end
  DAG -.后续接入.-> Agent
  Agent -.模型统一调用.-> Gateway
  Agent -.-> Planning & Analysis & Scenes & Series & Batch
  Agent -.生成操作方案.-> Preview
  Render -.后续自动编排.-> Quality
  Quality -.修复需审阅.-> Preview
```

- B：Tool Registry 的参数/结果 JSON Schema、权限和能力、Agent Session、Assistant/Copilot/Auto、Gateway 任务接入；条件分支与恢复策略明确支持后才开放。
- C：文章→脚本/分镜→TTS/ASR→EDL/OperationPreview→整体批准→原子执行→FFmpeg→质量检查→真实 MP4。
- D/E：参考视频 Blueprint、场景/高光与长视频多版本、完整质检。
- F：评估 Remotion/HyperFrames 许可证、跨平台及资源隔离；先生成登记媒体后进入现有 EDL，不替换编辑器。
- G/H：连续剧集设定/状态/一致性与批量生产、预算和用量账本。

最新产品规则优先：绑定授权后不逐任务询问费用，但不得突破预算；模型失败暂停由操作者选择，不自动重试或切换；模型只走 Gateway。重要内容修改沿用 EDL / 原子操作 / OperationPreview 的整体批准，不新增逐次手动弹窗。删除源文件、覆盖工程、外部账号和对外发布均不在本轮执行能力中。
