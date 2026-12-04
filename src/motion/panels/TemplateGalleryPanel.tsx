import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BookmarkPlus,
  Download,
  Layers,
  Pause,
  Play,
  Sparkles,
  Square,
  Upload,
} from "lucide-react";
import { validateTimeline, type MotionTimeline } from "../schema";
import { MotionStage } from "../components/MotionStage";
import { Modal } from "../../ui/Modal";
import { PHOTO_STORY_TEMPLATE, type PhotoStoryInput } from "../../shared/photoStory";
import { PhotoStoryComposer } from "./PhotoStoryComposer";
import type { WorkspaceMediaAsset } from "./MediaLibraryPanel";
import {
  MOTION_TEMPLATES,
  inspectTemplateEmptySlots,
  instantiateStyleTemplate,
  instantiateTemplate,
  parseMotionBundle,
  saveTimelineAsTemplate,
  serializeMotionBundle,
  type SavedStyleTemplateSummary,
} from "../../shared/motionTemplates";

type TemplateReview =
  | { kind: "template"; name: string; timeline: MotionTimeline }
  | { kind: "project"; name: string; timeline: MotionTimeline };

export const TemplateGalleryPanel = React.memo(function TemplateGalleryPanel({
  timeline,
  revision,
  onApplyTemplate,
  onImportBundle,
  assets,
  onAssetsAdded,
  onCreatePhotoStory,
}: {
  timeline: MotionTimeline;
  revision: number;
  onApplyTemplate: (nextTimeline: MotionTimeline, templateName: string) => void;
  onImportBundle: (nextTimeline: MotionTimeline) => void;
  assets: WorkspaceMediaAsset[];
  onAssetsAdded: (assets: WorkspaceMediaAsset[]) => void;
  onCreatePhotoStory: (input: PhotoStoryInput) => Promise<void>;
}) {
  const [topic, setTopic] = useState("");
  const [showPhotoStory, setShowPhotoStory] = useState(false);
  const [includeBgm, setIncludeBgm] = useState(false);
  const [importError, setImportError] = useState("");
  const [review, setReview] = useState<TemplateReview | null>(null);
  const [showSaveStyle, setShowSaveStyle] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [savedSummary, setSavedSummary] =
    useState<SavedStyleTemplateSummary | null>(null);
  const [previewTplId, setPreviewTplId] = useState<string | null>(null);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const baseRef = useRef<MotionTimeline | null>(null);
  const hasBgm = timeline.audioTracks.some((clip) => clip.role === "bgm");
  const importGeneration = useRef(0);

  const emptySlots = useMemo(
    () => inspectTemplateEmptySlots(timeline),
    [timeline],
  );

  const previewTimeline = useMemo(() => {
    if (!previewTplId) return null;
    const unlocked = timeline.lockedTracks?.motion
      ? { ...timeline, lockedTracks: { ...timeline.lockedTracks, motion: false } }
      : timeline;
    return instantiateTemplate(unlocked, previewTplId, topic, false);
  }, [previewTplId, timeline, topic]);
  const previewEnd = previewTimeline?.motionTrack.at(-1)?.end ?? 0;

  useEffect(() => {
    if (previewEnd <= 0 || review || !previewPlaying) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setPreviewTimeSec((prev) => {
        const next = prev + dt;
        return next >= previewEnd ? 0 : next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [previewEnd, review, previewPlaying]);

  useEffect(
    () => () => {
      importGeneration.current += 1;
    },
    [],
  );

  const downloadJson = (content: string, fileName: string) => {
    const blob = new Blob([content], {
      type: "application/json;charset=utf-8",
    });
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
    setImportError("");
    try {
      setSavedSummary(saveTimelineAsTemplate(timeline, templateName, revision));
    } catch {
      setSavedSummary(null);
      setImportError("当前工程参数无效，请检查时间线后再保存为模板。");
    }
  };

  const showReview = (next: TemplateReview) => {
    const issue = validateTimeline(next.timeline).issues.find(
      (entry) => entry.severity === "error",
    );
    if (issue) throw new Error(issue.message);
    setImportError("");
    baseRef.current = timeline;
    setReview(next);
  };

  const handleFileChange = async (file?: File) => {
    if (!file) return;
    const generation = ++importGeneration.current;
    setImportError("");
    if (file.size > 2 * 1024 * 1024) {
      setImportError("模板或工程文件须小于 2 MB。");
      return;
    }
    try {
      const parsed = parseMotionBundle(await file.text());
      if (generation !== importGeneration.current) return;
      if (!parsed.ok || !parsed.timeline) {
        throw new Error(
          parsed.error || "请选择本软件导出的模板或工程 JSON 文件。",
        );
      }
      if (parsed.kind === "style") {
        showReview({
          kind: "template",
          name: parsed.timeline.title,
          timeline: instantiateStyleTemplate(
            timeline,
            parsed.timeline,
            includeBgm,
          ),
        });
      } else {
        showReview({
          kind: "project",
          name: parsed.timeline.title,
          timeline: parsed.timeline,
        });
      }
    } catch (error) {
      if (generation === importGeneration.current) {
        setImportError(
          error instanceof Error ? error.message : "读取文件失败。",
        );
      }
    }
  };

  const closeReview = () => {
    baseRef.current = null;
    setReview(null);
  };

  const applyReview = () => {
    if (!review || baseRef.current !== timeline) return;
    if (review.kind === "template") {
      onApplyTemplate(review.timeline, review.name);
    } else {
      onImportBundle(review.timeline);
    }
    setPreviewTplId(null);
    closeReview();
  };

  return (
    <div className="template-gallery-panel">
      <div className="template-header-box">
        <div className="template-topic-field">
          <label>
            <span>模板标题</span>
            <input
              type="text"
              maxLength={40}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder={timeline.title}
            />
          </label>
          <label className="template-bgm-toggle">
            <input
              type="checkbox"
              checked={includeBgm && !hasBgm && !timeline.lockedTracks?.audio}
              disabled={hasBgm || timeline.lockedTracks?.audio}
              onChange={(e) => setIncludeBgm(e.target.checked)}
            />
            <span>
              {hasBgm
                ? "保留当前配乐"
                : timeline.lockedTracks?.audio
                  ? "声音轨已锁定"
                  : "添加模板配乐"}
            </span>
          </label>
        </div>

        <div className="template-bundle-actions">
          <button
            type="button"
            className="button small"
            onClick={() => {
              setSavedSummary(null);
              setShowSaveStyle((open) => !open);
            }}
          >
            <BookmarkPlus size={12} /> 存为可复用模板
          </button>
          <button
            type="button"
            className="button small"
            onClick={handleExportMotionFile}
          >
            <Download size={12} /> 导出时间线 JSON
          </button>
          <button
            type="button"
            className="button small"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={12} /> 导入模板或工程 JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              void handleFileChange(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        {showSaveStyle && (
          <form
            className="template-save-preview template-topic-field"
            onSubmit={(event) => {
              event.preventDefault();
              handleSaveStyleAsTemplate();
            }}
          >
            <label>
              <span>模板名称</span>
              <input
                type="text"
                maxLength={60}
                value={templateName}
                onChange={(event) => {
                  setTemplateName(event.target.value);
                  setSavedSummary(null);
                }}
                placeholder="自定义动效模板"
              />
            </label>
            <div className="row" style={{ gap: 6 }}>
              <button type="submit" className="button small">
                查看模板清单
              </button>
              <button
                type="button"
                className="button subtle small"
                onClick={() => {
                  setShowSaveStyle(false);
                  setSavedSummary(null);
                }}
              >
                取消
              </button>
            </div>
          </form>
        )}
        {showSaveStyle && savedSummary && (
          <div className="template-save-preview">
            <strong>模板清单：{savedSummary.templateName}</strong>
            <ul>
              {savedSummary.includedRules.map((r) => (
                <li key={r}>{r}</li>
              ))}
              {savedSummary.clearedSlots.map((s) => (
                <li key={s}>待替换槽位：{s}</li>
              ))}
              {savedSummary.excludedItems.map((e) => (
                <li key={e}>{e}</li>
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
        {importError && (
          <p className="warning small" role="alert">
            {importError}
          </p>
        )}
      </div>

      {emptySlots.length > 0 && (
        <div className="captions-options-box" style={{ marginBottom: 8 }}>
          <strong style={{ fontSize: 12 }}>
            <AlertCircle
              size={12}
              style={{ verticalAlign: -2, color: "#ffd60a" }}
            />{" "}
            当前工程待填充模板槽位 ({emptySlots.length})
          </strong>
          <ul
            style={{
              margin: "4px 0 0",
              paddingLeft: 16,
              fontSize: 11,
              opacity: 0.88,
            }}
          >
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
                  style={{
                    borderColor: tpl.accentColor,
                    color: tpl.accentColor,
                  }}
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
                <>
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
                    currentTimeSec={Math.min(previewTimeSec, previewEnd)}
                    displayWidth={tpl.aspect === "16:9" ? 220 : 124}
                    displayHeight={tpl.aspect === "16:9" ? 124 : 220}
                    playing={false}
                  />
                </div>
                <div className="row items-center gap-2">
                  <button type="button" className="button subtle small"
                    aria-label={previewPlaying ? "暂停模板预览" : "播放模板预览"}
                    onClick={() => setPreviewPlaying((playing) => !playing)}>
                    {previewPlaying ? <Pause size={13} /> : <Play size={13} />}
                  </button>
                  <input type="range" className="flex-1 min-w-0" aria-label="模板预览位置"
                    min={0} max={previewEnd} step={1 / previewTimeline.fps}
                    value={Math.min(previewTimeSec, previewEnd)}
                    onChange={(event) => {
                      setPreviewPlaying(false);
                      setPreviewTimeSec(Number(event.currentTarget.value));
                    }} />
                </div>
                </>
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
                      setPreviewTimeSec(0);
                      setPreviewPlaying(true);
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
                  disabled={timeline.lockedTracks?.motion}
                  title={
                    timeline.lockedTracks?.motion ? "请先解锁动效轨" : undefined
                  }
                  onClick={() => {
                    try {
                      const next = instantiateTemplate(timeline, tpl.id, topic, includeBgm);
                      const issue = validateTimeline(next).issues.find((entry) => entry.severity === "error");
                      if (issue) throw new Error(issue.message);
                      onApplyTemplate(next, tpl.name);
                      setImportError("");
                      setPreviewTplId(null);
                    } catch (error) {
                      setImportError(
                        error instanceof Error ? error.message : "模板不可用。",
                      );
                    }
                  }}
                >
                  <Sparkles size={12} /> 套用模板
                </button>
              </div>
              {tpl.id === PHOTO_STORY_TEMPLATE && (
                <button
                  type="button"
                  className="button primary small mt-2 w-full"
                  onClick={() => setShowPhotoStory(true)}
                >
                  <Sparkles size={13} /> 五图卡点
                </button>
              )}
            </div>
          );
        })}
      </div>
      {showPhotoStory && (
        <PhotoStoryComposer
          assets={assets}
          initialTitle={topic}
          onAssetsAdded={onAssetsAdded}
          onClose={() => setShowPhotoStory(false)}
          onCreate={async (input) => {
            await onCreatePhotoStory(input);
            setShowPhotoStory(false);
          }}
        />
      )}
      {review && (
        <Modal
          title={review.kind === "template" ? "确认套用模板" : "确认导入工程"}
          onClose={closeReview}
        >
          <p>{review.name}</p>
          {review.kind === "template" ? (
            <>
              <ul>
                <li>
                  画幅 {timeline.width} × {timeline.height} →{" "}
                  {review.timeline.width} × {review.timeline.height}
                </li>
                <li>
                  时长 {timeline.durationSec.toFixed(2)} 秒 →{" "}
                  {review.timeline.durationSec.toFixed(2)} 秒
                </li>
                <li>
                  动效轨 {timeline.motionTrack.length} 段 →{" "}
                  {review.timeline.motionTrack.length} 段，应用模板的配色
                </li>
                <li>
                  保留 {timeline.mediaTrack.length} 段素材、
                  {timeline.subtitleTrack.length} 条字幕和{" "}
                  {timeline.audioTracks.length} 条声音轨
                </li>
                {review.timeline.audioTracks.length >
                  timeline.audioTracks.length && <li>添加模板配乐</li>}
                {(review.timeline.canvasOverlays?.length ?? 0) >
                  (timeline.canvasOverlays?.length ?? 0) && (
                  <li>添加模板图层</li>
                )}
                {timeline.hideMotionLayer && <li>显示动效图层</li>}
              </ul>
              <p>套用后可通过撤销恢复原时间线。</p>
            </>
          ) : (
            <p>
              这个文件包含完整时间线。导入将替换当前时间线，文件中的素材需在本机可用。也可以取消并先导出当前工程。
            </p>
          )}
          {baseRef.current !== timeline && (
            <p className="warning" role="alert">
              原时间线已变化，请重新查看套用方案。
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="button subtle"
              onClick={closeReview}
            >
              取消
            </button>
            <button
              type="button"
              className="button primary"
              disabled={baseRef.current !== timeline}
              onClick={applyReview}
            >
              {review.kind === "template" ? "确认套用" : "替换时间线"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
});
