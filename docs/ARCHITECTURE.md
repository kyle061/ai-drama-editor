# 架构与渐进迁移

## 当前目录与边界

| 位置 | 实际职责 |
| --- | --- |
| apps/desktop | Electron/React 开发入口，委托根目录既有构建，不重复创建桌面实现 |
| electron / src/ui | 现有安全桌面壳与 React 界面；Zustand 局部编辑状态，Query 预览请求，Tailwind 新组件布局 |
| packages/edl | 独立协议包，JSON Schema、生成类型、校验、序列化、时间映射、共同夹具 |
| packages/editing-engine | 既有 core Command 引擎的导出边界，不是第二个引擎 |
| packages/shared / packages/ui | 现有公共类型和组件的兼容导出边界 |
| src/core | 当前 Project 模型、原子命令、撤销快照、旧 EDL 与 2.0 适配迁移 |
| src/server | 现有本机项目/素材/预览/模型/渲染服务；不在 Electron 主进程中运行复杂业务 |
| services/backend | Go REST 服务基础；当前实际提供 health 和 EDL 校验，不拥有另一份编辑状态 |
| services/ai-service | FastAPI 服务基础、EDL 输入验证；未接 AI 工作流，不直接管理项目数据库 |
| infra | 可选开发 Compose、PostgreSQL / SQLite 版本化索引基础 SQL；尚未接管项目存储 |

## 数据权威

当前 Project formatVersion 1 和工程目录仍为已保存数据权威。协议 2.0 是经过校验的标准编辑交换与渲染输入，通过单一 adapter 从 Project 派生、恢复；不能在数据库和 EDL 中分别修改出两套状态。

恢复流程为 EDL 校验 → 当前素材登记匹配 → 在 detached Project 上恢复 → 真实差异与画面 → 用户确认 → 原子写盘 → 发布 live Project。原格式、数据目录、供应商凭据与生成任务保持兼容。

旧 @1 API 与新 `/api/v1` 过渡路由并存。桌面目前仍由 TypeScript 本机服务协调；Go 只新增可独立运行的协议边界。本轮没有声称 Go 已接管项目 CRUD 或 Model Gateway。

## 目标技术栈的落地顺序

已使用 Electron、React strict、Vite、FFmpeg、Zustand、TanStack Query、Tailwind，新增 Go 与 Python/FastAPI。现有 ModelGateway 继续是唯一模型入口；下一阶段逐项迁移到 Go 协调，Python 接受经验证的任务，不直接改编辑状态。

PostgreSQL 为未来协作/服务器业务库，SQLite 为本地索引，Redis 为服务队列。它们不能成为离线编辑的启动依赖。本轮只有索引迁移和 Compose 基础，没有接入数据库/Redis/S3，不制造空队列或假持久化结果。

## 启动与运行

- `npm run desktop`：本地编辑器，可不启动 Go/Python/数据库。
- `npm run dev:backend`：Go，默认 127.0.0.1:3792。
- `npm run dev:ai`：FastAPI，默认 127.0.0.1:3793。
- `docker compose -f infra/compose.yml up --build`：可选容器开发，需 Docker 与环境变量 POSTGRES_PASSWORD；当前机器未安装 Docker，未做容器启动验收。

Go 工具链优先 PATH；本轮验证使用 .tools/go 内的官方校验版本，缓存留在 .tools，均不提交。Python 使用 .venv，依赖锁在 requirements.txt。Go/Python 不属于本轮桌面安装包运行依赖。
