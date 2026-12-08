import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileJson,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Columns2,
  History,
  Wrench,
  Volume2,
} from "lucide-react";
import {
  MIN_CLIP_DURATION_SEC,
  MotionClipSchema,
  SfxNameSchema,
  type AspectFitMode,
  type BeatGrid,
  type MotionClip,
  type MotionTimeline,
  type SfxName,
  type TimelineIssue,
} from "./schema";
import { buildLocalEditPrompt, copyText } from "./clipboard";
import { MOTION_FONT_LABELS } from "./stylePreferences";
import { captionSources } from "./captionGeneration";
import { WordAnchorEditor } from "./panels/WordAnchorEditor";
import { DirectorAgentPanel, type DirectorEditResult, type DirectorStartCommand } from "./panels/DirectorAgentPanel";
import type { DiskProjectEntry } from "./panels/ProjectHome";
import { MEDIA_LIBRARY_DRAG, type WorkspaceMediaAsset } from "./panels/MediaLibraryPanel";
import { QcAuditPanel } from "./panels/QcAuditPanel";
import type {
  MepAuditReceipt,
  MepBatchRequest,
  MepPreviewResult,
} from "../shared/mepProtocol";
import type { TimelineQcReport } from "../shared/motionQc";
import type { SnapshotEntry, TalkingHeadSummary, VersionTarget } from "./versions";
import type { ProjectExportResult, ProjectInspection, RenderProgressPayload } from "./desktopBridge";

type InspectorTab = "chat" | "props" | "validate" | "snapshots" | "json";

