# 多语种音乐库集成方案（面向 AI 自动化剪辑平台）

> 调研日期：2026-12-04
> 目标：为「ClipForge」这类 AI 自动化剪辑平台，设计一套**覆盖多语种、可商用、可程序化调用**的音乐能力方案。
> 前提结论：**不存在单一曲库覆盖所有语种**。任何声称"全语种"的宣传都要拆开看——商业曲库偏器乐/欧美，AI 生成补人声语种，国内曲库补中文。必须分层组合。

---

## 〇、直接给方案（给决策者）

```
三层音乐供给架构
┌─────────────────────────────────────────────────────┐
│ 第 1 层：商业曲库 API（主力，覆盖"配乐"场景）        │
│   Epidemic Sound API  ← 首选（自动配乐 + 转授权 + 白名单）│
│   Soundstripe API     ← 备选（可转售模式）             │
│   覆盖：器乐/氛围/影视配乐为主，按 mood/genre/BPM/vocals 筛选 │
├─────────────────────────────────────────────────────┤
│ 第 2 层：AI 音乐生成 API（补"人声语种"缺口）          │
│   ElevenLabs Music API ← 59 种语言人声，11 种母语级       │
│   覆盖：英语/西语/法语/德语/日语/葡语/意语/芬兰语/希腊语等 │
├─────────────────────────────────────────────────────┤
│ 第 3 层：国内曲库 API（补中文/华语）                  │
│   腾讯云正版曲库直通车 / HIFIVE 音加加 / 曲多多 / Vfine  │
│   覆盖：华语流行、网络热歌、中文音效，合规证书齐全         │
└─────────────────────────────────────────────────────┘
```

**为什么这样分层**：
- 商业曲库强在**授权确定性**（转授权 + Safelisting）和**自动配乐**（拿视频出音乐），但**没有 language 筛选字段**。
- AI 生成强在**语种覆盖**（59 种语言人声）和**按需定制**，但**不是"曲库列表"**（是生成，非检索）。
- 国内曲库强在**中文/华语**和**国内合规**，但其他语种弱。

---

## 一、各家的语种能力（实测/文档确认）

| 来源 | 语种能力 | 筛选方式 | 商用授权 | API 形态 |
|------|---------|---------|---------|---------|
| **Epidemic Sound API** | ❌ **无 language 字段**；仅 mood/genre/BPM/vocals（有人声/无人声） | `GET /v0/tracks/search` 自然语言语义搜索；moods/genres 端点；**Soundtracking API 视频→自动配乐** | Scale 计划含**终端用户转授权 + Safelisting**（YouTube 白名单） | 目录型 + 自动配乐 |
| **Soundstripe API** | 60,000+ 曲目，以欧美独立音乐为主，**无 language 字段** | 搜索/元数据/试听/下载 | API 层预清算，可谈 indemnification + Reseller | 目录型 |
| **Jamendo API / Licensing** | 60 万首（免费层）/ 28.3 万首（商用层），7 万+ 艺术家，**有 `lang[]` 参数按歌词语言筛选（en/fr/it…）**，但中文覆盖未在文档确认 | `tags[]` 曲风 + `lang[]` 歌词语言 + AI 搜索 | 免费层非商用；商用单曲 €29–€1189（按 Online/National/International 分级），无公开 ToB API | 目录型（免费层） |
| **ElevenLabs Music API** | ✅ **59 种语言人声，11 种母语级**（英/葡/意/芬/希等）；官方列英语、西语、德语、日语；Music v2.5 支持说唱 | 文本提示词（风格/情绪/结构/配器/歌词语言） | 与厂牌/出版商合作，付费档商用清晰；starter+ 不含流媒体和 TV/广播/游戏主机 | **生成型**（非目录） |
| **Suno v6** | 多语种演唱（含中文/日语等），质量参差 | 文本提示词 | Pro $10/月起商用；免费档无商用权；**版权诉讼未决，API 转授权不明** | 生成型 |
| **国内曲库** | ✅ 华语流行/网络热歌/中文音效；其他语种弱 | 曲风/场景/情绪 | 授权证书 + 发票 + 国内维权 | 目录型（API/SDK 多为商务洽谈） |

