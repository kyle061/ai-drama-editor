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
| src/server | 迁移中的本机项目/素材/预览协调；设置与成片渲染转发 Go，模型转发 Python，不新增业务规则 |
| services/backend | Go REST、EDL 校验、服务设置与授权、App 成片渲染；全编辑执行器仍在独立工作区迁移验证 |
| services/ai-service | FastAPI、唯一 ModelGateway 供应商适配、EDL 验证；视频分析工作流未实现，不直接管理项目数据库 |
| infra | 可选开发 Compose、PostgreSQL / SQLite 版本化索引基础 SQL；尚未接管项目存储 |

## 数据权威

当前 Project formatVersion 1 和工程目录仍为已保存数据权威。协议 2.0 是经过校验的标准编辑交换与渲染输入，通过单一 adapter 从 Project 派生、恢复；不能在数据库和 EDL 中分别修改出两套状态。

恢复流程为 EDL 校验 → 当前素材登记匹配 → 在 detached Project 上恢复 → 真实差异与画面 → 用户确认 → 原子写盘 → 发布 live Project。原格式、数据目录、供应商凭据与生成任务保持兼容。

旧 @1 API 与新 `/api/v1` 过渡路由并存。设置的 `settings.json` 改由 Go 单独负责校验、合并、原子保存与发布，TypeScript 仅保留已保存镜像。模型列表、文字和视频供应商 HTTP 请求已移至 Python；桌面 UI 仍调用兼容 API。工程编辑协调仍有存量 TypeScript，尚未完成整体 Go 切换。

Go 编辑迁移读取同一 formatVersion 1，在保存时保留旧工程的剧本、角色、方案等未知字段；通过旧格式内容快照支持撤销重做，导出先派生并校验 EDL 2.0，再通过独立素材登记解析路径。`AUTO_STUDIO_GO_EDITOR=1` 只允许在独立验证工作区开启，避免形成两个同时可编辑的工程权威。桌面侧的素材上传、所有编辑路由、AI 方案执行、前后画面及兼容验收尚未全部切换，不能把 Go API 成功视作已完成 App 迁移。

## App 的 Go 导出边界

App 保持原有导出入口。现有工程派生 EDL 2.0 后，将任务 ID、EDL 和素材登记提交给 Go `editor.Renderer`；后者复用 `projectFromEDL` 与 `renderDocument`，不打开项目 Store、不读取或写入 project.json，也不保存另一条可编辑时间线。成片和独立 SRT 完成后，由原工程权威记录任务与交付文件。原子编辑、AI 整体批准及无 Token 本地编辑规则保持不变。

任务使用稳定 ID；同 ID 同快照返回原回执，不重新渲染，不同快照拒绝。提交响应丢失只核实/取消该 ID，不自动重放。取消先到时保留取消回执，迟到提交不能开始；已完成先到时保留真实成片。终态回执在当前进程内保留最近 128 条（活跃任务不淘汰），不是持久队列；App 原工程 jobs 仍保存历史。取消与关闭等待 FFmpeg 退出和临时输出清理，无法核实时明确失败。

Go 从工作区推导输出目录，核对 EDL 与登记的素材身份/类型/时长/音频/状态，拒绝外部路径或越界符号链接。不复制源文件去执行编辑，也不改源媒体。Electron 适配层传入包内 FFmpeg/FFprobe 的真实路径。旧 Node `renderProject` 已移除，静帧/探测/波形等存量迁移工作仍在 TypeScript；全编辑路由切换仍未完成。

## 目标技术栈的落地顺序

最终选择 Electron，保留 React strict、Vite、Zustand、TanStack Query、Tailwind 界面。Electron 仅承担壳和系统集成；业务迁 Go，模型适配/工作流迁 Python/FastAPI，媒体执行 FFmpeg。迁移优先于继续扩展 Node 业务；下一优先级是完成桌面编辑协调的 Go 切换，并保持已有功能和数据兼容。

Go 子进程和 Python 服务使用单独随机本机会话，绑定 127.0.0.1，不开放给外网。保存权限不上传数据；内容请求先查 Go 当前授权，再由 Python 检查具体内容种类。模型错误不自动重试或切换。Python 服务按需启动，无 Token 的本地编辑不启动模型请求。桌面包内置 Go 可执行文件、Python/FastAPI worker 与唯一 EDL Schema；凭据继续由 Electron safeStorage 保存，密钥不进入工程、Git 或日志。

PostgreSQL 为未来协作/服务器业务库，SQLite 为本地索引，Redis 为服务队列。它们不能成为离线编辑的启动依赖。本轮只有索引迁移和 Compose 基础，没有接入数据库/Redis/S3，不制造空队列或假持久化结果。

## 启动与运行

- `npm run desktop`：构建并启动 Electron，本机 Go 设置服务随桌面启动，Python AI worker 按需启动；不依赖数据库。
- `npm run dev:backend`：Go，默认 127.0.0.1:3792。
- `npm run dev:ai`：FastAPI，默认 127.0.0.1:3793。
- `docker compose -f infra/compose.yml up --build`：可选容器开发，需 Docker 与环境变量 POSTGRES_PASSWORD；当前机器未安装 Docker，未做容器启动验收。

包验收可设置 `AUTO_STUDIO_USER_DATA_DIR` 指向独立测试目录；壳在申请单实例锁前切换 userData，既不占用已有桌面实例，也不打开其工程或凭据。正常启动不设置此变量，继续使用原有 Electron 数据位置。

Go 工具链优先 PATH；验证使用 .tools/go，缓存不提交。Python 使用 .venv 与锁定 requirements，打包依赖另见 build-requirements.txt。开发需要 Go 与 Python；用户使用内置 worker 的安装包，无须自行安装 Python、模型或 GPU。平台间构建和真实供应商仍须分别验收。
