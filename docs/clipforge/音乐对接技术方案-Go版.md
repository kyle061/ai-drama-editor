# 音乐对接技术方案（Go 版）

> 文档性质：面向研发/AI 编码助手的**技术施工说明**，配套《ClipForge 产品需求文档（合并增强版）》第 16 章（FR-M01~M16）使用。
> 技术栈约束：**音乐对接一律使用 Go**（用户指定），不使用 Node.js / TypeScript。
> 版本：v1.0 ｜ 日期：2026-12-04 ｜ 基线：Go 1.23+，标准库优先、零第三方依赖。

---

## 一、结论先行

| 决策项 | 结论 |
|---|---|
| 实现语言 | **Go 1.23+**（`net/http` + goroutine，标准库优先） |
| 交付形态 | 跨平台单二进制，作为 Sidecar 嵌入 ClipForge 桌面端（macOS arm64/Intel、Windows x64） |
| 对外契约 | 统一 REST（`/api/music/*`），剪辑台无需关心上游差异 |
| 主音源 | Audius（免 Key、目录列表、完整音轨、带 BPM） |
| 辅助源 | Deezer / iTunes（元数据+预览）、LRCLIB（歌词）、ccMixter / Internet Archive（CC 商用补充） |
| 合规命门 | **逐曲读取 `license` 字段映射 A/B/C/D 等级，禁商用授权不得入轨/导出** |

> ⚠️ 本方案只描述"怎么对接"，不改变第 16 章的产品结论。任何"无限次 + 全网版权音乐"的承诺都不能写进产品文案（见 16.2、RK-09）。

---

## 二、为什么是 Go

1. **I/O 密集型并发编排**：一次搜索要扇出到 6+ 音乐源，`net/http` + goroutine 天然支持并发、超时与错误隔离，比脚本语言更适合多源聚合。
2. **跨平台单二进制**：交叉编译即可产出 macOS（Apple silicon / Intel）与 Windows x64 二进制，无运行时依赖，契合 NFR-04 双平台与"作为 Sidecar 嵌入桌面端"的部署方式。
3. **静态类型保障授权链**：`license` 字符串映射为强类型 `LicenseLevel`，把 A/B/C/D 判定收敛到一处，降低 RK-09（授权误判，高风险）的实现风险。
4. **契约稳定**：对外只暴露统一 REST，剪辑台用什么语言实现都可调；未来即使替换内部实现也不影响调用方。
5. **资源可控**：常驻内存、连接复用、超时与并发上限都易于量化，符合 NFR-13（搜索 P95 ≤ 3s）。

---

## 三、总体架构

```
┌──────────────────────────────────────────────────────────────┐
│  ClipForge 桌面端（Electron / Tauri，剪辑台 UI）            │
│  ├─ 配乐面板：搜索 / 试听 / 筛选 / 入轨 / 署名展示             │
│  └─ 通过本地 HTTP 调用 http://127.0.0.1:<port>/api/music/*    │
└───────────────────────────┬──────────────────────────────────┘
                            │ REST（JSON）
┌───────────────────────────▼──────────────────────────────────┐
│  音乐聚合层（Go 单二进制 Sidecar）                             │
│  ┌──────────┐ ┌───────────┐ ┌──────────┐ ┌────────────────┐  │
│  │ REST API │→│ 聚合编排器 │→│ 授权过滤 │→│ 缓存 / 限流     │  │
│  └──────────┘ │ (并发扇出) │ │ (A/B/C/D)│ │ (TTL/singleflight)│ │
│               └─────┬─────┘ └──────────┘ └────────────────┘  │
│                     │ Source 接口（依赖注入）                  │
│   ┌──────┬──────┬──────┬────────┬──────────┬──────────────┐    │
│   │Audius│Deezer│iTunes│LRCLIB  │ccMixter  │InternetArchive│   │
│   │ 主源 │元数据│元数据│ 歌词   │ CC商用补 │ CC0/古典补    │    │
│   └──────┴──────┴──────┴────────┴──────────┴──────────────┘    │
│   ＋ 自建音源适配器（默认关闭，FR-M14）                        │
└──────────────────────────────────────────────────────────────┘
                            │ HTTPS
┌───────────────────────────▼──────────────────────────────────┐
│  外部公开 API（均免 Key 或目录型，无"每月几首"配额）           │
└──────────────────────────────────────────────────────────────┘
```