> **关键事实**：Epidemic Sound 虽然是综合最强的商用配乐 API，但它**明确不支持按语言筛选**，只有 `lyrics` 元数据。所以"全语种"不能靠它单独实现。

---

## 二、面向 ClipForge 的功能需求映射

结合之前 PRD 的 FR 编号，音乐能力要落在这几条需求上：

| PRD 需求 | 音乐层 | 实现方式 |
|---------|--------|---------|
| **FR-20 配乐、音效与响度** | 第1层 + 第3层 | 配乐按情绪筛选（沉思/动感/温暖）→ Epidemic Sound mood 端点；音效库 → Epidemic 25 万音效 + Freesound CC0；统一响度 → 本地算法 |
| **FR-14 让 ClipForge 助手处理这个片段**（音乐：避让人声/按节拍切画面） | 第1层 | Soundtracking API 分析视频节奏自动配乐；BPM 字段驱动卡点 |
| **FR-11 方案先行确认** | 全部 | AI 输出方案时列出候选曲目+授权来源，用户确认后才写入工程 |
| **FR-30 线索点与卡点** | 第1层 | BPM + waveform 元数据驱动"按节拍切画面" |
| **FR-19 配音生成** | 第2层（人声） | ElevenLabs 语音 + Music 同一生态 |
| **FR-36 平台发布适配** | 第1层 | Safelisting 覆盖 YouTube/TikTok，导出前自动登记 |
| **新增：多语种配乐** | 第2层 + 第3层 | 按视频口播语种自动选曲/生成对应语种人声 |

---

## 三、数据模型设计（工程内音乐资产追踪）

在 ClipForge 的 `motion.json` 工程结构里增加音乐授权字段：

```json
{
  "soundtrack": {
    "asset_id": "es_track_xxxxx",
    "provider": "epidemic_sound | soundstripe | elevenlabs | jamendo | domestic",
    "source_url": "...",
    "license": {
      "type": "commercial_sublicense | cc_by | cc0 | generated_paid",
      "license_url": "...",
      "safelisted": true,
      "obtained_at": "2026-12-04T15:00:00Z",
      "plan_snapshot": "Scale plan, 2026-12 pricing"
    },
    "metadata": {
      "language": "zh | en | ja | ...",
      "mood": "uplifting",
      "genre": "cinematic",
      "bpm": 120,
      "has_vocals": false
    },
    "adaptation": {
      "in": 3.5, "out": 18.2, "fade_out": 1.5
    }
  }
}
```

**关键设计原则**：
1. **存 ID 不存音频**（Epidemic Sound AUP 要求缓存≤60 分钟，用户明确选中的曲目才长期引用）
2. **授权快照随工程保存**（供应商条款会变，Suno/ElevenLabs 条款只向前适用）
3. **`safelisted` 状态驱动导出**（导出到 YouTube/TikTok 前检查，未登记则提示）
4. **`language` 字段对齐口播语种**（从 FR-17 AI 字幕识别结果读取，自动匹配配乐语种）

---

## 四、自动配乐工作流（与 ClipForge"五步法"集成）

```
01 说出想法 → 系统识别目标语种（中/英/日/韩…）
       ↓
02 整理内容 → AI 字幕识别口播语种 + 情绪分析（FR-17/FR-11）
       ↓
03 ClipForge 开工 → 音乐 Agent 三层选源：
       ├─ 有现成配乐匹配 mood/BPM → Epidemic Sound Soundtracking API（视频→配乐）
       ├─ 需要特定语种人声 → ElevenLabs Music 按语种生成
       └─ 中文/华语流行 → 国内曲库 API 检索
       输出候选曲目 + 授权来源 → 方案确认（FR-11）
       ↓
04 共同修改 → 用户"避让人声/按节拍切画面"→ AI 执行 + 跟随显示（FR-12/14）
       ↓
05 确认交付 → 导出前 Safelisting 登记 + 写授权快照 + 字幕署名（FR-36）
```

---

## 五、语种覆盖能力矩阵（最终回答"全语种"）