function VisualSourceField({ label, src, assets, locked, onChange }: {
  label: string;
  src?: string;
  assets: readonly WorkspaceMediaAsset[];
  locked: boolean;
  onChange: (asset: WorkspaceMediaAsset) => void;
}) {
  const current = assets.find((asset) => asset.src === src);
  const assign = (id: string) => {
    if (locked) return;
    const chosen = assets.find((asset) => asset.id === id);
    if (chosen && chosen.src !== src) onChange(chosen);
  };
  return (
    <label className="motion-field pip-source-field"
      onDragOver={(event) => {
        if (locked || !event.dataTransfer.types.includes(MEDIA_LIBRARY_DRAG.media)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        const id = event.dataTransfer.getData(MEDIA_LIBRARY_DRAG.media);
        if (locked || !id) return;
        event.preventDefault();
        assign(id);
      }}>
      <span>{label}</span>
      {current?.kind === "image" &&
        <img className="h-20 w-full rounded-md object-contain" src={current.src} alt="" draggable={false} />}
      <select aria-label={label} disabled={locked || !assets.length} value={current?.id ?? ""}
        onChange={(event) => assign(event.target.value)}>
        <option value="" disabled>{src ? "当前素材未列出" : "从素材库拖入或选择"}</option>
        {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label>
  );
}

export const MotionInspector = React.memo(function MotionInspector({
  timeline,
  projectId,
  referenceProjects,
  startupCommand,
  onTakeStartupCommand,
  revision = 1,
  selectedClip,
  mediaAssets,
  selectedClipId,
  selectedOverlayId,
  overlayTextEditRequest,
  motionTextEditRequest,
  overlayProperties,
  issues,
  snapshots,
  qcReport,
  mepReceipts = [],
  onSelectClip,
  onSeek,
  onApplyMepBatch,
  onReviewHighlights,
  onMeasuredBeatGrid,
  onInsertIntro,
  onCreateTalkingHead,
  onEditVideoClip,
  onChangeMediaFit,
  onReplaceImage,
  onChangePhotoMotion,
  onGenerateClipCaptions,
  videoClipEdit,
  canFreezeFrame = false,
  onExportTalkingHead,
  onPausePlayback,
  onInspectProject,
  renderProgress,
  onAutoFixQc,
  onRunDeepMediaQc,
  deepQcBusy = false,
  onRollbackReceipt,
  onUndoSingleOp,
  onMarkIntentionalGap,
  onUpdateClip,
  onRememberStyle,
  onAutoAlign,
  onCreateSnapshot,
  onCompareSnapshot,
  versionBusy,
  versionError,
}: {
  timeline: MotionTimeline;
  projectId: string;
  referenceProjects: readonly DiskProjectEntry[];
  startupCommand?: DirectorStartCommand;
  onTakeStartupCommand?: (request: DirectorStartCommand) => boolean;
  revision?: number;
  selectedClip?: MotionClip;
  mediaAssets: readonly WorkspaceMediaAsset[];
  selectedClipId?: string;
  selectedOverlayId?: string;
  overlayTextEditRequest?: { id: string };
  motionTextEditRequest?: { id: string; field: string };
  overlayProperties?: (onDirector: (text: string) => void) => React.ReactNode;
  issues: TimelineIssue[];
  snapshots: SnapshotEntry[];
  qcReport?: TimelineQcReport;
  mepReceipts?: MepAuditReceipt[];
  onSelectClip?: (clipId: string) => void;
  onSeek?: (sec: number) => void;
  onApplyMepBatch?: (batch: MepBatchRequest, preview: MepPreviewResult, sourceTimeline: MotionTimeline, expected?: VersionTarget) => Promise<DirectorEditResult>;
  onReviewHighlights?: (batch: MepBatchRequest, preview: MepPreviewResult, source: MotionTimeline, projectId: string) => void;
  onMeasuredBeatGrid: (grid: BeatGrid, sourceTimeline: MotionTimeline) => void;
  onInsertIntro?: (durationSec?: number) => Promise<number>;
  onCreateTalkingHead?: (assetId?: string) => Promise<TalkingHeadSummary>;
  onEditVideoClip?: (clipId: string, rate?: number) => Promise<void>;
  onChangeMediaFit: (clipId: string, fit?: AspectFitMode) => void;
  onReplaceImage: (clipId: string, asset: WorkspaceMediaAsset) => void;
  onChangePhotoMotion: (clipId: string, motion?: "gallery") => void;
  onGenerateClipCaptions: (sourceId: string) => void;
  videoClipEdit?: "freeze" | "speed" | null;
  canFreezeFrame?: boolean;
  onPausePlayback: () => void;
  onExportTalkingHead?: (target?: VersionTarget) => Promise<ProjectExportResult>;
  onInspectProject?: () => Promise<ProjectInspection>;
  renderProgress?: RenderProgressPayload | null;
  onAutoFixQc?: (selectedFindingIds?: string[]) => void;
  onRunDeepMediaQc?: () => void;
  deepQcBusy?: boolean;
  onRollbackReceipt?: (receiptId: string) => void;
  onUndoSingleOp?: (receiptId: string, opIndex: number, reportError?: (message: string) => void) => Promise<void>;
  onMarkIntentionalGap?: (gapId: string) => void;
  onUpdateClip: (updated: MotionClip, originalId?: string) => void;
  onRememberStyle?: (clip: MotionClip) => void;
  onAutoAlign: () => void;
  onCreateSnapshot: (reason: string) => void;
  onCompareSnapshot: (id: string, at?: number) => void;
  versionBusy: boolean;
  versionError: string;
}) {
  const [tab, setTab] = useState<InspectorTab>(
    onApplyMepBatch ? "chat" : "props",
  );
  const inspectorRef = useRef<HTMLElement>(null);
  const focusedTextRequest = useRef<typeof motionTextEditRequest>();
  useLayoutEffect(() => {
    if (!motionTextEditRequest || motionTextEditRequest === focusedTextRequest.current ||
        motionTextEditRequest.id !== selectedClip?.id || timeline.lockedTracks?.motion) return;
    if (tab !== "props") {
      setTab("props");
      return;
    }
    const field = CSS.escape(motionTextEditRequest.field);
    const input = inspectorRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[data-motion-text-input="${field}"]`,
    );
    if (!input) return;
    focusedTextRequest.current = motionTextEditRequest;
    input.focus({ preventScroll: true });
    input.select();
    input.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [motionTextEditRequest, selectedClip?.id, tab, timeline.lockedTracks?.motion]);
  const [jsonDraft, setJsonDraft] = useState("");
  const [jsonError, setJsonError] = useState("");
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [keywordsDraft, setKeywordsDraft] = useState("");
  const [versionName, setVersionName] = useState("");
  const [directorPrefill, setDirectorPrefill] = useState<{ scope: "clip" | "whole"; text: string }>();
  const selectedAudio = timeline.audioTracks.find(({ id }) => id === selectedClipId);
  const selectedAudioId = selectedAudio?.id;
  useEffect(() => {
    if (selectedAudioId) setTab("props");
  }, [selectedAudioId]);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (selectedClip) {
      setJsonDraft(JSON.stringify(selectedClip, null, 2));
      setJsonError("");
      if (selectedClip.component === "HighlightQuote") {
        setKeywordsDraft(selectedClip.props.keywords.join(", "));
      }
    } else {
      setJsonDraft("");
      setJsonError("");
      setKeywordsDraft("");
    }
  }, [selectedClip]);

  useEffect(() => {
    if (selectedOverlayId || selectedClip?.component === "PipOverlay") setTab("props");
  }, [selectedOverlayId, selectedClip?.component, selectedClip?.id, overlayTextEditRequest]);

  useEffect(() => {
    if (startupCommand) setTab("chat");
  }, [startupCommand]);

  const handleCopy = async (key: string, value: string) => {
    const ok = await copyText(value);
    if (ok) {
      setCopiedKey(key);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedKey((curr) => (curr === key ? "" : curr));
      }, 1800);
    }
  };

  const applyJsonDraft = () => {
    try {
      const parsed = JSON.parse(jsonDraft);
      const result = MotionClipSchema.safeParse(parsed);
      if (!result.success) {
        setJsonError(
          result.error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("；"),
        );
        return;
      }
      setJsonError("");
      onUpdateClip(result.data, selectedClip?.id);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "JSON 解析失败");
    }
  };

  const updateProps = (patch: Record<string, unknown>) => {
    if (!selectedClip) return;
    const candidate = {
      ...selectedClip,
      props: { ...selectedClip.props, ...patch },
    };
    const parsed = MotionClipSchema.safeParse(candidate);
    if (parsed.success) onUpdateClip(parsed.data);
  };

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const selectedMedia = timeline.mediaTrack.find((item) => item.id === selectedClipId);
  const selectedVideo = selectedMedia?.type === "video" ? selectedMedia : undefined;
  const selectedCaptionSource = selectedVideo &&
    !timeline.subtitleTrack.some((cue) => cue.start < selectedVideo.end && cue.end > selectedVideo.start) &&
    captionSources(timeline).find(({ id }) => id === `media:${selectedVideo.id}`);
  const prefillDirector = (scope: "clip" | "whole", text: string) => {
    setDirectorPrefill({ scope, text });
    setTab("chat");
  };

  return (
    <aside ref={inspectorRef} className="inspector-panel motion-inspector" aria-label="AI 助手与属性检查器">
      <div className="panel-tabs apple-right-tabs" role="tablist">
        {onApplyMepBatch && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "chat"}
            onClick={() => {
              if (tab !== "chat") setDirectorPrefill(undefined);
              setTab("chat");
            }}
          >
            AI 助手
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={tab === "props"}
          onClick={() => setTab("props")}
        >
          属性
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "validate"}
          onClick={() => setTab("validate")}
        >
          质检{qcReport && qcReport.findings.length ? ` (${qcReport.findings.length})` : issues.length ? ` (${issues.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "snapshots"}
          onClick={() => setTab("snapshots")}
        >
          版本
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "json"}
          onClick={() => setTab("json")}
        >
          代码
        </button>
      </div>

      <div className="inspector-content motion-inspector-body">
        {tab === "chat" && onApplyMepBatch && onSelectClip && onSeek && (
          <DirectorAgentPanel
            key={projectId}
            projectId={projectId}
            referenceProjects={referenceProjects}
            startupCommand={startupCommand}
            onTakeStartupCommand={onTakeStartupCommand}
            timeline={timeline}
            mediaAssets={mediaAssets}
            revision={revision}
            selectedClipId={selectedClipId ?? selectedClip?.id ?? ""}
            prefill={startupCommand?.whole ? undefined : directorPrefill}
            onSelectClip={onSelectClip}
            onSeek={onSeek}
            onApplyMepBatch={onApplyMepBatch}
            onReviewHighlights={onReviewHighlights}
            onMeasuredBeatGrid={onMeasuredBeatGrid}
            receipts={mepReceipts}
            onCompareSnapshot={onCompareSnapshot}
            onUndoSingleOp={onUndoSingleOp}
            versionBusy={versionBusy}
            onInsertIntro={onInsertIntro}
            onCreateTalkingHead={onCreateTalkingHead}
            onExportTalkingHead={onExportTalkingHead}
            onPausePlayback={onPausePlayback}
            onInspectProject={onInspectProject}
            renderProgress={renderProgress}
          />
        )}
        {tab === "props" &&
          (overlayProperties?.((text) => prefillDirector("clip", text)) ?? (selectedAudio ? (
            <div className="motion-prop-groups">
              <div className="inspector-file">
                <div>
                  <strong>{selectedAudio.label || "音频片段"}</strong>
                  <span>{selectedAudio.start.toFixed(2)}–{selectedAudio.end.toFixed(2)} 秒</span>
                </div>
              </div>
              <section className="property-group">
                <span>音量 {Math.round(selectedAudio.volume * 100)}%</span>
                {selectedAudio.role === "bgm" && onApplyMepBatch && (
                  <>
                    <button type="button" className="button subtle small" disabled={timeline.lockedTracks?.audio}
                      onClick={() => prefillDirector("whole", "降低对白期间的配乐")}>
                      <Sparkles size={13} /> 避让人声
                    </button>
                    <button type="button" className="button subtle small" disabled={selectedAudio.muted || selectedAudio.volume <= 0}
                      onClick={() => prefillDirector("whole", "按音乐节拍切画面")}>
                      <Sparkles size={13} /> 按节拍切画面
                    </button>
                  </>
                )}
              </section>
            </div>
          ) : selectedMedia ? (
            <div className="motion-prop-groups">
              <div className="inspector-file">
                <div>
                  <strong>{selectedMedia.label || (selectedVideo ? "视频片段" : "图片片段")}</strong>
                  <span>{selectedMedia.start.toFixed(2)}–{selectedMedia.end.toFixed(2)} 秒</span>
                </div>
              </div>
              <section className="property-group">
                {selectedMedia.type === "image" && (
                  <>
                    <VisualSourceField label="照片素材" src={selectedMedia.src}
                      assets={mediaAssets.filter((asset) => !asset.missing && asset.kind === "image")}
                      locked={timeline.lockedTracks?.media === true}
                      onChange={(asset) => onReplaceImage(selectedMedia.id, asset)} />
                    <label className="motion-field">
                      <span>照片动效</span>
                      <select aria-label="照片动效" disabled={timeline.lockedTracks?.media}
                        value={selectedMedia.photoMotion ?? ""}
                        onChange={(event) => onChangePhotoMotion(selectedMedia.id, event.target.value === "gallery" ? "gallery" : undefined)}>
                        <option value="">静态</option>
                        <option value="gallery">空间画廊</option>
                      </select>
                    </label>
                  </>
                )}
                <label className="motion-field">
                  <span>画布填充</span>
                  <select aria-label="画布填充" value={selectedMedia.aspectFitMode ?? ""}
                    disabled={Boolean(videoClipEdit) || timeline.lockedTracks?.media}
                    onChange={(event) => onChangeMediaFit(selectedMedia.id, (event.target.value || undefined) as AspectFitMode | undefined)}>
                    <option value="">跟随工程</option>
                    <option value="cover">铺满画布</option>
                    <option value="contain">完整显示</option>
                    <option value="blur">模糊背景</option>
                  </select>
                </label>
                {selectedVideo && onEditVideoClip && (
                  <>
                    <label className="motion-field">
                      <span>片段变速</span>
                      <select aria-label="片段变速" value="" disabled={Boolean(videoClipEdit) || timeline.lockedTracks?.media}
                        title="按当前片段的速度调整，后续时间同步移动"
                        onChange={(event) => {
                          if (event.target.value) void onEditVideoClip(selectedVideo.id, Number(event.target.value));
                        }}>
                        <option value="">{videoClipEdit === "speed" ? "正在变速…" : "选择倍速"}</option>
                        {[0.5, 0.75, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
                      </select>
                    </label>
                    <button type="button" className="button small" disabled={!canFreezeFrame || Boolean(videoClipEdit)}
                      title="用播放头所在帧覆盖整个片段，原声作为独立音轨保留"
                      onClick={() => void onEditVideoClip(selectedVideo.id)}>
                      {videoClipEdit === "freeze" ? "正在定格…" : "定格当前帧"}
                    </button>
                  </>
                )}
                {selectedVideo && onApplyMepBatch && (
                  <>
                    <button type="button" className="button subtle small" disabled={timeline.lockedTracks?.motion}
                      onClick={() => prefillDirector("clip", "给选中片段加标题动画")}>
                      <Sparkles size={13} /> 加标题动画
                    </button>
                    <button type="button" className="button subtle small"
                      onClick={() => prefillDirector("clip", "查找选中片段内的停顿和口误")}>
                      <Sparkles size={13} /> 找停顿和口误
                    </button>
                  </>
                )}
                {selectedCaptionSource && (
                  <button type="button" className="button subtle small" disabled={timeline.lockedTracks?.subtitle}
                    onClick={() => onGenerateClipCaptions(selectedCaptionSource.id)}>
                    <Sparkles size={13} /> 生成字幕
                  </button>
                )}
              </section>
            </div>
          ) : !selectedClip ? (
            <div className="inspector-empty">
              <Sparkles />
              <h3>选中时间线上的动效镜头</h3>
              <p>
                点击时间线中的任意镜头切片，即可实时调整文案、配色、缩放焦点与音效，或一键复制
                JSON 参数。
              </p>
            </div>
          ) : (
            <div className="motion-prop-groups">
              <div className="inspector-file">
                <span className="inspector-file-icon">
                  <Sparkles size={16} />
                </span>
                <div>
                  <strong>{selectedClip.label || selectedClip.id}</strong>
                  <span>
                    {selectedClip.component} ·{" "}
                    {(selectedClip.end - selectedClip.start).toFixed(2)}s
                  </span>
                </div>
              </div>

              <section className="property-group">
                <h3>动效样式</h3>
                <div className="property-grid">
                  <label>
                    字体风格
                    <select value={selectedClip.props.fontFamily ?? ""}
                      disabled={timeline.lockedTracks?.motion}
                      onChange={(event) => updateProps({ fontFamily: event.target.value || undefined })}>
                      <option value="">模板默认</option>
                      {Object.entries(MOTION_FONT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label>
                    动画倍速 <span>x</span>
                    <input key={`${selectedClip.id}-${selectedClip.props.animationSpeed ?? 1}`} type="number"
                      min={0.5} max={2.5} step={0.01} defaultValue={selectedClip.props.animationSpeed ?? 1}
                      disabled={timeline.lockedTracks?.motion}
                      onBlur={(event) => {
                        const value = event.currentTarget.valueAsNumber;
                        if (event.currentTarget.validity.valid && Number.isFinite(value)) {
                          if (value !== (selectedClip.props.animationSpeed ?? 1)) updateProps({ animationSpeed: value });
                        } else event.currentTarget.value = String(selectedClip.props.animationSpeed ?? 1);
                      }}
                    />
                  </label>
                </div>
                {onRememberStyle && (
                  <button type="button" className="button subtle small" onClick={() => onRememberStyle(selectedClip)}>
                    记为工程偏好
                  </button>
                )}
              </section>

              <section className="property-group">
                <h3>镜头时间与标识</h3>
                <label className="motion-field">
                  <span>镜头标题 / 备注</span>
                  <input
                    value={selectedClip.label || ""}
                    onChange={(e) =>
                      onUpdateClip({ ...selectedClip, label: e.target.value })
                    }
                  />
                </label>
                <div className="property-grid">
                  <label>
                    开始 <span>秒</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={selectedClip.start}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (!Number.isFinite(parsed)) return;
                        const start = Number(Math.max(0, parsed).toFixed(3));
                        if (start <= selectedClip.end - MIN_CLIP_DURATION_SEC) {
                          onUpdateClip({ ...selectedClip, start });
                        }
                      }}
                    />
                  </label>
                  <label>
                    结束 <span>秒</span>
                    <input
                      type="number"
                      step={0.1}
                      min={MIN_CLIP_DURATION_SEC}
                      value={selectedClip.end}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (!Number.isFinite(parsed)) return;
                        const end = Number(parsed.toFixed(3));
                        if (end >= selectedClip.start + MIN_CLIP_DURATION_SEC) {
                          onUpdateClip({ ...selectedClip, end });
                        }
                      }}
                    />
                  </label>
                </div>
              </section>

              <section className="property-group">
                <h3>组件参数 · {selectedClip.component}</h3>
                {selectedClip.component === "TitleHook" && (
                  <>
                    <label className="motion-field">
                      <span>主标题</span>
                      <input
                        data-motion-text-input="title"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.title}
                        onChange={(e) =>
                          updateProps({ title: e.target.value || "标题" })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>高亮关键词</span>
                      <input
                        value={selectedClip.props.highlight}
                        onChange={(e) =>
                          updateProps({ highlight: e.target.value })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>副标题</span>
                      <input
                        data-motion-text-input="subtitle"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.subtitle}
                        onChange={(e) =>
                          updateProps({ subtitle: e.target.value })
                        }
                      />
                    </label>
                    <div className="property-grid">
                      <label>
                        字号 <span>px</span>
                        <input
                          type="number"
                          min={24}
                          max={160}
                          value={selectedClip.props.fontSize}
                          onChange={(e) =>
                            updateProps({ fontSize: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label>
                        {selectedClip.props.techLines ? "光点颜色" : "强调色"}
                        <input
                          type="color"
                          value={selectedClip.props.techLines ? selectedClip.props.accentColor : selectedClip.props.highlightColor}
                          onChange={(e) =>
                            updateProps(selectedClip.props.techLines
                              ? { accentColor: e.target.value }
                              : { highlightColor: e.target.value })
                          }
                        />
                      </label>
                    </div>
                  </>
                )}

                {selectedClip.component === "KeyPointCard" && (
                  <>
                    <div className="property-grid">
                      <label>
                        序号
                        <input
                          data-motion-text-input="index"
                          disabled={timeline.lockedTracks?.motion}
                          value={selectedClip.props.index}
                          onChange={(e) =>
                            updateProps({ index: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        强调色
                        <input
                          type="color"
                          value={selectedClip.props.accentColor}
                          onChange={(e) =>
                            updateProps({ accentColor: e.target.value })
                          }
                        />
                      </label>
                    </div>
                    <label className="motion-field">
                      <span>卡片主标题</span>
                      <input
                        data-motion-text-input="title"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.title}
                        onChange={(e) =>
                          updateProps({ title: e.target.value || "要点" })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>说明文案</span>
                      <textarea
                        rows={3}
                        data-motion-text-input="description"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.description}
                        onChange={(e) =>
                          updateProps({ description: e.target.value })
                        }
                      />
                    </label>
                  </>
                )}

                {selectedClip.component === "DataCounter" && (
                  <>
                    <label className="motion-field">
                      <span>数据标题</span>
                      <input
                        data-motion-text-input="headline"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.headline}
                        onChange={(e) =>
                          updateProps({ headline: e.target.value || "数据" })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>副说明</span>
                      <input
                        data-motion-text-input="caption"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.caption}
                        onChange={(e) =>
                          updateProps({ caption: e.target.value })
                        }
                      />
                    </label>
                    {selectedClip.props.metrics.map((m, idx) => (
                      <div key={idx} className="motion-metric-edit">
                        <label className="motion-field">
                          <span>指标 {idx + 1} 名称</span>
                          <input
                            data-motion-text-input={`metric-label-${idx}`}
                            disabled={timeline.lockedTracks?.motion}
                            value={m.label}
                            onChange={(e) => {
                              const metrics = selectedClip.props.metrics.map(
                                (entry, i) =>
                                  i === idx
                                    ? {
                                        ...entry,
                                        label: e.target.value || "指标",
                                      }
                                    : entry,
                              );
                              updateProps({ metrics });
                            }}
                          />
                        </label>
                        <div className="property-grid">
                          <label>
                            目标值
                            <input
                              type="number"
                              step={0.5}
                              value={m.to}
                              onChange={(e) => {
                                const metrics = selectedClip.props.metrics.map(
                                  (entry, i) =>
                                    i === idx
                                      ? { ...entry, to: Number(e.target.value) }
                                      : entry,
                                );
                                updateProps({ metrics });
                              }}
                            />
                          </label>
                          <label>
                            单位
                            <input
                              value={m.unit}
                              onChange={(e) => {
                                const metrics = selectedClip.props.metrics.map(
                                  (entry, i) =>
                                    i === idx
                                      ? { ...entry, unit: e.target.value }
                                      : entry,
                                );
                                updateProps({ metrics });
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {selectedClip.component === "SplitCompare" && (
                  <>
                    <label className="motion-field">
                      <span>对比标题</span>
                      <input
                        data-motion-text-input="headline"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.headline}
                        onChange={(e) =>
                          updateProps({ headline: e.target.value })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>分屏方向</span>
                      <select
                        value={selectedClip.props.direction}
                        onChange={(e) =>
                          updateProps({ direction: e.target.value })
                        }
                      >
                        <option value="vertical">上下分屏（竖屏推荐）</option>
                        <option value="horizontal">左右分屏</option>
                      </select>
                    </label>
                    <label className="motion-field">
                      <span>左侧 / 上方标题</span>
                      <input
                        data-motion-text-input="before-title"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.before.title}
                        onChange={(e) =>
                          updateProps({
                            before: {
                              ...selectedClip.props.before,
                              title: e.target.value || "Before",
                            },
                          })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>右侧 / 下方标题</span>
                      <input
                        data-motion-text-input="after-title"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.after.title}
                        onChange={(e) =>
                          updateProps({
                            after: {
                              ...selectedClip.props.after,
                              title: e.target.value || "After",
                            },
                          })
                        }
                      />
                    </label>
                  </>
                )}

                {selectedClip.component === "HighlightQuote" && (
                  <>
                    <label className="motion-field">
                      <span>金句文本</span>
                      <textarea
                        rows={3}
                        data-motion-text-input="quote"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.quote}
                        onChange={(e) =>
                          updateProps({ quote: e.target.value || "金句" })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>高亮关键词（逗号分隔）</span>
                      <input
                        value={keywordsDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setKeywordsDraft(raw);
                          updateProps({
                            keywords: raw
                              .split(/[,，]/)
                              .map((s) => s.trim())
                              .filter(Boolean),
                          });
                        }}
                      />
                    </label>
                    <label className="motion-field">
                      <span>说话人 / 署名</span>
                      <input
                        data-motion-text-input="speaker"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.speaker}
                        onChange={(e) =>
                          updateProps({ speaker: e.target.value })
                        }
                      />
                    </label>
                    <label className="template-bgm-toggle">
                      <input type="checkbox" checked={selectedClip.props.holdUntilEnd ?? false} disabled={timeline.lockedTracks?.motion}
                        onChange={(event) => updateProps({ holdUntilEnd: event.target.checked })} />
                      <span>文字保留到镜头结束</span>
                    </label>
                  </>
                )}

                {selectedClip.component === "PipOverlay" && (
                  <>
                    <VisualSourceField label="画中画素材" src={selectedClip.props.mediaSrc}
                      assets={mediaAssets.filter((asset) => !asset.missing && (asset.kind === "image" || asset.kind === "video"))}
                      locked={timeline.lockedTracks?.motion === true}
                      onChange={(asset) => updateProps({ mediaSrc: asset.src, mediaType: asset.kind, mediaInSec: undefined })} />
                    <label className="motion-field">
                      <span>画中画标题</span>
                      <input
                        data-motion-text-input="title"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.title}
                        onChange={(e) =>
                          updateProps({ title: e.target.value || "演示" })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>说明文案</span>
                      <input
                        data-motion-text-input="caption"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.caption}
                        onChange={(e) =>
                          updateProps({ caption: e.target.value })
                        }
                      />
                    </label>
                    <div className="property-slider">
                      <span>局部缩放倍数</span>
                      <output>
                        {selectedClip.props.zoomFocus.scale.toFixed(2)}x
                      </output>
                      <input
                        type="range"
                        min={1}
                        max={2.4}
                        step={0.05}
                        value={selectedClip.props.zoomFocus.scale}
                        onChange={(e) =>
                          updateProps({
                            zoomFocus: {
                              ...selectedClip.props.zoomFocus,
                              scale: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </div>
                  </>
                )}

                {selectedClip.component === "TechFlowDiagram" && (
                  <>
                    <label className="motion-field">
                      <span>流程标题</span>
                      <input
                        data-motion-text-input="headline"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.headline}
                        onChange={(e) =>
                          updateProps({
                            headline: e.target.value.slice(0, 50) || "流程",
                          })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>高亮关键词</span>
                      <input
                        value={selectedClip.props.highlightKeyword || ""}
                        placeholder="在标题中高亮显示的词"
                        onChange={(e) =>
                          updateProps({
                            highlightKeyword: e.target.value.slice(0, 24),
                          })
                        }
                      />
                    </label>
                    <label className="motion-field">
                      <span>顶部角标</span>
                      <input
                        data-motion-text-input="badge"
                        disabled={timeline.lockedTracks?.motion}
                        value={selectedClip.props.badge}
                        onChange={(e) =>
                          updateProps({ badge: e.target.value.slice(0, 24) })
                        }
                      />
                    </label>
                    <div className="property-grid">
                      <label>
                        线条样式
                        <select
                          value={selectedClip.props.lineStyle}
                          onChange={(e) =>
                            updateProps({
                              lineStyle:
                                e.target.value === "bezier"
                                  ? "bezier"
                                  : "circuit",
                            })
                          }
                        >
                          <option value="circuit">电路折线 (circuit)</option>
                          <option value="bezier">柔光曲线 (bezier)</option>
                        </select>
                      </label>
                    </div>
                    <div className="property-grid">
                      <label>
                        线宽 <span>px</span>
                        <input
                          type="number"
                          min={1.5}
                          max={6}
                          step={0.5}
                          value={selectedClip.props.strokeWidth ?? 3}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updateProps({
                                strokeWidth: Math.max(1.5, Math.min(6, v)),
                              });
                            }
                          }}
                        />
                      </label>
                    </div>
                    <div className="property-grid">
                      <label>
                        主强调色
                        <input
                          type="color"
                          value={selectedClip.props.accentColor}
                          onChange={(e) =>
                            updateProps({ accentColor: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        流光辅助色
                        <input
                          type="color"
                          value={selectedClip.props.glowColor}
                          onChange={(e) =>
                            updateProps({ glowColor: e.target.value })
                          }
                        />
                      </label>
                    </div>
                    <div className="row wrap" style={{ gap: 10 }}>
                      <label className="template-bgm-toggle">
                        <input
                          type="checkbox"
                          checked={selectedClip.props.showGrid}
                          onChange={(e) =>
                            updateProps({ showGrid: e.target.checked })
                          }
                        />
                        <span>网格</span>
                      </label>
                      <label className="template-bgm-toggle">
                        <input
                          type="checkbox"
                          checked={selectedClip.props.showCornerMarks !== false}
                          onChange={(e) =>
                            updateProps({ showCornerMarks: e.target.checked })
                          }
                        />
                        <span>角标框</span>
                      </label>
                      <label className="template-bgm-toggle">
                        <input
                          type="checkbox"
                          checked={selectedClip.props.showPulses !== false}
                          onChange={(e) =>
                            updateProps({ showPulses: e.target.checked })
                          }
                        />
                        <span>脉冲光点</span>
                      </label>
                    </div>
                    {selectedClip.props.nodes.map((node, idx) => (
                      <div key={node.id} className="motion-field">
                        <span>节点 {node.step} 标题与说明</span>
                        <input
                          data-motion-text-input={`node-title-${node.id}`}
                          disabled={timeline.lockedTracks?.motion}
                          value={node.title}
                          onChange={(e) => {
                            const nextNodes = selectedClip.props.nodes.map(
                              (n, nIdx) =>
                                nIdx === idx
                                  ? {
                                      ...n,
                                      title: e.target.value.slice(0, 32) || "节点",
                                    }
                                  : n,
                            );
                            updateProps({ nodes: nextNodes });
                          }}
                        />
                        <input
                          data-motion-text-input={`node-subtitle-${node.id}`}
                          disabled={timeline.lockedTracks?.motion}
                          value={node.subtitle}
                          placeholder="节点说明"
                          onChange={(e) => {
                            const nextNodes = selectedClip.props.nodes.map(
                              (n, nIdx) =>
                                nIdx === idx
                                  ? {
                                      ...n,
                                      subtitle: e.target.value.slice(0, 64),
                                    }
                                  : n,
                            );
                            updateProps({ nodes: nextNodes });
                          }}
                        />
                      </div>
                    ))}
                  </>
                )}
              </section>

              <section className="property-group">
                <h3>
                  <Volume2 size={14} /> 转场音效挂载
                </h3>
                <div className="property-grid">
                  <label>
                    音效
                    <select
                      value={selectedClip.sfx?.name || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          onUpdateClip({ ...selectedClip, sfx: undefined });
                        } else {
                          const name = SfxNameSchema.parse(val) as SfxName;
                          onUpdateClip({
                            ...selectedClip,
                            sfx: {
                              name,
                              offsetMs: selectedClip.sfx?.offsetMs ?? 0,
                              volume: selectedClip.sfx?.volume ?? 0.85,
                            },
                          });
                        }
                      }}
                    >
                      <option value="">无音效</option>
                      <option value="whoosh">whoosh（转场滑入）</option>
                      <option value="pop">pop（卡片弹出）</option>
                      <option value="ding">ding（数据强调）</option>
                      <option value="swoosh">swoosh（分屏切换）</option>
                      <option value="tap">tap（轻量点击）</option>
                    </select>
                  </label>
                  <label>
                    偏移 <span>ms</span>
                    <input
                      type="number"
                      step={10}
                      value={selectedClip.sfx?.offsetMs ?? 0}
                      disabled={!selectedClip.sfx}
                      onChange={(e) => {
                        if (!selectedClip.sfx) return;
                        const parsed = Number(e.target.value);
                        if (!Number.isFinite(parsed)) return;
                        const offsetMs = Math.max(-2000, Math.min(5000, parsed));
                        onUpdateClip({
                          ...selectedClip,
                          sfx: {
                            ...selectedClip.sfx,
                            offsetMs,
                          },
                        });
                      }}
                    />
                  </label>
                </div>
              </section>

              <WordAnchorEditor
                key={JSON.stringify([selectedClip.id, selectedClip.wordAnchor])}
                clip={selectedClip}
                captions={timeline.subtitleTrack}
                locked={timeline.lockedTracks?.motion === true}
                onUpdate={onUpdateClip}
              />
            </div>
          )))}

        {tab === "json" && (
          <div className="motion-json-tab">
            <section className="property-group">
              <h3>多维度一键复制</h3>
              <div className="motion-copy-grid">
                <button
                  type="button"
                  className="button primary"
                  disabled={!selectedClip}
                  onClick={() =>
                    selectedClip &&
                    void handleCopy(
                      "clip",
                      JSON.stringify(selectedClip, null, 2),
                    )
                  }
                >
                  {copiedKey === "clip" ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  {copiedKey === "clip" ? "已复制 ✓" : "复制当前镜头 JSON"}
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() =>
                    void handleCopy(
                      "timeline",
                      JSON.stringify(timeline, null, 2),
                    )
                  }
                >
                  {copiedKey === "timeline" ? (
                    <Check size={14} />
                  ) : (
                    <FileJson size={14} />
                  )}
                  {copiedKey === "timeline"
                    ? "已复制 ✓"
                    : "复制完整 timeline.json"}
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!selectedClip}
                  onClick={() =>
                    selectedClip &&
                    void handleCopy(
                      "prompt",
                      buildLocalEditPrompt(selectedClip, timeline),
                    )
                  }
                >
                  {copiedKey === "prompt" ? (
                    <Check size={14} />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  {copiedKey === "prompt"
                    ? "已复制 ✓"
                    : "复制局部修改 Prompt 模板"}
                </button>
              </div>
            </section>

            {selectedClip ? (
              <section className="property-group">
                <h3>实时 JSON 编辑 · {selectedClip.id}</h3>
                <textarea
                  className="motion-json-editor mono"
                  rows={14}
                  value={jsonDraft}
                  onChange={(e) => setJsonDraft(e.target.value)}
                  spellCheck={false}
                />
                {jsonError && <p className="warning">{jsonError}</p>}
                <button
                  type="button"
                  className="button primary full"
                  onClick={applyJsonDraft}
                >
                  应用 JSON 参数到当前镜头
                </button>
              </section>
            ) : (
              <p className="hint">
                在底部时间线选择任意动效镜头，可在此直接编辑或复制单镜头 JSON
                与局部修改提示词。
              </p>
            )}
          </div>
        )}

        {tab === "validate" && (
          <div className="motion-validate-tab">
            {qcReport && onSeek && onAutoFixQc && onRollbackReceipt ? (
              <QcAuditPanel
                qcReport={qcReport}
                receipts={mepReceipts}
                onSeek={onSeek}
                onAutoFixQc={onAutoFixQc}
                onRunDeepMediaQc={onRunDeepMediaQc}
                deepQcBusy={deepQcBusy}
                onRollbackReceipt={onRollbackReceipt}
                onUndoSingleOp={onUndoSingleOp}
                onMarkIntentionalGap={onMarkIntentionalGap}
                onCreateNamedCheckpoint={onCreateSnapshot}
              />
            ) : (
              <div className="motion-validate-summary">
                {errorCount === 0 && issues.length === 0 ? (
                  <div className="motion-validate-ok">
                    <CheckCircle2 size={18} />
                    <div>
                      <strong>时间轴校验通过</strong>
                      <p>无轨道重叠、越界或缺失字段。</p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="motion-validate-warn">
                      <AlertTriangle size={18} />
                      <div>
                        <strong>发现 {issues.length} 项时间轴问题</strong>
                        <p>可点击下方自动顺延对齐，避免渲染重叠。</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="button primary full"
                      onClick={onAutoAlign}
                    >
                      <Wrench size={14} />
                      一键自动对齐修复轨道冲突
                    </button>
                  </>
                )}
              </div>
            )}

            {issues.length > 0 && (
              <ul className="motion-issue-list">
                {issues.map((issue, idx) => (
                  <li key={idx} data-severity={issue.severity}>
                    <strong>{issue.message}</strong>
                    <p>{issue.suggestion}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === "snapshots" && (
          <div className="motion-snapshots-tab">
            <form
              className="motion-snapshot-actions grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                onCreateSnapshot(versionName.trim() || "手动保存版本");
              }}
            >
              <input
                aria-label="版本名称"
                placeholder="版本名称"
                maxLength={100}
                value={versionName}
                onChange={(event) => setVersionName(event.target.value)}
              />
              <button
                type="submit"
                className="button primary full"
                disabled={versionBusy}
              >
                <History size={14} />
                保存当前版本
              </button>
            </form>
            {versionError && <p className="warning" role="alert">{versionError}</p>}
            {snapshots.length === 0 ? (
              <p className="hint">当前工程还没有保存的版本。</p>
            ) : (
              <ul className="motion-snapshot-list">
                {snapshots.map((snap) => (
                  <li key={snap.id}>
                    <div className="min-w-0">
                      <strong className="block truncate" title={snap.reason}>{snap.reason}</strong>
                      <span>
                        <time dateTime={snap.createdAt}>
                          {new Date(snap.createdAt).toLocaleString("zh-CN")}
                        </time>
                        {!snap.projectId && " · 工作区旧版本"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button shrink-0"
                      aria-label={`对照 ${snap.reason}`}
                      disabled={versionBusy}
                      onClick={() => onCompareSnapshot(snap.id)}
                    >
                      <Columns2 size={14} />
                      对照
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
});