**部署方式**：桌面端启动时拉起 Sidecar（或按需 spawn），监听 `127.0.0.1` 随机端口，仅本地可达；退出时回收进程。凭据（若未来接商用曲库）由桌面端注入环境变量，二进制本身不含密钥（对应 NFR-09）。

---

## 四、模块划分（Go package 结构）

```
music-aggregator/
├── go.mod                         # module music-aggregator, go 1.23
├── cmd/aggregator/main.go         # 入口：装配依赖、启动 HTTP Server、优雅退出
├── internal/
│   ├── model/track.go             # MusicTrack、LicenseLevel、查询参数（强类型）
│   ├── license/license.go         # 授权等级映射（核心，FR-M09）
│   ├── source/
│   │   ├── source.go              # Source 接口 + 统一错误/部分失败声明
│   │   ├── audius.go              # 主源：搜索 / track 详情(license) / stream
│   │   ├── deezer.go              # 元数据 + 30s preview（C 级）
│   │   ├── itunes.go              # 元数据 + 30s preview（C 级，时长 ms→s）
│   │   ├── lrc.go                 # LRCLIB 歌词
│   │   ├── ccmixter.go            # lic=by 商用 CC，带 BPM
│   │   ├── archive.go             # Internet Archive 搜索→metadata→download
│   │   └── selfhosted.go          # 自建音源（默认关闭）
│   ├── cache/cache.go             # TTL 缓存 + singleflight 防击穿（FR-M13）
│   ├── attribution/attribution.go # 署名文本生成（FR-M11）
│   └── aggregator/aggregator.go   # 并发扇出、归一、过滤、排序（FR-M02/M04/M12）
└── test/
    ├── acceptance_test.go         # FR-M01~M16 的 Given/When/Then 验收
    └── fixtures/                  # 各源真实响应样本（脱敏），测试不依赖网络
```

> 测试用 **依赖注入**（Source 接口 + fixtures），`go test ./...` 不访问外网即可验证授权过滤与归一逻辑。

---

## 五、核心数据结构（Go 类型定义）

```go
// LicenseLevel 授权等级（强类型，收敛判定到 license 包）
type LicenseLevel string

const (
    LevelA LicenseLevel = "A" // 可商用：CC BY / BY-SA / BY-ND / OML / CC0 / 商用曲库 → 入轨导出+自动署名
    LevelB LicenseLevel = "B" // 条件可用：Audius 可商用 CC → 入轨前展示授权并需用户确认署名
    LevelC LicenseLevel = "C" // 仅试听：30s preview / All rights reserved / CC BY-NC* → 禁止入轨导出
    LevelD LicenseLevel = "D" // 个人/内部：自建逆向接口 → 默认关闭，禁止商用导出
)

// CanAddToTimeline / CanExport 是唯一入轨与导出判定入口
func (l LicenseLevel) CanAddToTimeline() bool { return l == LevelA || l == LevelB }
func (l LicenseLevel) CanExport() bool        { return l == LevelA || l == LevelB }

// MusicTrack 统一曲目模型（所有源归一到此结构）
type MusicTrack struct {
    ID             string       `json:"id"`
    Source         string       `json:"source"`          // audius|deezer|itunes|ccmixter|archive|selfhosted
    SourceID       string       `json:"source_id"`
    Title          string       `json:"title"`
    Artist         string       `json:"artist"`
    DurationSec    float64      `json:"duration_sec"`    // 统一秒（iTunes 毫秒 ÷1000）
    BPM            float64      `json:"bpm,omitempty"`   // Audius / ccMixter 有
    Genre          string       `json:"genre,omitempty"`
    HasVocal       bool         `json:"has_vocal"`
    Language       string       `json:"language,omitempty"`
    CoverURL       string       `json:"cover_url,omitempty"`
    PreviewURL     string       `json:"preview_url,omitempty"` // C 级：30s
    StreamURL      string       `json:"stream_url,omitempty"`  // A/B 级：完整流
    License        string       `json:"license"`               // 原始值，如 "All rights reserved"
    LicenseLevel   LicenseLevel `json:"license_level"`         // A|B|C|D
    LicenseSnapshot LicenseSnapshot `json:"license_snapshot"`  // 授权留痕（FR-M10）
    Attribution    string       `json:"attribution,omitempty"` // 署名文本（FR-M11）
    CachedAt       string       `json:"cached_at,omitempty"`
}

type LicenseSnapshot struct {
    Raw       string `json:"raw"`        // 上游 license 原值
    SourceURL string `json:"source_url"` // 曲目页/API URL
    CheckedAt string `json:"checked_at"` // RFC3339
    TermsVer  string `json:"terms_ver"`  // OML/API Terms 版本标记
}
```

