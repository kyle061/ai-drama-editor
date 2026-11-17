# 当前 REST API 边界

桌面本机服务：默认 127.0.0.1:3789；开发 UI 5173。`/api/v1` 映射到原有 `/api` 处理器，保持会话、主机和跨站验证，不另外拥有工程状态。

- GET /api/session：既有 X-Jingxu-Client: desktop-v1 客户端头初始化本机会话。
- GET /api/v1/bootstrap：工程列表与设置，建立媒体下载 cookie；新增 aiTextTasks（plan/script/translate），含 providerId、providerName、model、ready、code、message，由 Gateway 使用与实际请求一致的配置检查生成，不含凭据，不进行在线请求，不宣称模型能力可用。
- POST /api/v1/projects：创建工程。
- GET /api/v1/projects/:id：已保存工程。
- GET /api/v1/projects/:id/edl：校验后的 EDL 2.0。
- POST /api/v1/projects/:id/restore-edl：EDL 恢复预览。
- POST /api/v1/projects/:id/edit：原子命令预览。
- POST /api/v1/projects/:id/preview-frames：真实前后画面。
- POST /api/v1/projects/:id/confirm-operation：确认预览。
- POST /api/v1/projects/:id/discard-operation：取消。

实际请求仍需原会话 Authorization；媒体/下载 GET 可使用 HttpOnly SameSite cookie。没有新增远程认证、用户管理或云端项目 API。

Go 后端 3792：GET /api/v1/health、POST /api/v1/edl/validate。Python 3793：相同健康/校验路径，并提供 FastAPI /docs 和 /openapi.json。校验体为 EDL 对象，成功 `{valid:true,edl}`，结构/语义错误 422，请求超过 2MB 返回 413。

Go 与 Python 当前不调用模型、不保存第二份工程。其余主控要求接口还未实现，不创建占位成功响应。
