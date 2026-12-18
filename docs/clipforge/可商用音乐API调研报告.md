# 可商用音乐 API 调研报告（目录列表型 · 无月度配额）

> 调研日期：2026-12-04
> **核心诉求**：调用 API **获取音乐资源列表**（搜索/曲库/元数据/下载链接），而不是「每月给你几首歌」的订阅配额制。
> 结论先行：能满足"免 Key / 无月度配额 / 返回列表 / 可商用"这四个条件的，主要是 **Openverse、ccMixter、Internet Archive、Jamendo（免费层为非商用，商用需付费）**。下面逐一给出**实测结果**。

---

## 〇、先分清两类 API（这是关键）

| 类型 | 代表 | 给你什么 | 计费方式 | 适合你吗 |
|------|------|---------|---------|---------|
| **A. 目录/列表型 API**（你要的） | Openverse、ccMixter、Internet Archive、Jamendo、Freesound、Epidemic Sound API | 搜索结果列表：曲名、作者、时长、BPM、授权、试听/下载 URL | 按 API 请求数限速，或免费；曲库列表本身不按"每月几首"发放 | ✅ **符合** |
| **B. 订阅配额型**（你不要的） | Uppbeat 免费版每月 5 首、ElevenLabs 每天 5 次下载、Suno 每月下载数、Soundstripe Trial 30 天带水印 | 每月固定几首下载额度 | 按月/按次 | ❌ 不符合 |

> 所有"曲库型"服务（Epidemic Sound、Soundstripe、Jamendo）本质上都是 A 类；只有它们的**免费档**才叠加了 B 类的下载配额。Epidemic/Soundstripe 的**生产级 API 是按请求/按合作计费**，不是按月给你几首歌。

---

## 一、实测：可直接调用的目录型音乐 API

### 1.1 Openverse API —— 首选（WordPress 官方，免 Key，可商用过滤）

> 聚合 **Wikimedia + Jamendo + Freesound** 等来源，约 **520 万条音频**，无需注册即可调用。

```bash
# 搜索可商用音乐（无需 API Key）
curl "https://api.openverse.org/v1/audio/?q=ambient%20music&license_type=commercial&page_size=20"
```

**关键特性**：
- ✅ **无需 API Key** 即可调用（匿名限额：约 20 次/分钟、200 次/天；免费注册 OAuth 应用可提高限额）
- ✅ `license_type=commercial` 参数**直接过滤出可商用授权**
- ✅ 返回字段完整：`url`（原始文件直链）、`license` + `license_version`、`creator`、`attribution`（现成署名文本，可直接贴到 credits）、`duration`、`genres`/`tags`、`source`
- ✅ 支持 `license_type=commercial,modification`（同时要求允许改编，剪辑卡点必需）
- ✅ CORS 支持，浏览器前端可直接调用
- ⚠️ 本站实测 Cloudflare 挑战页（本机 IP 被拦），但官方文档与多方第三方验证确认接口正常；如你方网络也被拦，注册免费 OAuth 应用通常可绕过
- ⚠️ ToS 禁止批量抓取/整库下载——适合"按需检索"，不适合离线爬全库

**为什么最适合你**：它把授权过滤做成了查询参数，AI 剪辑产品可以直接"搜索可商用音乐 → 拿到直链 + 署名文本"，这是最省事的合规路径。

### 1.2 ccMixter Query API —— 免 Key、CC 音乐目录（实测成功）

```bash
# 仅商用授权（by / pd），排除 NC
curl "https://ccmixter.org/api/query?f=json&tags=instrumental&limit=20&lic=by"
```

**实测返回**（本机成功）：
```
条数: 3
--- Lost Roamin' | Attribution (3.0)  BPM: 80
   下载: https://ccmixter.org/content/speck/speck_-_Lost_Roamin_1.mp3
--- This Is Our Music - Instrumental | Attribution (3.0)  BPM: 124
--- Roman Song | Attribution (3.0)  BPM: Rubato
```