---

## 六、授权过滤逻辑（关键 · FR-M09）

这是整个方案能否落地的命门。判定收敛到 `license.Classify(raw, source)` 一个函数，输出 `LicenseLevel`。

### 6.1 判定表

| 上游 `license` 原始值（不区分大小写） | 来源 | 判定 | 说明 |
|---|---|---|---|
| `CC0` / `Public Domain` | 任意 | **A** | 免署名可商用 |
| `OML` / `Open Music License` | 任意 | **A** | Audius OML，商用需署名 |
| `CC BY` / `CC BY-SA` / `CC BY-ND` | 商用曲库 / ccMixter / IA | **A** | 可商用需署名 |
| `CC BY` / `CC BY-SA` / `CC BY-ND` | **Audius** | **B** | 可商用但需逐曲展示授权+确认署名 |
| `All rights reserved` | 任意 | **C** | 实测 Audius 大量此类，禁止入轨 |
| `CC BY-NC*` / `CC BY-NC-SA` / `CC BY-NC-ND` | 任意 | **C** | 禁商用，禁止入轨 |
| `None` / 空 / 未知 | 任意 | **C**（保守） | 无授权信息按不可商用处理 |
| 任意 | `selfhosted` | **D** | 逆向接口，禁止商用导出 |

### 6.2 判定伪代码

```go
// Classify 把 (原始授权, 来源) 映射为唯一授权等级。
// 顺序不可调换：先排禁商用，再按来源细分可商用等级。
func Classify(raw, source string) LicenseLevel {
    s := strings.ToLower(strings.TrimSpace(raw))

    // 1) 自建逆向接口 → D（最高优先级拦截）
    if source == "selfhosted" { return LevelD }

    // 2) 禁商用 / 无授权 → C
    if s == "" || s == "none" || strings.Contains(s, "all rights reserved") ||
       strings.Contains(s, "-nc") || strings.Contains(s, "noncommercial") ||
       strings.Contains(s, "non-commercial") {
        return LevelC
    }

    // 3) 明确可商用 → 按来源分 A / B
    commercial := strings.Contains(s, "cc0") || strings.Contains(s, "public domain") ||
                  strings.Contains(s, "oml") || strings.Contains(s, "open music license") ||
                  strings.Contains(s, "cc by") || strings.Contains(s, "creativecommons")
    if !commercial { return LevelC } // 未知一律保守拦截

    if source == "audius" { return LevelB }
    return LevelA
}
```

> **不可妥协原则**：宁可误拦（把可商用曲拦成 C 让用户换曲），不可误放（把 `All rights reserved` 放进成片）。这条直接对应 RK-09 高风险。

### 6.3 实测依据（来自第 16 章）

```
GET /v1/tracks/ZlwB7?app_name=clipforge 实测返回：
  license: "All rights reserved"   is_downloadable: false
批量抽查：大量 All rights reserved，少量 CC BY-NC-SA（禁商用），也有 None。
→ "API 开放" ≠ "曲目可商用"，必须逐曲过滤。
```

---

## 七、REST API 契约（供剪辑台调用）

| 方法 | 路径 | 说明 | 关键参数 |
|---|---|---|---|
| `GET` | `/healthz` | 健康检查 | — |
| `GET` | `/api/music/search` | 目录型搜索，并发聚合多源 | `q`（必填）、`limit`、`bpm_min`、`bpm_max`、`commercial_only=true`、`sources=audius,ccmixter` |
| `GET` | `/api/music/track/{source}/{id}` | 曲目详情（含 license 核验） | 返回归一 MusicTrack + license_level |
| `GET` | `/api/music/stream/{source}/{id}` | 完整流（A/B 级）或预览（C 级标注） | 302 → 上游 CDN；C 级附 `X-License-Warning: preview-only` |
| `GET` | `/api/music/lyrics` | 歌词（LRCLIB） | `track`、`artist`、`synced=true` |
| `POST` | `/api/music/verify-export` | 出片前授权复核（FR-M10/M11） | body: 曲目 ID 列表 → 返回是否全部可导出、缺署名项 |
| `POST` | `/api/music/attribution` | 生成署名文本（FR-M11） | body: 曲目 ID 列表 → 署名文本 |

