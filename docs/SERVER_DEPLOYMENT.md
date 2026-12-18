# 服务器部署

ClipForge 网页版通过 GitHub Actions 发布，macOS 和 Windows 安装包通过 [GitHub Releases](https://github.com/kyle061/ai-drama-editor/releases) 分发。

本部署提供现有编辑器的单操作者浏览器入口，复用原 Project、OperationPreview、Go 执行器和 Python Model Gateway。它不是多租户平台，也不替代 Electron 的 macOS / Windows 安装包。未使用未接入业务的 Compose、PostgreSQL 或 Redis 脚手架。

## 运行与访问边界

- 网页入口由 Go access gateway 提供 HTTPS 443。默认密码模式使用独立登录、Secure / HttpOnly / SameSite 会话、12 小时有效期和登录限流。显式免密码模式直接打开共享工作区。两种模式均检查 Host / Origin。
- 现有协调器继续监听 `127.0.0.1:3789`；Go / Python 子服务只监听动态本机端口。不删除原本机请求检查。网关校验公网来源后才转换内部 Host / Origin，保留 Bearer、媒体 Cookie、Range 与流式上传。
- 网关没有工程 Store、不处理编辑或供应商协议、不保存 AI Token。桌面始终关闭实验性 Go Store。
- 服务以专用非登录账号 `auto-studio` 运行，由 systemd 自动启动；程序只读，数据独立保存到 `/var/lib/ai-auto-studio`，权限 0700。
- Linux 使用系统 FFmpeg / FFprobe 和 Noto CJK 字体。通过 `AUTO_STUDIO_FFMPEG` / `AUTO_STUDIO_FFPROBE` 选择二进制；不设置时桌面仍使用原有随包版本。
- Motion 网页 MP4 需要服务器安装支持 H.264 解码的 Chromium。可在 `editor.env` 通过 `AUTO_STUDIO_CHROMIUM` 指定系统可执行文件。使用非 root 账号和浏览器沙箱，自动发布沿用既有接收器且不会安装系统包。上线验收须实际导入并下载测试成片。
- 浏览器运行不提供 Electron 系统钥匙串。配置 `AUTO_STUDIO_CREDENTIAL_KEY` 后，Go 凭据库将 API Key 以 AES-256-GCM 加密保存于数据目录 `secrets/providers.enc.json`（0600），服务重启可以恢复。主密钥独立于数据与发布包保存；保存失败不会更新进程中的有效凭据。旧版仅内存中的 Key 无法从重启后的进程恢复，首次升级需要在页面重新保存。未绑定 AI 仍可本地导入、编辑与导出。

## 构建与安装

本机构建工具链保持原版本要求，目标为 Linux amd64。运行：

```sh
npm test
npm run test:go
npm run test:python
sh infra/server/package.sh
```

产物为 `.tools/server-release/release.tar.gz`。仅含编译结果、Linux Go 二进制、协议包、Python 服务、锁定依赖与部署文件；不会包含工程媒体、node_modules、macOS 二进制、API Key 或本地工具链。`REVISION` 标记源提交；未提交工作区会明确附加 `+worktree`。

服务器要求 Debian 13 或兼容 Linux，准备 `python3-venv ffmpeg fonts-noto-cjk ca-certificates xz-utils`；将官方 Node 22.22+ 的 Linux amd64 版本校验 SHA-256 后安装到 `/opt/ai-auto-studio/runtime/node`。不依赖系统旧 Node，不改变 SSH 服务。

将归档上传并解压到 `/opt/ai-auto-studio/releases/<release>`，从该目录运行：

```sh
AUTO_STUDIO_DEPLOY_IP=<server-ip> sh infra/server/install.sh
python3 infra/server/smoke.py
```

安装器禁用 npm 生命周期脚本，不安装 Electron GUI 或静态媒体包二进制；在 Linux 原生安装生产依赖与 Python venv。创建独立账号与目录、生成随机登录密码与其 SHA-256 摘要，再原子切换 `current` 软链接。重复部署保留账号与数据；健康检查失败时恢复已有程序软链接与后端路径。本安装器仅针对 IP 部署，已有来源变更须人工迁移。

## 证书与凭据

IP 入口默认生成带 IP SAN 的自签名证书，有效期 365 天。浏览器首次访问会提示证书不受信任；不能宣称为公网受信任证书。通过 SSH 取回证书并核对 SHA-256 指纹后，可在客户端信任它；正式域名接入时应替换为受信任证书。

- `/etc/ai-auto-studio/access.txt`：初始账号与密码，仅 root 可读，不提交仓库，不写入日志。
- `/etc/ai-auto-studio/access.env`：公网来源、访问模式、用户名、密码摘要及证书路径。
- `/etc/ai-auto-studio/editor.env`：数据目录与媒体 / 后端二进制路径。
- `/etc/ai-auto-studio/credentials.key`：32 字节随机凭据主密钥，root:auto-studio / 0640；安装时只创建一次，后续升级保留。必须与数据目录中的密文一起备份；丢失或更换后不能解密旧凭据。主密钥损坏/权限不安全时拒绝凭据保存，不阻止专业编辑器启动；不能以清空密文处理故障。
- `/etc/ai-auto-studio/tls.crt` / `tls.key`：证书与私钥，服务组只读。

修改密码时，用高熵新密码计算 SHA-256，修改 `access.env` 中的摘要，更新 root 私有访问记录并重启 `ai-auto-studio-access`；已有登录随进程重启失效。退出可向 `/_access/logout` POST，同源且需要登录。API 会话失效时刷新进入登录页面。

免密码访问由服务器所有者在 `access.env` 显式配置 `AUTO_STUDIO_ACCESS_MODE=anonymous`，并重启 `ai-auto-studio-access`。启用时，能连接该 HTTPS 地址的访客可以访问同一工程、素材、后台设置和已授权模型功能。原账号记录可用于恢复密码模式。旧 `/_access/login` 链接跳回首页。将配置改为 `password` 或移除该项后重启网关，即恢复网页登录。

已有安装启用前先发布支持两种模式的网关，并经运维 SSH 安装同版 `healthcheck.py` 到 `/usr/local/lib/ai-auto-studio/healthcheck.py`。发布检查按模式验证登录保护或免密码直达。回滚到仅支持密码的旧版本前，先恢复 `password`。

## 验收与运维

### GitHub 自动发布流程

`.github/workflows/verify.yml` 在 `main` 的每次 push（包括纯文档）、PR 及手动运行时检查协议漂移、TypeScript / Go / Python 和部署策略，再构建 Linux amd64 归档。网页发布由 `main` 的 push 或手动运行触发。PR 和其他分支的手动运行只做验证。桌面安装包继续使用独立工作流。

生产部署排队执行。从同一 run 恢复 artifact（保留 7 天）或包含提交、run 和 attempt 的精确 cache 键，与验证 job 的 SHA-256 比对。发送前重新读取 GitHub 当前 `main` 的 SHA。过期运行在 Actions 摘要标明原因并跳过切换。同一提交仍在 `main` 顶端时，可重跑失败的生产作业。成功后通过 HTTPS 校验实际运行的 `release.json` 与本次提交一致。

仓库 Actions 配置：Secret `STUDIO_DEPLOY_SSH_KEY`；Variables `STUDIO_DEPLOY_HOST`、`STUDIO_DEPLOY_KNOWN_HOSTS`。私钥使用 GitHub 公钥加密提交；主机密钥来自已核验 SSH 记录，客户端强制校验。先建立不执行远程命令的SSH控制连接，握手/认证失败仅重试连接最多3次（等待5/10秒），不放宽服务端SSH规则；部署命令只提交一次，提交后断连或状态未知不自动重放，应查真实版本/服务/日志再人工决定。仓库不保存 root 密码、AI Key 或登录凭据。

服务器 `/root/.ssh/authorized_keys` 中仅为这个专用公钥设置 `restrict,command="/usr/bin/python3 /usr/local/lib/ai-auto-studio/deploy.py"`。固定接收器及 `healthcheck.py` 为 root-owned，不从上传包执行安装脚本。只接受 `deploy <40位SHA> <64位归档SHA256>`，stdin 上传归档，拒绝路径穿越、链接、特殊文件、重复路径、超限及不匹配版本。npm 禁用生命周期脚本；npm/pip 以不能读取生产数据和密钥的 `auto-studio-build` 非登录用户安装，随后发布目录归 root。

接收器通过全局文件锁防止并行发布，安装依赖前及切换前检查是否有运行/排队任务；有则失败，待任务结束后在 Actions 重跑。只修改 `current` 和 `editor.env` 的后端路径，重启既有服务。健康检查实际 HTTPS 登录后验证 `release.json` 精确版本、页面、访问保护和加密凭据存储；不调用模型，不创建测试工程。检查工程、settings、加密凭据、主密钥、登录和证书文件摘要；失败恢复上一版本及原环境，绝不回滚用户数据。部署细节位于 `/var/log/ai-auto-studio/<SHA>.log`，日志不输出凭据。

部署策略只由初次运维 SSH 安装；后续修改接收器策略必须显式重新安装固定文件，普通源码发布不能替换 root 接收器。轮换部署 Key 时先安装新受限公钥、更新 Secret 并验证，再移除对应旧公钥；保留原管理员公钥。自动发布不会升级 OS、Node runtime、systemd 单元或 TLS。

本地策略测试：`python3 -m unittest discover -s infra/server/tests -v`。归档 `REVISION` 与 UI `release.json` 使用同一版本。GitHub Actions 打包时要求工作区干净且 HEAD 等于 `GITHUB_SHA`，音乐聚合服务的验证二进制输出到运行器临时目录。本地未提交工作区仍标记为 `+worktree`，只用于本地验证。重跑相同 SHA 创建独立 release。

`smoke.py` 使用本机信任的证书和当前 HTTPS 访问模式，验证应用会话、FFmpeg 测试视频上传、预览确认分割、撤销重做、EDL 2.0、Go 导出、Cookie 媒体 Range 与成片下载。样片及工程标记为“部署验收（自动生成测试样片）”。测试不调用或更改已绑定模型。

```sh
systemctl status ai-auto-studio ai-auto-studio-access
journalctl -u ai-auto-studio -u ai-auto-studio-access --since '10 minutes ago'
ss -lntp
openssl x509 -in /etc/ai-auto-studio/tls.crt -noout -fingerprint -sha256 -dates
```

备份 `/var/lib/ai-auto-studio` 及 `/etc/ai-auto-studio`，备份文件同样按私密凭据保护。更新只替换 release，不覆盖数据。回滚时切回旧 `current`，同步 `editor.env` 后端路径，再重启两个服务。当前仍是单操作者共享工程；不向不可信用户开放账号，不与另一 Go Store 同时编辑相同数据。

### 版本保留历史

2026-11-19运维记录：上线前剩余约0.8GB，持有部署锁后仅移除6个较旧成功GitHub发布中的可重建`node_modules`，恢复约3.34GB可用空间。按部署记录文件mtime保护当前和上一成功发布；全部源码/锁文件、工程、素材、任务和凭据保留。历史依赖如需恢复，须以隔离build用户按对应锁文件重新安装；自动接收器仍不自行清理历史版本。