**关键特性**：
- ✅ **无需 API Key**，官方公开 API，非爬虫
- ✅ 返回字段：`upload_name`、`user_name`、`license_url`/`license_name`、`upload_tags`、`upload_extra.bpm`、**`files[].download_url`（MP3 直链）**
- ✅ `lic=` 参数可按授权过滤：`by`（署名，可商用）、`pd`（公有领域）、`by-sa` 等；**务必排除 `nc`/`ncsa`/`ncnd`**
- ✅ 有 BPM 元数据，适合卡点剪辑
- ⚠️ 约 4.5 万创作者社区，累计上传量中等（相比 Openverse 的 520 万条少很多）
- ⚠️ 授权以 `license_url` 为准，逐条确认；CC BY 需署名

### 1.3 Internet Archive —— 免 Key、超 311 万条音频（实测成功）

```bash
# 搜索开放授权音频
curl "https://archive.org/advancedsearch.php?q=collection:opensource_audio+AND+mediatype:audio&fl[]=identifier&fl[]=licenseurl&rows=50&output=json"

# 取单条文件列表
curl "https://archive.org/metadata/{identifier}"

# 下载
curl "https://archive.org/download/{identifier}/{文件名}"
```

**实测返回**：
```
命中总数: 3,113,339 条音频
musopen 古典乐集合: 34 条
  - Mozart: Marriage of Figaro | licenseurl = CC0 1.0 (公有领域，可商用免署名)
```

**关键特性**：
- ✅ **无需 API Key**，官方 `advancedsearch.php` + `metadata` 接口
- ✅ 海量公有领域 / CC 授权音频（古典乐 musopen 集合里明确有 **CC0** 授权曲目）
- ✅ 三步链路：搜索 → `metadata/{id}` 取文件清单 → `download/{id}/{file}` 直链
- ⚠️ **无 BPM / 情绪 / 时长结构化标签**，选曲效率低，适合"已知曲目"或批量候选
- ⚠️ 质量参差，授权必须逐条看 `licenseurl`（无标签的不要默认当公有领域用）

### 1.4 Jamendo API —— 曲库最大，但免费层限非商用

```bash
curl "https://api.jamendo.com/v3.0/tracks/?client_id=YOUR_ID&format=json&limit=20&search=ambient&include=licenses"
```

- ✅ 约 **50 万首 CC / 免版税曲目**，返回 `stream`、`download` URL、`license_ccurl`、`prourl`、BPM 等
- ✅ `prolicensing` / `probackground` 参数可筛"可商用"曲目
- ✅ 免费开发者层约 **35,000 次请求/月**（请求数配额，非"每月几首歌"）—— 对你够用
- ⚠️ **免费层授权仅限非商用**；商用必须走 Jamendo Licensing 付费，或用 `prourl` 字段筛出商业授权曲目
- ⚠️ 实测：`client_id` 无效会返回明确错误；文档示例返回 `CC BY-NC-ND`（禁商用），**必须按 `license_ccurl` 白名单过滤**

### 1.5 Freesound APIv2 —— 音效为主，有日请求限额

- ✅ `token` 认证，字段含 `license`、`bpm`、`loopable`、`duration`、`previews.preview-hq-mp3`
- ✅ 可按格式筛选：`filter=license:"Creative Commons 0"`（CC0 免署名可商用）
- ⚠️ 限额：**60 请求/分钟、2000 请求/天**（原文件下载 30/分钟、500/天）——这是频率限制，可通过申请提高
- ⚠️ 以短音效/循环片段为主，不是完整配乐曲库

---

## 二、商业级目录 API（曲库质量最高，需商务合作）

这两家也是**目录型 API**（不是每月几首），搜索/元数据/试听/下载都按 API 调用，授权在 API 层完成。区别在于**生产接入要谈合同**：