| 语种 | 现成配乐（器乐） | 人声歌曲（可商用） | 来源 |
|------|----------------|-------------------|------|
| 中文/普通话 | ✅ 中国风音效（CC0） | ✅ **国内曲库** / ⚠️ ElevenLabs 中文非母语级 | Openverse + 腾讯云/HIFIVE + ElevenLabs |
| 英语 | ✅ | ✅ | Epidemic / Soundstripe / ElevenLabs（母语级） |
| 日语 | ✅ | ✅ | ElevenLabs（官方列明，母语级）/ Jamendo |
| 韩语 | ✅ | ⚠️ 生成质量待验证 | ElevenLabs 59 语种之一 |
| 西班牙语 | ✅ | ✅ | ElevenLabs（母语级）/ Jamendo `lang=es` |
| 法语/德语/意大利语 | ✅ | ✅ | Jamendo `lang` + ElevenLabs |
| 葡萄牙语/芬兰语/希腊语 | ✅ | ✅ | ElevenLabs 母语级 |
| 俄语/阿拉伯语/印地语等 | ✅ 器乐无语种障碍 | ⚠️ ElevenLabs 59 语种覆盖但质量非母语级 | ElevenLabs + Jamendo |

> **要点**：**器乐配乐没有语种问题**（音乐无国界），"全语种"的真正难点是**带人声的歌曲**。这一层只能靠 ElevenLabs 59 语种生成 + Jamendo 多语种曲库 + 国内曲库补中文，三者叠加。

---

## 六、成本与接入路径（分阶段）

| 阶段 | 接入 | 成本 | 目标 |
|------|------|------|------|
| **MVP（0-3 月）** | Openverse（免 Key）+ ccMixter（免 Key）+ ElevenLabs Starter（$6/月） | 近乎零 | 验证自动配乐流程，覆盖英文/日文等主力语种 |
| **商用上线（3-6 月）** | + Epidemic Sound Scale API（商务洽谈） + 腾讯云正版曲库直通车 | 按下载量/合同 + 国内曲库授权费 | 转授权 + Safelisting + 中文商用曲库 |
| **全语种扩展（6 月+）** | + Jamendo Licensing 按语种采购 + Soundstripe Reseller | 单曲 €29 起 / 订阅合作 | 补齐小语种人声歌曲 |

---

## 七、风险与规避

| 风险 | 规避 |
|------|------|
| 供应商无 language 字段，无法按语种精确选曲 | 用口播语种（字幕识别）+ AI 提示词生成来补足，不依赖曲库 language 字段 |
| AI 生成音乐版权状态（Suno 诉讼未决） | 主力用 ElevenLabs（授权数据训练），Suno 仅作备选且标注风险 |
| 免费层不能商用 | 严格区分原型/生产，生产只用 Scale/付费档 |
| 授权条款变更 | 工程内保存 plan_snapshot + obtained_at，条款只向前适用时有据可查 |
| 中文内容合规（国内平台维权） | 国内曲库走腾讯云/曲多多/Vfine，有授权证书 |
| 多源授权管理复杂 | 统一 `license` 数据模型 + 导出前自检（FR-33 出片前自查） |

---

## 八、信息来源

| 来源 | 链接 |
|------|------|
| Epidemic Sound API（筛选字段/自动配乐/授权） | https://developers.epidemicsound.com/ |
| Soundstripe API | https://soundstripe.com/api |
| Jamendo API（lang[] / tags[]） | https://developer.jamendo.com/v3.0/tracks |
| Jamendo Licensing（曲库量/定价） | https://licensing.jamendo.com/en/pricing |
| ElevenLabs Music（59 语种/11 母语级） | https://elevenlabs.io/docs/zh/help-center/product/core-capabilities/music/what-is-eleven-music |
| ElevenLabs Music 条款 | https://elevenlabs.io/music-terms |
| 国内曲库 | 前次调研：腾讯云正版曲库直通车 / HIFIVE 音加加 / 曲多多 / Vfine |
| ClipForge PRD 需求编号 | `ClipForge 完整产品需求文档 PRD.md` |

---

> **合规声明**：本方案为技术与产品架构研究，不构成法律意见。所有商用授权以供应商最新条款和合同为准；上线前请经法务确认。
