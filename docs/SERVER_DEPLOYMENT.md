# 服务器部署

本部署提供现有编辑器的单操作者浏览器入口，复用原 Project、OperationPreview、Go 执行器和 Python Model Gateway。它不是多租户平台，也不替代 Electron 的 macOS / Windows 安装包。未使用未接入业务的 Compose、PostgreSQL 或 Redis 脚手架。

## 运行与访问边界

- 公网仅开放 Go access gateway 的 HTTPS 443。独立登录、Secure / HttpOnly / SameSite 会话、12 小时有效期、登录限流和 Host / Origin 校验保护所有页面、API、媒体和下载。
- 现有协调器继续监听 `127.0.0.1:3789`；Go / Python 子服务只监听动态本机端口。不删除原本机请求检查。网关校验公网来源后才转换内部 Host / Origin，保留 Bearer、媒体 Cookie、Range 与流式上传。
- 网关没有工程 Store、不处理编辑或供应商协议、不保存 AI Token。桌面始终关闭实验性 Go Store。
- 服务以专用非登录账号 `auto-studio` 运行，由 systemd 自动启动；程序只读，数据独立保存到 `/var/lib/ai-auto-studio`，权限 0700。
- Linux 使用系统 FFmpeg / FFprobe 和 Noto CJK 字体。通过 `AUTO_STUDIO_FFMPEG` / `AUTO_STUDIO_FFPROBE` 选择二进制；不设置时桌面仍使用原有随包版本。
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
- `/etc/ai-auto-studio/access.env`：公网来源、用户名、密码摘要及证书路径。
- `/etc/ai-auto-studio/editor.env`：数据目录与媒体 / 后端二进制路径。
- `/etc/ai-auto-studio/credentials.key`：32 字节随机凭据主密钥，root:auto-studio / 0640；安装时只创建一次，后续升级保留。必须与数据目录中的密文一起备份；丢失或更换后不能解密旧凭据。主密钥损坏/权限不安全时拒绝凭据保存，不阻止专业编辑器启动；不能以清空密文处理故障。
- `/etc/ai-auto-studio/tls.crt` / `tls.key`：证书与私钥，服务组只读。

修改密码时，用高熵新密码计算 SHA-256，修改 `access.env` 中的摘要，更新 root 私有访问记录并重启 `ai-auto-studio-access`；已有登录随进程重启失效。退出可向 `/_access/logout` POST，同源且需要登录。API 会话失效时刷新进入登录页面。

## 验收与运维

`smoke.py` 使用本机信任的证书，通过实际 HTTPS 登录，验证未登录不能取得 App Token、专业编辑不依赖 AI Key、真实 FFmpeg 测试视频上传、预览确认分割、撤销重做、EDL 2.0、Go 导出、Cookie 媒体 Range 与成片下载。不会调用或更改已绑定模型。样片及工程明确标记“部署验收（自动生成测试样片）”，不是业务素材。真实供应商质量和 Windows / Electron 原生交互另验收。

```sh
systemctl status ai-auto-studio ai-auto-studio-access
journalctl -u ai-auto-studio -u ai-auto-studio-access --since '10 minutes ago'
ss -lntp
openssl x509 -in /etc/ai-auto-studio/tls.crt -noout -fingerprint -sha256 -dates
```

备份 `/var/lib/ai-auto-studio` 及 `/etc/ai-auto-studio`，备份文件同样按私密凭据保护。更新只替换 release，不覆盖数据。回滚时切回旧 `current`，同步 `editor.env` 后端路径，再重启两个服务。当前仍是单操作者共享工程；不向不可信用户开放账号，不与另一 Go Store 同时编辑相同数据。