| 服务 | 曲库 | 列表能力 | 授权 | 计费 | 免费层限制 |
|------|------|---------|------|------|-----------|
| **Epidemic Sound API** | 55,000 曲目 + 250,000 音效 | 语义搜索、以图搜曲、以 Spotify 链接找相似、自动配乐、按视频时长改编 | L1+L2+L3：转授权给终端用户 + Safelisting 白名单（YouTube/TikTok 免误判） | 按下载量 / Enterprise 合同 | Free 层仅供原型（约 25 首下载，无商用许可） |
| **Soundstripe API** | 60,000+ 曲目 | 搜索 / 元数据 / 流式试听 / 下载 | 授权在 API 层预清算，可谈 indemnification 和转售协议 | 按合作模式（含 Reseller） | Trial key 30 天、带水印、无商用许可 |

> 如果你的产品最终要规模化商用、且要"用户导出即合规"，这两家是唯一提供**转授权 + 平台白名单**的正规方案——这是免费 CC 库给不了的。

---

## 三、明确排除（不满足"API 获取列表"）

| 服务 | 为什么排除 |
|------|-----------|
| **Pixabay Music** | ⚠️ 官方 API **只有图片和视频**（`/api/`、`/api/videos/`），**没有音频端点**；音乐只能手动下载；ToS 禁止自动抓取 |
| **Mixkit** | **无公开 API**，页面泄露 mp3 直链但抓取脆弱、ToS 禁止 bot |
| **Free Music Archive** | ⚠️ **旧 API 已下线**（`freemusicarchive.org/api/get/tracks.json` 返回 404），官方因负载撤除 API 并禁止未授权抓取；只剩 2017 研究数据集 |
| **Uppbeat / YouTube 音频库 / Bensound / Incompetech** | 无 API 或仅站内手动下载；Uppbeat 还有每月下载上限 |
| **Musopen** | 官网对脚本 403、下载需账号；公有领域录音可在 Internet Archive 镜像获取 |
| **Suno / Udio** | 生成式 + 订阅配额制，非目录 API；版权状态未决 / 新平台禁止导出 |

---

## 四、三家速选对比表（Openverse / ccMixter / Internet Archive）

| 维度 | **Openverse**（首选） | **ccMixter** | **Internet Archive** |
|------|----------------------|--------------|---------------------|
| 定位 | 聚合搜索（Wikimedia + Jamendo + Freesound） | CC 音乐混音社区 | 开放音频档案库 |
| 曲库规模 | **约 520 万条音频** | 数万首（社区上传，4.5 万创作者） | **311 万+ 条音频** |
| API Key | **不需要** | **不需要** | **不需要** |
| 商用过滤 | `license_type=commercial`（最省事） | `lic=by` / `lic=pd`（务必加） | 无过滤参数，看 `licenseurl` |
| 允许改编过滤 | `license_type=commercial,modification` | 看单曲 `license_url` | 无 |
| 下载直链 | 返回值 `url` | `files[].download_url` | `download/{id}/{file}` |
| 结构化元数据 | `duration` / `genres` / `tags` / `attribution` | **BPM** / tags | **无 BPM / 情绪 / 时长标签** |
| 署名支持 | **返回现成 attribution 文本** | 需自行按 `license_url` 署名 | 需自行按 `licenseurl` 署名 |
| 调用限额 | 匿名约 20 次/分、200 次/天；注册免费 OAuth 更高 | 无明确公开限额 | 无明确公开限额 |
| 本机实测 | ⚠️ Cloudflare 挑战页（官方文档+第三方验证正常） | ✅ 成功返回 MP3 直链 + BPM | ✅ 成功返回 311 万条 |
| 选曲效率 | 高（专为配乐/音效搜索设计） | 中高（有 BPM，适合卡点） | 低（无标签，适合已知曲目） |
| 最适合 | **按需检索可商用配乐** | 卡点剪辑、要 BPM 元数据 | 公有领域古典乐 / 批量候选 |

**怎么挑**：
1. **只想快速找到能商用的配乐** → Openverse。授权过滤是查询参数，还直接给署名文本，接入成本最低。
2. **要做卡点/节奏剪辑、需要 BPM** → ccMixter，务必带 `lic=by`，否则会拿到大量 CC BY-NC。
3. **要公有领域古典乐或已知曲目批量下载** → Internet Archive，认准 `licenseurl` 为 CC0 的条目。

