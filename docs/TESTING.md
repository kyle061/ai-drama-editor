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
