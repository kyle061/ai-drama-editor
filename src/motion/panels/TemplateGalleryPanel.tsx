import React, { useRef, useState } from "react";
import { BookmarkPlus, Download, Layers, Sparkles, Upload } from "lucide-react";
import type { MotionTimeline } from "../schema";
import {
  MOTION_TEMPLATES,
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
  const fileInputRef = useRef<HTMLInputElement>(null);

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

      <div className="template-card-list">
        {MOTION_TEMPLATES.map((tpl) => (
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
            <div className="template-tags">
              {tpl.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
            <button
              type="button"
              className="button primary small full"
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
              <Sparkles size={12} /> 一键套用此代码模板
            </button>
          </div>
        ))}
      </div>
    </div>
  );
});
