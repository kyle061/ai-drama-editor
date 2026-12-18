# 派单卡：音乐对接 Go 模块（配乐检索与授权过滤）

> 派发对象：Antigravity 现有会话（或新会话）
> 派发时间：2026-12-04
> 需求来源：工作区里的《产品需求文档（合并增强版）》 第 16 章（FR-M01~M16）
> 技术方案：`/Users/cz/WorkBuddy/2026-12-04-14-27-49/音乐对接技术方案-Go版.md`

---

## 一、任务

实现 ClipForge 的**音乐对接聚合层**：让用户通过 API 拿到音乐资源列表（目录型，非"每月几首"配额），可试听、可按授权/ BPM 筛选、可入轨，并保证**只有可商用授权的曲目能进入成片**。

**硬性技术约束：必须用 Go（Go 1.23+，标准库优先、零第三方依赖），不用 Node.js / TypeScript。**

请先完整读取上面两份文档，再按下列范围与验收标准执行。

## 二、工作范围与优先级

| 优先级 | 范围 | 对应需求 |
|--------|------|----------|
| P0 | 统一聚合层（REST `/api/music/*`）+ Audius 主源搜索/详情/完整流 + **授权 A/B/C/D 判定** + 入轨与导出守卫 + 署名生成 | FR-M01~M05、M09~M12 |
| P1 | 辅助源接入（Deezer/iTunes 元数据预览、LRCLIB 歌词、ccMixter/IA 商用补充）+ 多语种回退 + BPM 卡点数据 | FR-M03、M06~M07、M16 |
| P2 | 缓存与限流、自建音源适配器（默认关闭）、AI 推荐候选 | FR-M08、M13~M14 |
| 二期 | 商用曲库（Epidemic Safelisting）、国内曲库补中文 | FR-M15~M16 |

## 三、验收标准（逐条必须满足）

| # | 编号 | 验收标准（Given/When/Then 摘要） |
|---|------|-----------------------------------|
| 1 | FR-M01 | 点击"从音乐库选择"打开列表；选曲后回到剪辑台进入待入轨状态 |
| 2 | FR-M02 | 搜"lofi"返回含标题/艺人/时长/封面/license/BPM 的列表；某源失败时展示可用源并标注"部分来源不可用" |
| 3 | FR-M03 | Audius 完整流可播放（302→CDN）、可拖进度；Deezer/iTunes 标注"30 秒试听，不可用于成片"且禁止入轨 |
| 4 | FR-M04 | `commercial_only` 下 `All rights reserved` 与 `CC BY-NC*` **不得出现**；BPM 区间过滤生效，无 BPM 标"未知" |
| 5 | FR-M05 | A/B 级可入轨、铺满全片并淡出；C/D 级入轨返回 403 + 换曲提示 |
| 6 | FR-M09 | `license="All rights reserved"` → C；`CC BY-NC*` → C；Audius `CC BY` → B；未知/空 → C（保守）；selfhosted → D |
| 7 | FR-M10 | 入轨写授权快照到 `motion.json`（source/source_id/license/level/snapshot/attribution）；`/verify-export` 复核，C/D 拦截导出 |
| 8 | FR-M11 | A/B 级导出自动生成含曲名/作者/来源/授权的署名；缺署名返回 `missing_attribution` 并阻止导出 |
| 9 | FR-M12 | 字段归一：iTunes `trackTimeMillis=194000` → `duration_sec=194`；各源结构一致 |
| 10 | FR-M13 | 同一关键词二次搜索命中缓存、上游请求不增加；并发不触发 429 |
| 11 | FR-M14 | `enable_selfhosted=false` 时结果无自建曲目；开启需显式确认风险声明；自建曲目强制 D 级禁商用导出 |
| 12 | FR-M07 | 中文/日文/韩文关键词不报错；Audius 中文结果不足时回退 ccMixter/IA |
| 13 | NFR-13 | 单源超时 2s、搜索 P95 ≤ 3s、单源失败不拖累整体 |
| 14 | 通用 | 用依赖注入 + fixtures 写 `go test`，不联网可跑；逐条给出 FR-M 编号对照与验收结果 |

## 四、约束（不可妥协）

- **"API 开放" ≠ "曲目可商用"**：必须逐曲读 `license` 字段。实测 Audius 大量 `All rights reserved` / `CC BY-NC-SA` / `is_downloadable=false`。
- **宁可误拦不可误放**：未知授权一律按 C 处理；C/D 禁止入轨导出。
- **署名是 OML 商用硬条件**：未署名不得导出。
- **"无限次 + 全网版权音乐"不成立**：免费层是"独立音乐人作品 + 署名 + 逐曲授权"。
- 自建逆向接口默认关闭，仅个人/内部，禁止商用导出。
- 二进制不含密钥；仅监听 `127.0.0.1`。

## 五、参考资料

- 完整 PRD（第 16 章 FR-M01~M16）：工作区里的《产品需求文档（合并增强版）》
- 技术方案（类型定义/判定伪代码/REST 契约）：`/Users/cz/WorkBuddy/2026-12-04-14-27-49/音乐对接技术方案-Go版.md`
- 功能需求原稿：`/Users/cz/WorkBuddy/2026-12-04-14-27-49/配音配乐音乐选择功能-需求文档.md`

### 实测可用接口（免 Key）

```bash
curl "https://api.audius.co/v1/tracks/search?query=lofi&app_name=clipforge&limit=20"
curl "https://api.audius.co/v1/tracks/{id}?app_name=clipforge"          # 读 license
curl -I "https://api.audius.co/v1/tracks/{id}/stream?app_name=clipforge" # 302→CDN
curl "https://api.deezer.com/search?q=lofi&limit=20"
curl "https://ccmixter.org/api/query?f=json&tags=instrumental&lic=by"
curl "https://lrclib.net/api/search?q={track}%20{artist}"
```
