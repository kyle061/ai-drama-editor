# 验证与工具

```bash
npm ci
npm run protocol:generate
npm run test
npm run test:go
npm run test:python
npm run build
```

Go 需可用工具链（go.mod 规定最低版本），脚本会使用 PATH 或项目 .tools/go。Python 先 `python3 -m venv .venv`，再 `.venv/bin/python -m pip install -r services/ai-service/requirements.txt`。所有本地密钥、工具链、缓存和用户工程均排除 Git。

TypeScript、Go、Python 使用 packages/edl/fixtures/cases.json 的同一组正反例。协议测试覆盖整数/安全范围、NTSC、未知版本、缺失媒体、非法引用、重叠和字幕绑定。TypeScript 额外验证 @1 迁移、EDL 恢复确认及撤销，既有集成测试继续实际执行 FFmpeg。

Go 使用 httptest 验证 health、EDL 校验与请求大小；Python 使用 FastAPI TestClient 验证实际路由。它们不代表真实供应商、数据库或 Docker 验收。

CI 在 .github/workflows/verify.yml，包含类型生成漂移检查、三种语言测试与生产构建；本地通过不能替代远程 CI 成功。

本轮实际结果和界面/桌面验收见 validation.md，未运行的环境必须明确列出。

字幕回归包括真实 FFmpeg 分段/预览/烧录、缓存及授权撤销、Go 源时间到裁切片段映射、原子样式与撤销、ASS/路径转义、解码 PCM 音量比。ASR 集成使用明确标注的本机模拟供应商和真实音频，不等于识别质量验收。Web Audio 用浏览器 OfflineAudioContext 样本验证，不以 Node 模拟 DOM 代替。可额外执行 `node scripts/go.mjs test -race ./internal/editor ./internal/httpapi`。

恢复回归直接调用真实 App → Go HTTP 链路，覆盖 @1/2.0 审阅取消/确认幂等、撤销重做、旧无 profile 快照、远程任务/费用不回滚和损坏栈拒绝。Go operation 预览通过 JPEG 解码检查真实尺寸/黑场，验证缺失媒体与取消清理；这不等于动态代理或原生窗口验收。

## Windows安装包与真实本地编辑

双平台 Release 交付已扩展同一工作流：macOS ARM runner 构建并校验/挂载 DMG，从介质内运行同一验收脚本；两个平台及同 SHA 完整验证均通过后，才发布六个显式文件并切换 README 下载入口。运行 `node --test scripts/desktop-release.test.mjs` 检查发布完整性边界。分发规则见 [DESKTOP_DISTRIBUTION.md](DESKTOP_DISTRIBUTION.md)，以下原始 Windows 记录保留历史验收范围。

`.github/workflows/desktop-windows.yml`在可信代码分支相关变更时独立运行，复用锁定依赖和现有Go/Python构建；不影响服务器发布的权限或接收器。Windows runner先校验共享协议，构建未签名x64 NSIS，在该临时VM静默安装到独立目录，再用`scripts/verify-desktop-package.mjs <installed exe>`验证安装后进程/包内服务。固定PyInstaller6.16.0，运行时仍只有Electron壳、Go业务和Python Gateway；不携带用户Key。

验收创建唯一userData与明确的3秒测试素材，走App上传/OperationPreview确认、字幕、Go原子分割、无Key导出/受保护下载，FFprobe检查实际1920×1080 H.264/AAC/时长、EDL2.0和源文件未改。结果写`.tools/desktop-verification.json`，安装包/结果作为私有Actions artifact保留7天。脚本只终止自身启动的应用进程树。此项是Windows VM实际安装及服务/API验收，不代替Windows人工窗口点击、GPU/专业编码、真实设备质量或签名/SmartScreen/正式分发验收。

同一脚本可在macOS目录包的`Contents/MacOS/AI Auto Studio`运行；已在独立userData实际通过。Windows Actions44260135190已成功执行实际构建、静默安装与该API验收；artifact14407703343保留7天，未签名，Windows人工窗口与真实设备仍待验收。

## 音频淡入淡出

共享协议增加6组新夹具，覆盖真实ticks、0、合计越界、负数、小数ticks及null。Go真实媒体测试分别测量原声、视频替换音频、裁切且延迟的背景音轨；App集成保留原OperationPreview取消/确认/历史/撤销重做/重开及失败批次不落盘。通过FFmpeg解码PCM比较实际首尾和中段RMS，不能仅凭afade参数存在就声称声音生效。

`scripts/verify-desktop-package.mjs`现再为首/尾片段应用500ms渐变，检查EDL整数、实际导出PCM首尾衰减和源文件摘要。已在macOS新目录包通过，最终Windows代码需由其对应Actions实际执行，不复用旧Windows报告证明新功能。播放器AudioParam调度覆盖seek、倍速、暂停与无效果保持；本次CUA连接超时，不代替交互/物理设备验收。