### 7.1 搜索响应（统一结构）

```json
{
  "query": "lofi",
  "results": [
    {
      "id": "ZlwB7", "source": "audius", "source_id": "ZlwB7",
      "title": "Chill Night", "artist": "Some Artist",
      "duration_sec": 194, "bpm": 99.3, "genre": "Hip-Hop/Rap",
      "cover_url": "https://.../150x150.jpg",
      "stream_url": "https://api.audius.co/v1/tracks/ZlwB7/stream",
      "license": "CC BY", "license_level": "B",
      "attribution": "Chill Night by Some Artist (Audius, CC BY)",
      "can_add_to_timeline": true, "can_export": true
    }
  ],
  "partial_sources": ["itunes: 中文关键词无结果"],
  "cached_at": "2026-12-04T07:48:00Z"
}
```

### 7.2 出片复核响应（导出守卫）

```json
{
  "export_allowed": false,
  "checks": [
    { "id": "ZlwB7", "license_level": "B", "can_export": true },
    { "id": "bad01", "license_level": "C", "can_export": false,
      "reason": "All rights reserved — 禁止入轨/导出，请换曲" },
    { "id": "ZlwB8", "license_level": "A", "can_export": true,
      "missing_attribution": true, "reason": "OML 商用需署名"
    }
  ]
}
```

---

## 八、关键实现要点（对应 FR-M）

| FR | Go 实现要点 |
|---|---|
| FR-M02 目录型搜索 | `Aggregator.Search` 用 `errgroup` 并发扇出各 Source；单源超时 2s、失败不拖累整体；`partial_sources` 记录降级 |
| FR-M03 试听 | `/stream` 端点按 `license_level` 分流：A/B 返回完整流，C 明确标注 `preview-only` 且前端禁入轨 |
| FR-M04 筛选排序 | `commercial_only` 过滤 `level∈{A,B}`；BPM 区间对 `bpm>0` 过滤，无 BPM 标"未知"不误删 |
| FR-M05 入轨守卫 | `LicenseLevel.CanAddToTimeline()` 为唯一判定；C/D 返回 403 + 换曲提示 |
| FR-M06 BPM 卡点 | 暴露 `bpm` 给剪辑台，卡点逻辑在桌面端按 `60000/bpm` 推算重拍（FR-30），无 BPM 返回提示 |
| FR-M07 多语种 | 搜索词做 `url.QueryEscape`；Audius 中文结果不足时补 ccMixter/IA，空结果返回明确提示不报错 |
| FR-M08 AI 推荐 | 聚合层只提供候选（`sort by mood/bpm`）；方案先行与确认在桌面端/AI 侧完成，聚合层不直接入轨 |
| FR-M09 授权核验 | `license.Classify`（第六章），唯一判定入口，全链路复用 |
| FR-M10 授权快照 | 入轨时写 `LicenseSnapshot` 到 `motion.json`；`/verify-export` 复核时以快照为准，不依赖实时网络 |
| FR-M11 署名自动 | `attribution.Build` 按曲名/作者/来源/授权生成；缺署名时 `/verify-export` 返回 `missing_attribution` 阻止导出 |
| FR-M12 字段归一 | 各 Source 适配器内归一，`duration_sec` 统一秒（iTunes `trackTimeMillis/1000`） |
| FR-M13 缓存限流 | `cache` 用 TTL（默认 5min）+ `singleflight`（同词并发合并）；并发上限用带缓冲 channel 限流，返回缓存不触发上游 429 |
| FR-M14 自建源默认关 | 配置开关 `enable_selfhosted=false`；开启需显式确认风险声明；selfhosted 曲目强制 D 级、禁商用导出 |
| FR-M15/M16 二期 | 商用曲库与国内曲库以新 Source 实现接入，A 级无障碍；Epidemic 需 Safelisting 登记 |

---

## 九、非功能与部署

