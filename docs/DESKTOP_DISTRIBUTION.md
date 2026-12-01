# 桌面安装包与 GitHub 分发

README 顶部提供 [macOS Apple Silicon DMG](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-macOS-Apple-Silicon.dmg) 与 [Windows x64 EXE](https://github.com/kyle061/ai-drama-editor/releases/latest/download/AI-Auto-Studio-Windows-x64.exe)；[全部版本](https://github.com/kyle061/ai-drama-editor/releases)保留每批源码 SHA、包内验收报告、安装包摘要及清单。仓库为私有，需登录拥有访问权限的 GitHub 账号，不能匿名下载。

2026-11-19用户确认：当前没有Apple开发者账号，先交付可校验开发版。`desktop-v0.3.0-311d30457ec8`已提供两平台安装包、包内报告、manifest及SHA-256清单；正式Developer ID签名和公证保留为后续事项，不影响本阶段开发版交付，但仍如实保留系统拦截边界。

## 安装

- macOS：下载 DMG，打开并将 AI Auto Studio 拖入 Applications 后启动；当前仅 Apple Silicon（M 系列），不是 Intel / Universal 包。
- Windows：下载 EXE，运行安装向导选择目录；当前仅 x64。
- macOS为完整ad-hoc资源签名的开发包，Windows尚未签名。macOS尚无Developer ID签名与Apple公证，Gatekeeper仍可能阻止启动，Windows也可能显示SmartScreen提示。资源seal通过不等于正式分发信任通过。
- 从Chrome下载若提示“已损坏”，先确认下载的是最新版本并核对SHA-256；旧包曾因打包后未重签导致资源签名无效，新版已经设严格校验门禁。正式签名尚未完成；仅在确认来源和摘要后使用系统设置“隐私与安全性”中提供的“仍要打开”入口（如系统提供）。不全局关闭Gatekeeper、不自动移除隔离标记；如系统不允许打开，需等待Developer ID签名公证版。
- 用户不需要安装 Go、Python、Node.js、本地模型或 GPU。模型服务可稍后配置，无 Key 的本地编辑和导出继续可用。更新前正常关闭应用，保留工程和数据目录。

如需核验，下载同一 Release 的 `SHA256SUMS.txt`，macOS 运行 `shasum -a 256 <安装包>`；Windows PowerShell 运行 `Get-FileHash <安装包> -Algorithm SHA256`，与清单比较。`release-manifest.json` 记录完整源码 SHA、各文件大小和摘要；清单还包含两个包内验收 JSON 的摘要。

桌面 App 每次启动清理可重建的 HTTP 缓存与 JavaScript 编译缓存。工程、导入素材、API Key 与常用设置继续使用原有数据目录。

## 发布流程

复用 `.github/workflows/desktop-windows.yml`，工作流名为 Desktop installers and release；可信 `main` / `codex/protocol-foundation` 分支的相关代码变更自动构建，也可手动触发。纯 README / docs 更新不重建安装包，不重启服务器。

1. Windows runner 原生编译 Go 和 Python worker、构建 NSIS、实际静默安装；macOS 15 ARM runner 原生编译、完整ad-hoc重签、构建 DMG，通过 `hdiutil verify` 并只读挂载；挂载后及包内启动前均运行 `codesign --verify --deep --strict`。
2. 两个平台从各自安装介质启动，使用独立 userData，通过 `verify-desktop-package.mjs` 实际验证无 Key 编辑、字幕、声音渐变、真实 Go MP4、图片与策划/配音/ASR本地协议夹具；已审核分镜组合及编辑器统一AI剪辑/字幕均覆盖预算零发送、预览取消、确认、撤销/重做及烧录MP4。不会读取操作者工程或真实 Key。
3. 发布 job 下载本次运行的两个产物，检查 PASS / 平台架构 / 完整 SHA / EXE 与 DMG 格式、统一AI包内验收和macOS资源seal报告；等待同 SHA 的 `verify.yml` 中 `protocol-and-editor` 完整测试成功。任一失败均不切换下载入口，也不等待服务器重启。
4. `scripts/desktop-release.mjs` 显式选取两个安装包和两个无 Key 报告，生成 `release-manifest.json` 与 `SHA256SUMS.txt`；仅这六个文件上传，不上传原始工程、虚拟环境、日志、凭据或整个 `.tools`。
5. 创建 `desktop-v<版本>-<12位SHA>` 草稿、上传后核对 GitHub 每个资产的字节数 / SHA-256，再一次发布。未发布草稿可重建；已发布版本不覆盖，重新运行保持原资产。网络写入失败不自动重放，先读取远端状态。
6. 同仓库发布 job 串行；通过 GitHub compare 检查祖先关系，较旧 / 分叉构建不替换最新入口。README 的 `releases/latest/download/...` 随成功发布更新；“latest”是开发预览下载入口，不代表稳定版。Release 使用常规发布以支持 GitHub 的 latest 下载路由，标题及正文均明确标记开发预览。

构建 job 只有 contents:read，发布 job 单独拥有 contents:write / actions:read。Actions 临时 artifact 保留 7 天。上传失败时由构建 job 使用同提交、run、attempt 和平台的精确 cache 键交接原安装包与验收报告。发布 job 校验实际收到的四个文件与各构建 job 给出的 SHA-256，再执行原发布门禁。Release 安装包不采用临时产物的过期机制。

## 验证边界

持久剪辑方案新增包内`editorPlanningFixture`门禁：实际任务创建/预算拦截/手动换服务重试、保存回执、预览取消/确认、撤销重做、只读/截断/在途暂停和真实MP4。兼容发布的隔离验收进程显式开启`AUTO_STUDIO_EDITOR_TASKS=1`，报告标记`testEnabled`；该测试开关不代表用户默认入口已启用。重启恢复由App集成测试另验，包内报告`restartVerified:false`如实保留。

`node --test scripts/desktop-release.test.mjs` 覆盖未创建 Git tag 的草稿分页查找/读取失败保留、混合 SHA / 错架构 / 未通过验收拒绝、显式名单、真实摘要、上传缺失 / 额外文件 / 摘要篡改拒绝与安装格式错误。包内报告验证真实进程/API和媒体输出；其中 AI 供应商响应为明确本地夹具，不代表真实图像、ASR 或 TTS 内容质量，也不替代人工原生窗口和物理设备验收。

本轮安装后验收新增editorSubtitlesFixture（ASR1次+规划1次，撤权/预算零发送、整体字幕/裁切预览确认、撤销重做与真实烧录MP4）和batchEditingFixture（基础MEP ops、零模型、版本/代码拒绝与一步撤销）。均须同SHA报告PASS后才能发布，明确模拟供应商不抵扣真实识别质量。
