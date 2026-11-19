# 架构与渐进迁移

## 服务器浏览器入口

服务器部署复用原有 UI / 本机协调器和单一 Project 保存权威，新增独立 Go `cmd/access-gateway` 仅提供 HTTPS、登录会话和受保护反向代理。网关校验公网 Host / Origin 后转换为内部 loopback 请求，保留原协调器校验、App Bearer、媒体 Cookie 与 Range；不执行编辑、不访问工程 Store、不实现供应商协议。

systemd 以专用非登录账号运行程序，发布与数据目录分离。协调器仍是迁移期 TypeScript，Go 执行编辑 / 恢复 / 渲染，Python 是唯一 Model Gateway；没有借部署重复建立业务后端。服务器可通过环境配置系统 FFmpeg / FFprobe，Electron 默认路径不变。浏览器没有桌面钥匙串，托管API Key改由Go credentials.Vault以独立主密钥AES-256-GCM原子持久化，落盘成功才激活；未配置主密钥的开发模式仍仅内存。配置、证书及回滚见 [SERVER_DEPLOYMENT.md](SERVER_DEPLOYMENT.md)。

## 当前目录与边界

| 位置 | 实际职责 |
| --- | --- |
| apps/desktop | Electron/React 开发入口，委托根目录既有构建，不重复创建桌面实现 |
| electron / src/ui | 现有安全桌面壳与 React 界面；Zustand 局部编辑状态，Query 预览请求，Tailwind 新组件布局 |
| packages/edl | 独立协议包，JSON Schema、生成类型、校验、序列化、时间映射、共同夹具 |
| packages/editing-engine | 既有 core Command 引擎的导出边界，不是第二个引擎 |
| packages/shared / packages/ui | 现有公共类型和组件的兼容导出边界 |
| src/core | 当前 Project 模型、原子命令、撤销快照、旧 EDL 与 2.0 适配迁移 |
| src/server | 迁移中的本机项目/素材/预览协调；设置、原子命令、媒体/字幕导入准备、恢复及静帧/成片渲染转发 Go，模型转发 Python，不新增业务规则 |
| services/backend | Go REST、EDL 校验、设置授权、App detached 原子命令/媒体探测与导入准备/字幕样式与时间映射/成片渲染；完整协调仍在迁移 |
| services/ai-service | FastAPI、唯一 ModelGateway 供应商适配、带时间戳 ASR/分段缓存、EDL 验证；画面分析工作流未实现，不直接管理项目数据库 |
| infra | 可选开发 Compose、PostgreSQL / SQLite 版本化索引基础 SQL；尚未接管项目存储 |

## 数据权威

来源配置仍由 Go settings 保存，既有 trends.json 改由 `internal/trends` 唯一管理，含真实订阅回执、人工校对和审计。`/admin` 为独立懒加载管理页，经现有认证与传输维护资料；App 保留模型密钥配置及工程引用，引用沿用唯一 OperationService/Project Store。没有第二套工程、账户系统或桌面云同步，接口边界见 [ADMINISTRATION.md](ADMINISTRATION.md)。

AI Auto Production Phase A 新增 Go `internal/workflow`，只拥有不可变版本模板、生产任务/步骤、输入输出、审批和日志，JSON 原子持久化于 workspace/production。它只读工程与素材并复用 editor.ProjectEDL，不打开第二个工程 Store，不直接执行内容编辑；模型工具经私有桥接唯一Python Gateway，执行与恢复边界见AI_WORKFLOW.md。新生产页经原会话/传输调用 Go；重启、并发和审核边界见 [AI_WORKFLOW.md](AI_WORKFLOW.md)。SQL/Redis 等仍未接入实际工作流。

当前 Project formatVersion 1 和工程目录仍为已保存数据权威。协议 2.0 是经过校验的标准编辑交换与渲染输入，通过单一 adapter 从 Project 派生、恢复；不能在数据库和 EDL 中分别修改出两套状态。

恢复流程为 EDL 校验 → 当前素材登记匹配 → 在 detached Project 上恢复 → 真实差异与画面 → 用户确认 → 原子写盘 → 发布 live Project。原格式、数据目录、供应商凭据与生成任务保持兼容。

旧 @1 API 与新 `/api/v1` 过渡路由并存。设置的 `settings.json` 改由 Go 单独负责校验、合并、原子保存与发布，TypeScript 仅保留已保存镜像。模型列表、文字和视频供应商 HTTP 请求已移至 Python；桌面 UI 仍调用兼容 API。工程编辑协调仍有存量 TypeScript，尚未完成整体 Go 切换。