| 项 | 要求 |
|---|---|
| 语言/版本 | Go 1.23+，标准库优先，零第三方依赖（`go.mod` 无 require） |
| 性能 | 单源超时 2s、总搜索 P95 ≤ 3s（NFR-13） |
| 并发 | 并发扇出各源，单源失败隔离；并发请求数上限可配 |
| 缓存 | TTL 5min 可配；重复搜索命中缓存不再请求上游（FR-M13） |
| 部署 | `GOOS=darwin GOARCH=arm64`、`GOOS=darwin GOARCH=amd64`、`GOOS=windows GOARCH=amd64` 三份单二进制 |
| 网络 | 仅监听 `127.0.0.1`，不对外暴露；上游 HTTPS |
| 安全 | 二进制不含密钥；自建源默认关闭；授权快照随工程留存 |
| 测试 | `go test ./...` 依赖注入 + fixtures，不联网；验收用例逐条映射 FR-M |

**交叉编译示例**

```bash
GOOS=darwin  GOARCH=arm64 ./build.sh   # Apple silicon
GOOS=darwin  GOARCH=amd64 ./build.sh   # Intel
GOOS=windows GOARCH=amd64 ./build.sh   # Windows x64
```

---

## 十、验收对照（Given/When/Then，节选）

- **FR-M04 仅可商用**：Given 搜索结果含 `All rights reserved` 曲目，When `commercial_only=true`，Then 该曲目不得出现在响应中。
- **FR-M09 授权映射**：Given license=`All rights reserved`，When `Classify`，Then 返回 `LevelC` 且 `CanAddToTimeline()==false`。
- **FR-M09 禁商用 NC**：Given license=`CC BY-NC-SA`，When `Classify`，Then 返回 `LevelC`。
- **FR-M09 Audius 可商用**：Given license=`CC BY` 且 source=`audius`，When `Classify`，Then 返回 `LevelB`（需确认署名）。
- **FR-M10 导出守卫**：Given 工程含 C 级曲目，When `POST /verify-export`，Then `export_allowed=false` 并给出换曲原因。
- **FR-M11 署名**：Given A 级 OML 曲目，When 导出复核且未署名，Then 返回 `missing_attribution=true` 阻止导出。
- **FR-M12 归一**：Given iTunes `trackTimeMillis=194000`，When 归一，Then `duration_sec=194`。
- **FR-M13 缓存**：Given 同一关键词第二次搜索，When 命中缓存，Then 上游请求计数不增加。
- **FR-M14 自建源**：Given `enable_selfhosted=false`，When 搜索，Then 结果无 selfhosted 曲目。

> 完整 16 条见配套 PRD 第 16.4 节与 `test/acceptance_test.go`（施工时按此实现）。

---

## 十一、合规边界（不可逾越）

1. **"无限次 + 完整版权音乐"法律上不成立**：公开 API 是"独立音乐人作品 + 署名 + 逐曲授权"，不是全网流行歌随便用。
2. **署名是 OML 商用硬条件**：未署名不得导出。
3. **自建逆向接口仅个人/内部**：默认关闭，禁止商用导出，随时可能因平台风控失效。
4. **条款以官网为准**：商用上线前须以 Audius 最新 API Terms / OML 文本及各曲目 `license` 字段为准，并经法务确认（OML 全文 PDF 当前返回 500，见遗留问题）。
5. **中文曲库弱**：Audius 中文多为播客/录音，需 ccMixter/IA 补充或二期接国内曲库（腾讯云正版曲库 / HIFIVE / 曲多多 / Vfine）。

---

## 十二、信息来源

| 来源 | 链接 |
|---|---|
| Audius API | `https://api.audius.co/v1/tracks/search`、`/tracks/{id}/stream`（实测 2026-12-04） |
| Audius 授权 | OML / API Terms（见合并版 PRD 附录 B） |
| Deezer / iTunes / LRCLIB | `https://api.deezer.com` · `https://itunes.apple.com/search` · `https://lrclib.net/api` |
| ccMixter / Internet Archive | `https://ccmixter.org/api/query?lic=by` · `https://archive.org/advancedsearch.php` |
| 配套文档 | 《ClipForge 产品需求文档（合并增强版）》第 16 章（FR-M01~M16） |

---

> **合规声明**：本文档为技术方案研究参考，不构成法律意见。音乐授权以各平台最新条款及曲目实际 `license` 字段为准，商用前请经法务确认。
