# AI Auto Studio 开发验收记录

## 2026-11-17：共享协议基础轮

- 起点 3ca9f3e，工作区干净，基线 TypeScript 34 项通过。本轮保留现有实现，增加协议包和 Go/FastAPI 边界。
- 最终 `npm run test`：5 文件 / 61 项通过，包含同一组 22 个跨语言 EDL 正反例、NTSC 时间映射、@1 迁移、恢复确认与撤销、真实 HTTP/FFmpeg、原子记录一致性、画面失败等待写入结束再清理、相对工作目录渲染。
- `npm run test:go`：edl/httpapi 2 包通过；含共同夹具、编解码、非法序列化、尾随 JSON、Schema 漂移、health 与 200/422/413 路由。
- `npm run test:python`：23 项通过；使用 Python 3.9.6 的隔离环境。Go 使用本地官方工具链 1.27.4 darwin/arm64（go.mod 最低 1.23）。工具链/缓存未提交。
- `npm run build` 通过：独立协议编译、TypeScript strict、Vite、服务端编译。最终 UI JS 448.50kB，CSS 78.85kB（未压缩）；生成脚本前后 SHA256 相同。
- Go 3792、FastAPI 3793 均实际启动；health 200、有效共享 EDL 200/valid:true，无效版本 422。不代表业务数据库、队列或真实模型工作流已接入。
- 独立测试工作区 + 127.0.0.1:3794：创建工程，真实 6 秒验证样片导入预览/确认；3 秒处分割展示 1→2、FFmpeg 原始/预计画面和虚线框，确认保存；撤销预览/确认后回到 1 段。
- 从页面实际下载 2.0 EDL，检查 ticksPerSecond=35280000、2 个片段、没有本机路径。读取文件恢复：取消保持 1 段，确认恢复 2 段。工程 revision=4、4 条确认历史及对应原子记录均实际落盘。
- 无任何 AI Token，从页面启动 EDL 驱动导出。发现相对目录 concat 清单重复拼接问题后修复并加入回归；重新导出成功。FFprobe 实际文件为 H.264、1080×1920、30 fps、AAC 48kHz、6.022 秒。原失败任务保留，不伪装成成功。
- 浏览器计算样式检查：修复剩余 7/8px 标签后，650px 与实际 1000px 布局中可见叶子文字无小于 12px，页面 scrollWidth 等于 clientWidth。弹窗前后画面真实加载，固定确认区可见。
- 当前截图：protocol-preview.jpg（分割与真实画面）、protocol-workspace.jpg（本轮工作区）、protocol-export.jpg（成功导出与保留的前次失败记录）。彩条/正弦音仅为明确标注的测试夹具。
- `npx electron-builder --dir --mac --config.mac.identity=null` 成功，产物为 release/mac-arm64/AI Auto Studio.app。asar 检查包含 @auto-studio/edl/dist 与 Schema；实际启动的进程路径指向本轮产物，加载 app.asar，内置 HTTP 页面和当前构建资源返回 200。
- 原生窗口自动检查持续超时，未能复验原生点击/撤销；不将上述浏览器业务验证记为原生 UI 通过。Windows、Intel Mac、签名公证、真实在线账号均未验收。
- [GitHub Actions 44058498183](https://github.com/kyle061/ai-drama-editor/actions/runs/44058498183)：代码提交 38eb3d7 在 Ubuntu / Node 22 / Go 1.23 / Python 3.12 下，生成漂移检查、三语言测试和生产构建步骤全部成功。Docker 不可用，Compose/容器镜像和数据库/Redis 运行未验收。

## 2026-11-17：确认编辑闭环

- 基线工作区干净（ad9a6c3），既有测试 3 文件 / 21 项通过；未找到旧 AGENTS.md 或 DEVELOPMENT_PLAN.md，本轮依据实际代码补齐。
- 本轮 `npm run test`：4 文件 / 34 项通过。覆盖真实 FFmpeg / HTTP、EDL 前后差异、取消不写盘、错误批次、跨工程 / 过期 / 工程冲突、重复确认（含重开）、磁盘保存失败回滚及重试、保存中到期文件保护、工程设置撤销、字幕时间联动、无 Token 拒绝在线翻译。
- 本地模拟供应商验证翻译经 Gateway 获取协议响应，取消不保存，确认不重复发送请求；这不代表真实账号验收。
- `npm run build`：类型检查、Vite 生产构建与服务端编译通过。
- 独立测试目录 + 127.0.0.1:3791 浏览器实际验证：真实 6 秒样片导入显示预览，确认才入轨；分割取消仍为 1 段、确认后为 2 段；新增字幕经确认保存，修改原文后取消恢复原值。
- EDL 实际下载，解析 schema 为 ai-auto-studio/edl@1，2 个片段 / 1 条字幕；素材摘要不包含本机路径。
- 未配置任何 AI Token，从页面启动 FFmpeg 导出并看到完成。FFprobe 检查实际文件为 H.264、1080×1920、30 fps、AAC，时长 6.022 秒。
- 当前截图：screenshots/workspace.jpg（空工程浏览器窗口）、operation-preview.jpg（分割确认）、export-complete.jpg（实际导出完成）。样片是明确用于验证的彩条和正弦音，不作为产品素材。
- 本轮未重新验收 Electron 原生壳、Windows 或真实在线账号；以下原生测试属于前一基线，不可当成本轮安装包验收。未重新打包的旧 release 目录不能代表当前源码。

## 上一基线：0.3 原生开发预览

验证日期：2026-11-17。环境：macOS、Apple Silicon、Electron 45.3.3。

## 编译与自动化

- `npm run build` 通过：TypeScript、Vite 生产构建、服务端编译。
- `npm run test`：3 个测试文件、21 项通过。覆盖剪辑命令、字幕联动、工程恢复、导入、波形、真实 FFmpeg 导出和本地模拟供应商协议。
- `npx electron-builder --dir --mac --config.mac.identity=null` 通过，生成 arm64 未签名应用目录。

## 界面与实机

- 浏览器实际验证播放、逐帧、1.5 倍速、复制片段、片段属性和导出确认。
- 窄窗口检查：900×700 与 375×812；页面宽度分别为 885 与 360px，未发生横向溢出，窄窗口按区块纵向排列。测试后已清除尺寸覆盖。
- 原生应用打开已保存工程，真实导入 6 秒验证视频，产生缩略图与音频波形。
- 原生全屏进入／退出通过，包含播放器控制条与预览区域。
- 原生应用导出任务完成。ffprobe 检查实际文件为 H.264、1080×1920、AAC 48kHz，时长 6.022 秒。
- 原生应用当时的截图已由本轮浏览器截图替换。

## 尚未验收

- Windows 构建、安装与实机运行。
- 真实在线模型／视频供应商账号、计费和生成质量；自动化中采用本地模拟服务。
- 大型长视频、多种专业编码、长时间压力测试。
- 安装包签名、公证及正式分发。

自动语音转写、剧情理解、实时热点采集、配音与复杂转场尚未接入；具体功能边界以 README 为准。
