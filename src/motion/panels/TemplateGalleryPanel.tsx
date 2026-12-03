import React, { useRef, useState } from "react";
import { Download, Layers, Sparkles, Upload } from "lucide-react";
import type { MotionTimeline } from "../schema";
import {
  MOTION_TEMPLATES,
  instantiateTemplate,
  parseMotionBundle,
  serializeMotionBundle,
  type MotionTemplatePreset,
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExportMotionFile = () => {
    const content = serializeMotionBundle(timeline, revision);
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = timeline.title
      .replace(/[^\w\u4e00-\u9fa5-]+/g, "_")
      .slice(0, 40);
    a.href = url;
    a.download = `${safeName || "project"}.motion.json`;
    a.click();
    URL.revokeObjectURL(url);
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
            onClick={handleExportMotionFile}
          >
            <Download size={12} /> 导出 .motion 工程
          </button>
          <button
            type="button"
            className="button small"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={12} /> 导入 .motion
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
