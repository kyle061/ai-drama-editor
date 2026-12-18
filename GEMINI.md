# GEMINI.md · AI 代码式视频剪辑 Agent 操作规范

本文件约束所有自动化 Agent（包括 Antigravity / Claude / Codex / Gemini CLI）在修改 `public/workspace/timeline.json` 及动效工程时的行为标准。

---

## 1. 核心增量修改原则（Incremental Editing Rules）

1. **只改目标镜头**：接到“修改某段文案、样式或组件”指令时，**仅修改指定的镜头 `id`**，严禁改动无关镜头的 `id`、`start`、`end` 或 `props`。
2. **严禁破坏前后轨道对齐**：
   - 修改某镜头的 `start` 或 `end` 时，必须保证不与前后镜头重叠（`curr.start >= prev.end`）。
   - 如确需调整时长且会挤压后续镜头，必须显式调用 `node scripts/motion_cli.mjs validate --fix` 自动顺延对齐。
3. **改前必快照**：任何写入 `timeline.json` 的脚本或手动编辑前，先运行快照命令留档，确保随时可回滚：
   ```bash
   node scripts/motion_cli.mjs snapshot "修改 shot_xxx 文案前备份"
   ```
4. **改后必校验**：完成修改后必须执行时间轴冲突校验：
   ```bash
   node scripts/motion_cli.mjs validate
   ```

---

## 2. 6 类参数化动效组件规格

| 组件名 (`component`) | 适用场景               | 核心 `props` 参数                                                                                                                               |
| -------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `TitleHook`          | 爆款开场、章节破题     | `title`（主标题）, `highlight`（高亮词）, `subtitle`, `badge`, `fontSize`, `accentColor`, `highlightColor`, `shake`                             |
| `KeyPointCard`       | 概念讲解、核心方法论   | `index`（如 `"01"`）, `title`, `description`, `icon`（`sparkles\|zap\|layers\|cpu\|check\|target`）, `accentColor`                              |
| `DataCounter`        | 数据对比、提效指标     | `headline`, `caption`, `accentColor`, `layout`（`bars\|cards`）, `metrics: [{ label, from, to, unit, prefix, decimals, progress }]`             |
| `SplitCompare`       | 痛点 vs 方案、前后对比 | `headline`, `direction`（`vertical\|horizontal`）, `before: { badge, title, points }`, `after: { badge, title, points }`                        |
| `HighlightQuote`     | 金句强调、观点升华     | `quote`, `speaker`, `keywords: string[]`, `accentColor`, `fontSize`                                                                             |
| `PipOverlay`         | 实拍 / 录屏画中画聚焦  | `title`, `caption`, `mediaSrc`, `mediaType`（`demo\|image\|video`）, `zoomFocus: { x, y, scale }`, `calloutBox: { x, y, width, height, label }` |

---

## 3. 音效挂载约定（`sfx`）

所有音效素材位于 `public/workspace/sfx/*.wav`：

- `whoosh`：开场标题冲击 / 大转场（建议 `offsetMs: 0`）
- `pop`：概念卡片 / 画中画弹出（建议 `offsetMs: 0`–`50`）
- `ding`：数据增长完成 / 核心强调（建议 `offsetMs: 80`）
- `swoosh`：分屏对比切换（建议 `offsetMs: 0`）
- `tap`：金句逐词点亮（建议 `offsetMs: 50`）

---

## 4. 标准工作流命令

```bash
# 1. 生成基础音效文件（WAV）
npm run motion:sfx

# 2. 从字幕/音频生成自动分镜 timeline.json
npm run motion:asr
npm run motion:storyboard

# 3. 校验时间轴冲突（--fix 可自动对齐）
npm run motion:validate

# 4. 查看与回滚工程快照
node scripts/motion_cli.mjs snapshots
node scripts/motion_cli.mjs rollback <snapshotId>

# 5. 无头逐帧截图 + FFmpeg -16 LUFS 合成导出 MP4
npm run motion:frames
npm run motion:render
```
