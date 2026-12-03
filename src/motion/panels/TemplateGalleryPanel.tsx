import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BookmarkPlus,
  Download,
  Layers,
  Play,
  Sparkles,
  Square,
  Upload,
} from "lucide-react";
import type { MotionTimeline } from "../schema";
import { MotionStage } from "../components/MotionStage";
import {
  MOTION_TEMPLATES,
  inspectTemplateEmptySlots,
  instantiateTemplate,
  parseMotionBundle,
  saveTimelineAsTemplate,
  serializeMotionBundle,
  type MotionTemplatePreset,
  type SavedStyleTemplateSummary,
} from "../../shared/motionTemplates";

export const TemplateGalleryPanel = React.memo(function TemplateGalleryPanel({
  timeline,
  revision,
  onApplyTemplate,
  onImportBundle,
}: {
  timeline: MotionTimeline;
  revision: number;
  onApplyTemplate: (nextTimeline: MotionTimeline, template: MotionTemplatePreset) => void;
  onImportBundle: (nextTimeline: MotionTimeline) => void;
}) {
  const [topic, setTopic] = useState("");
  const [includeBgm, setIncludeBgm] = useState(true);
  const [importError, setImportError] = useState("");
  const [savedSummary, setSavedSummary] =
    useState<SavedStyleTemplateSummary | null>(null);
  const [previewTplId, setPreviewTplId] = useState<string | null>(null);
  const [previewTimeSec, setPreviewTimeSec] = useState(1.2);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const emptySlots = useMemo(
    () => inspectTemplateEmptySlots(timeline),
    [timeline],
  );

  const previewTimeline = useMemo(() => {
    if (!previewTplId) return null;
    return instantiateTemplate(timeline, previewTplId, topic || undefined, false);
  }, [previewTplId, topic]);

  useEffect(() => {
    if (!previewTplId || !previewTimeline) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setPreviewTimeSec((prev) => {
        const next = prev + dt;
        return next >= previewTimeline.durationSec ? 0 : next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [previewTplId, previewTimeline]);

  const downloadJson = (content: string, fileName: string) => {
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportMotionFile = () => {
    const content = serializeMotionBundle(timeline, revision);
    const safeName = timeline.title
      .replace(/[^\w\u4e00-\u9fa5-]+/g, "_")
      .slice(0, 40);
    downloadJson(content, `${safeName || "project"}.motion.json`);
  };

  const handleSaveStyleAsTemplate = () => {
    const summary = saveTimelineAsTemplate(
      timeline,
      topic.trim() || `${timeline.title} · 样式模板`,
      revision,
    );
    setSavedSummary(summary);
  };

  const handleFileChange = async (file?: File) => {
    if (!file) return;
    setImportError("");
    const text = await file.text();
    const parsed = parseMotionBundle(text);
    if (!parsed.ok || !parsed.timeline) {
      setImportError(parsed.error || "无效的 .motion 文件");
      return;
    }
    onImportBundle(parsed.timeline);
  };

  return (
    <div className="template-gallery-panel">
      <div className="template-header-box">
        <div className="template-topic-field">
          <label>
            <span>自定义主题 / 爆款标题（自动替换模板文案槽）</span>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="例如：3分钟讲透 AI 视频工作流"
            />
          </label>
          <label className="template-bgm-toggle">
            <input
              type="checkbox"
              checked={includeBgm}
              onChange={(e) => setIncludeBgm(e.target.checked)}
            />
            <span>自动匹配并裁剪对应节奏 BGM</span>
          </label>
        </div>

        <div className="template-bundle-actions">
          <button
            type="button"
            className="button small"
            onClick={handleSaveStyleAsTemplate}
          >
            <BookmarkPlus size={12} /> 存为可复用模板
          </button>
          <button
            type="button"
            className="button small"
            onClick={handleExportMotionFile}
          >
            <Download size={12} /> 导出工程
          </button>
          <button
            type="button"
            className="button small"
            style={{ gridColumn: "1 / -1" }}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={12} /> 导入 .motion 模板或工程
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.motion"
            hidden
            onChange={(e) => {
              void handleFileChange(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        {savedSummary && (
          <div className="template-save-preview">
            <strong>模板清单：{savedSummary.templateName} (v1.0)</strong>
            <ul>
              {savedSummary.includedRules.map((r) => (
                <li key={r}>✓ {r}</li>
              ))}
              {savedSummary.clearedSlots.map((s) => (
                <li key={s}>○ 待替换槽位：{s}</li>
              ))}
              {savedSummary.excludedItems.map((e) => (
                <li key={e}>🛡 {e}</li>
              ))}
            </ul>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="button primary small"
                onClick={() => {
                  downloadJson(
                    savedSummary.bundleJson,
                    `${savedSummary.templateName.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.template.motion.json`,
                  );
                }}
              >
                <Download size={12} /> 下载空白模板文件
              </button>
              <button
                type="button"
                className="button subtle small"
                onClick={() => setSavedSummary(null)}
              >
                关闭
              </button>
            </div>
          </div>
        )}
        {importError && <p className="warning small">{importError}</p>}
      </div>

      {emptySlots.length > 0 && (
        <div className="captions-options-box" style={{ marginBottom: 8 }}>
          <strong style={{ fontSize: 12 }}>
            <AlertCircle size={12} style={{ verticalAlign: -2, color: "#ffd60a" }} /> 当前工程待填充模板槽位 ({emptySlots.length})
          </strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: 16, fontSize: 11, opacity: 0.88 }}>
            {emptySlots.slice(0, 5).map((slot) => (
              <li key={slot.id}>
                <strong>{slot.slotName}</strong>：{slot.hint}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="template-card-list">
        {MOTION_TEMPLATES.map((tpl) => {
          const isPreviewing = previewTplId === tpl.id && previewTimeline;
          return (
            <div key={tpl.id} className="template-card">
              <div className="template-card-top">
                <span
                  className="template-cat-badge"
                  style={{ borderColor: tpl.accentColor, color: tpl.accentColor }}
                >
                  <Layers size={11} /> {tpl.category}
                </span>
                <span className="mono template-meta">
                  {tpl.aspect} · {tpl.durationSec}s
                </span>
              </div>
              <strong>{tpl.name}</strong>
              <p>{tpl.description}</p>
              {isPreviewing && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    margin: "6px 0",
                    borderRadius: 10,
                    overflow: "hidden",
                    border: "1px solid rgba(255,255,255,0.14)",
                    background: "#000",
                  }}
                >
                  <MotionStage
                    timeline={previewTimeline}
                    currentTimeSec={previewTimeSec}
                    displayWidth={tpl.aspect === "16:9" ? 220 : 124}
                    displayHeight={tpl.aspect === "16:9" ? 124 : 220}
                    playing={false}
                  />
                </div>
              )}
              <div className="template-tags">
                {tpl.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="button subtle small"
                  onClick={() => {
                    if (previewTplId === tpl.id) {
                      setPreviewTplId(null);
                    } else {
                      setPreviewTimeSec(0.5);
                      setPreviewTplId(tpl.id);
                    }
                  }}
                >
                  {isPreviewing ? <Square size={11} /> : <Play size={11} />}
                  {isPreviewing ? "停止预览" : "实时预览"}
                </button>
                <button
                  type="button"
                  className="button primary small"
                  style={{ flex: 1 }}
                  onClick={() => {
                    const next = instantiateTemplate(
                      timeline,
                      tpl.id,
                      topic,
                      includeBgm,
                    );
                    onApplyTemplate(next, tpl);
                  }}
                >
                  <Sparkles size={12} /> 套用模板
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