> 三者可叠加使用：Openverse 做主检索，ccMixter 补 BPM 卡点曲，Internet Archive 补 CC0 古典乐。

---

## 五、推荐落地方案

### 方案 A：零成本起步（个人剪辑 / MVP 产品）

```
主源：Openverse API（无需 Key，license_type=commercial 过滤）
  ├─ 搜索 → 返回直链 + 授权 + 署名文本
  └─ 覆盖 Wikimedia / Jamendo / Freesound 的 520 万条音频

备源：ccMixter API（无 Key，BPM 元数据，lic=by 过滤）
  └─ 音乐性更强，适合卡点

音效源：Freesound（CC0 过滤）或 Internet Archive（CC0 古典乐）
```

**合规要点**：
- 查询时必带 `license_type=commercial,modification`（Openverse）或 `lic=by`（ccMixter），从源头排除 NC/ND
- 保存返回的 `attribution` 字段，导出视频时在简介/片尾自动写入署名
- 存 `license_url` + 获取时间到工程文件，授权可追溯

### 方案 B：规模化商用产品（ClipForge 这类）

```
目录/试听层：Epidemic Sound API 或 Soundstripe API（曲库质量 + 授权兜底）
    或离线兜底：Openverse + ccMixter（CC0/CC BY，零成本）
AI 动态配乐：ElevenLabs Music API（付费档商用清晰）
平台发布：Epidemic Safelisting → YouTube/TikTok 白名单
```

---

## 六、避坑清单（针对"目录 API"场景）

- [ ] Pixabay 音乐**没有 API** —— 别再把它当程序化音源（网上很多文章搞错）。
- [ ] FMA 旧 API 已 404 —— 别按过时教程接入。
- [ ] Openverse 匿名限额 200 次/天；商用产品注册免费 OAuth 应用提高额度。
- [ ] Openverse ToS 禁止整库抓取 —— 按需检索，不要爬全库。
- [ ] Jamendo 免费层**非商用** —— 必须 `prolicensing` 或 `license_ccurl` 过滤 + 付费授权。
- [ ] ccMixter 默认结果含大量 `CC BY-NC` —— **不加 `lic=by` 就会拿到禁商用曲目**。
- [ ] Internet Archive 无结构化标签，且 `licenseurl` 缺失时不能默认是公有领域。
- [ ] CC BY / CC BY-SA 必须署名 —— 把 API 返回的 `attribution` 落到导出流程。
- [ ] 商业 API 的 Free/Trial 层都**不能上线商用**（无许可 / 带水印）。
- [ ] 授权以每首曲子的 `license_url` 为准，条款随时变，工程内保存授权快照。

---

## 七、信息来源（含本次实测）

| 来源 | 链接 | 状态 |
|------|------|------|
| Openverse API 文档 | https://api.openverse.org/v1/ | 本机被 CF 拦截，官方文档+第三方验证正常 |
| Openverse 实测说明 | https://www.natecue.com/en/resources/openverse-api-free-sound-effects-ai-video/ | 已核对 |
| ccMixter Query API | https://ccmixter.org/query-api | ✅ 本机实测成功 |
| Internet Archive Advanced Search | https://archive.org/advancedsearch.php | ✅ 本机实测成功（311 万条） |
| Jamendo API | https://developer.jamendo.com/v3.0/tracks | 文档核对 |
| Freesound APIv2 | https://freesound.org/docs/api/overview.html | 文档核对 |
| 音乐源实测汇总 | https://github.com/ilyamk/agentbros/blob/main/design-reference/music-sources.md | 已核对 |
| 免费音乐模块（7 providers） | https://huggingface.co/spaces/pirzm1/video-generator/blob/main/sub-modules/free-music-module/README.md | 已核对 |
| Epidemic Sound API | https://developers.epidemicsound.com/ | 文档核对 |
| Soundstripe API | https://soundstripe.com/api | 文档核对 |

---

> **合规声明**：本报告为基于公开信息与实测的技术调研，不构成法律意见。授权以各音源返回的 `license_url` 与供应商最新条款为准；商用发布前请经法务确认。