Go 编辑迁移读取同一 formatVersion 1，在保存时保留旧工程的剧本、角色、方案等未知字段；通过旧格式内容快照支持撤销重做，导出先派生并校验 EDL 2.0，再通过独立素材登记解析路径。`AUTO_STUDIO_GO_EDITOR=1` 只允许在独立验证工作区开启，避免形成两个同时可编辑的工程权威。桌面侧的素材上传、暂存发布/保存、AI 方案执行及完整兼容验收尚未全部切换，不能把 Go API 成功视作已完成 App 迁移。

## App 的 Go 导出边界

App 保持原有导出入口。现有工程派生 EDL 2.0 后，将任务 ID、EDL 和素材登记提交给 Go `editor.Renderer`；后者复用 `projectFromEDL` 与 `renderDocument`，不打开项目 Store、不读取或写入 project.json，也不保存另一条可编辑时间线。成片和独立 SRT 完成后，由原工程权威记录任务与交付文件。原子编辑、AI 整体批准及无 Token 本地编辑规则保持不变。

任务使用稳定 ID；同 ID 同快照返回原回执，不重新渲染，不同快照拒绝。提交响应丢失只核实/取消该 ID，不自动重放。取消先到时保留取消回执，迟到提交不能开始；已完成先到时保留真实成片。终态回执在当前进程内保留最近 128 条（活跃任务不淘汰），不是持久队列；App 原工程 jobs 仍保存历史。取消与关闭等待 FFmpeg 退出和临时输出清理，无法核实时明确失败。

Go 从工作区推导输出目录，核对 EDL 与登记的素材身份/类型/时长/音频/状态，拒绝外部路径或越界符号链接。不复制源文件去执行编辑，也不改源媒体。Electron 适配层传入包内 FFmpeg/FFprobe 的真实路径。旧 Node `renderProject` 已移除，操作前后静帧/波形/静音等存量迁移工作仍在 TypeScript；全编辑路由切换仍未完成。

## 目标技术栈的落地顺序

媒体导入的 HTTP 字节上传和工程保存仍由原协调器管理；App 将 imports 副本与不可变工程快照交 Go PrepareImport，复用 Inspect / ApplyCommands 完成真实媒体登记、轨道末尾追加和 SRT / 纯文本 WebVTT 解析映射。原 TypeScript 导入业务回退已移除，独立 Go Store.Import 也复用该执行器；生成视频接入等其他路径尚待迁移。Go 只返回草稿/原子记录/警告，不打开第二个可写项目 Store；原 OperationService 暂存确认和 Store 发布仍是唯一写入边界。手动与已批准方案命令通过现有 Go ApplyCommands 返回独立结果/原子记录，字幕转写时间映射和统一样式也在 Go。项目/暂存/方案/任务完整协调尚未切换。

Python ASR 工作流只存可复用分析缓存，不写 Project。唯一 ModelGateway 负责语音供应商协议；每段先核实 Go 当前音频授权，再发送必要 WAV。Go 把真实源时间映射到当前片段，App 继续通过原 OperationService 审阅/确认保存。没有 Token 时本地媒体和样式/烧录无需启动 Python。统一持久任务、逐段 UI 进度/取消/失败恢复面板仍待补齐。

编辑监听用 Web Audio GainNode 保留 0～200% 增益；替换音频与背景音频共用相同时间定位/增益，视频原声在使用替换音频时静音。监听音量/静音不修改 EDL。片段画面淡入仍是画面效果，不冒充音频淡入。实际导出预览和烧录共享 Go ASS 实现，普通 DOM 字幕受预览缩放与浏览器字体度量影响，最终排版以真实 FFmpeg 预览为准。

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

App 的恢复执行和操作前后画面也已接 Go：RestoreHistory/RestoreTimeline 与独立 Go Store 共用实现；Renderer 的 operation 模式复用导出快照登记/路径校验和 FFmpeg 处理，允许空时间线黑场，返回真实 JPEG。Node 只转发请求、保存临时图片及协调暂存发布；原 PreviewStore/OperationService/项目 Store 尚未整体迁走。Go 恢复保留真实远程任务/费用/生成素材/交付记录，未知元信息不丢失；旧 TypeScript 恢复与画面函数仅供迁移兼容构造器/测试，不在 App 回退。
