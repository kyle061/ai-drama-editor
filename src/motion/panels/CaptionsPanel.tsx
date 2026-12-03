import React, { useState } from "react";
import {
  AlertTriangle,
  Link2,
  Merge,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { MotionTimeline, SubtitleCue } from "../schema";
import type {
  AnnotatedTranscriptSegment,
  RoughCutResult,
} from "../../shared/motionRoughCut";

export const CaptionsPanel = React.memo(function CaptionsPanel({
  timeline,
  segments,
  excludedSet,
  trimLongPauses,
  roughCutPreview,
  onToggleTrimLongPauses,
  onToggleCueExclude,
  onSelectAllFillers,
  onApplyRoughCut,
  onUpdateSubtitles,
  onUpdateCaptionOptions,
  onRemapWordAnchors,
  onSeek,
}: {
  timeline: MotionTimeline;
  segments: AnnotatedTranscriptSegment[];
  excludedSet: Set<string>;
  trimLongPauses: boolean;
  roughCutPreview: RoughCutResult;
  onToggleTrimLongPauses: (checked: boolean) => void;
  onToggleCueExclude: (id: string, start: number) => void;
  onSelectAllFillers: () => void;
  onApplyRoughCut: () => void;
  onUpdateSubtitles: (nextSubs: SubtitleCue[], reason: string) => void;
  onUpdateCaptionOptions: (patch: {
    showBilingualCaptions?: boolean;
    burnInSubtitles?: boolean;
    terminology?: string[];
  }) => void;
  onRemapWordAnchors: () => void;
  onSeek: (sec: number) => void;
}) {
  const [subMode, setSubMode] = useState<"edit" | "roughcut">("edit");
  const [termDraft, setTermDraft] = useState(
    (timeline.terminology || []).join(", "),
  );

  const handleEditSource = (id: string, text: string) => {
    const next = timeline.subtitleTrack.map((c) =>
      c.id === id
        ? {
            ...c,
            text,
            ...(c.translation ? { translationStale: true } : {}),
          }
        : c,
    );
    onUpdateSubtitles(next, `编辑字幕 ${id}`);
  };

  const handleEditTranslation = (id: string, translation: string) => {
    const next = timeline.subtitleTrack.map((c) =>
      c.id === id
        ? { ...c, translation, translationStale: false }
        : c,
    );
    onUpdateSubtitles(next, `更新双语翻译 ${id}`);
  };

  const handleSplitCue = (cue: SubtitleCue) => {
    const midTime = Number(((cue.start + cue.end) / 2).toFixed(3));
    if (midTime <= cue.start + 0.1 || midTime >= cue.end - 0.1) return;
    const midChar = Math.max(1, Math.floor(cue.text.length / 2));
    const left: SubtitleCue = {
      ...cue,
      end: midTime,
      text: cue.text.slice(0, midChar).trim() || cue.text,
    };
    const right: SubtitleCue = {
      ...cue,
      id: `${cue.id}_s${Date.now().toString(36).slice(-3)}`,
      start: midTime,
      text: cue.text.slice(midChar).trim() || cue.text,
      translation: undefined,
      translationStale: false,
    };
    const next = timeline.subtitleTrack.flatMap((c) =>
      c.id === cue.id ? [left, right] : [c],
    );
    onUpdateSubtitles(next, `拆分字幕 ${cue.id}`);
  };

  const handleMergeWithNext = (idx: number) => {
    const sorted = [...timeline.subtitleTrack].sort((a, b) => a.start - b.start);
    if (idx < 0 || idx >= sorted.length - 1) return;
    const curr = sorted[idx];
    const nextCue = sorted[idx + 1];
    const merged: SubtitleCue = {
      ...curr,
      end: Math.max(curr.end, nextCue.end),
      text: `${curr.text} ${nextCue.text}`.trim(),
      translation:
        curr.translation || nextCue.translation
          ? `${curr.translation || ""} ${nextCue.translation || ""}`.trim()
          : undefined,
      translationStale: Boolean(curr.translationStale || nextCue.translationStale),
    };
    const next = [
      ...sorted.slice(0, idx),
      merged,
      ...sorted.slice(idx + 2),
    ];
    onUpdateSubtitles(next, `合并字幕 ${curr.id} + ${nextCue.id}`);
  };

  const sortedSubs = [...timeline.subtitleTrack].sort((a, b) => a.start - b.start);

  return (
    <div className="captions-panel">
      <div className="apple-segmented small">
        <button
          type="button"
          className={subMode === "edit" ? "active" : ""}
          onClick={() => setSubMode("edit")}
        >
          双语校对 ({sortedSubs.length})
        </button>
        <button
          type="button"
          className={subMode === "roughcut" ? "active" : ""}
          onClick={() => setSubMode("roughcut")}
        >
          文稿粗剪
        </button>
      </div>

      {/* Terminology & Display Options (F05) */}
      <div className="captions-options-box">
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="template-bgm-toggle">
            <input
              type="checkbox"
              checked={timeline.showBilingualCaptions !== false}
              onChange={(e) =>
                onUpdateCaptionOptions({
                  showBilingualCaptions: e.target.checked,
                })
              }
            />
            <span>双语显示</span>
          </label>
          <label className="template-bgm-toggle">
            <input
              type="checkbox"
              checked={timeline.burnInSubtitles !== false}
              onChange={(e) =>
                onUpdateCaptionOptions({ burnInSubtitles: e.target.checked })
              }
            />
            <span>导出烧录</span>
          </label>
          <button
            type="button"
            className="button subtle small"
            title="根据最新字幕重新对齐已绑定口播词锚点的动效与音效"
            onClick={onRemapWordAnchors}
          >
            <Link2 size={11} /> 重映射词锚点
          </button>
        </div>
        <input
          type="text"
          className="captions-term-input"
          value={termDraft}
          placeholder="专业术语/专有名词表（逗号分隔，如：破万, MEP, FFmpeg）"
          onChange={(e) => {
            setTermDraft(e.target.value);
            onUpdateCaptionOptions({
              terminology: e.target.value
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean),
            });
          }}
        />
      </div>

      {subMode === "edit" ? (
        <div className="captions-list">
          {sortedSubs.length === 0 ? (
            <p className="motion-empty-tip">
              暂无字幕。可在「素材」页拖入 SRT/VTT 文件，或通过右侧 AI 助手生成。
            </p>
          ) : (
            sortedSubs.map((cue, idx) => (
              <div key={cue.id} className="caption-edit-card">
                <div className="caption-edit-head">
                  <button
                    type="button"
                    className="qc-jump-btn mono"
                    onClick={() => onSeek(cue.start)}
                  >
                    {cue.start.toFixed(2)}s–{cue.end.toFixed(2)}s
                  </button>
                  <div className="caption-edit-actions">
                    <button
                      type="button"
                      className="icon-tiny"
                      title="在中间拆分此字幕"
                      onClick={() => handleSplitCue(cue)}
                    >
                      <Scissors size={11} />
                    </button>
                    {idx < sortedSubs.length - 1 && (
                      <button
                        type="button"
                        className="icon-tiny"
                        title="与下一条字幕合并"
                        onClick={() => handleMergeWithNext(idx)}
                      >
                        <Merge size={11} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-tiny"
                      title="删除此条字幕"
                      onClick={() =>
                        onUpdateSubtitles(
                          timeline.subtitleTrack.filter((c) => c.id !== cue.id),
                          `删除字幕 ${cue.id}`,
                        )
                      }
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={cue.text}
                  onChange={(e) => handleEditSource(cue.id, e.target.value)}
                  aria-label="原文字幕"
                />
                <div className="caption-translation-row">
                  <input
                    type="text"
                    value={cue.translation || ""}
                    placeholder="英文 / 双语翻译（可选）…"
                    onChange={(e) =>
                      handleEditTranslation(cue.id, e.target.value)
                    }
                  />
                  {cue.translationStale && (
                    <span
                      className="caption-stale-badge"
                      title="原文已修改，请复核并更新译文"
                    >
                      <AlertTriangle size={10} /> 译文待更新
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="motion-transcript-panel">
          <div className="motion-transcript-toolbar">
            <label className="motion-check">
              <input
                type="checkbox"
                checked={trimLongPauses}
                onChange={(e) => onToggleTrimLongPauses(e.target.checked)}
              />
              <span>自动裁剪 ≥0.8s 长停顿</span>
            </label>
            <button
              type="button"
              className="button subtle small"
              onClick={onSelectAllFillers}
            >
              全选语气词
            </button>
          </div>
          <div className="motion-transcript-list">
            {segments.map((seg) => {
              const excluded = excludedSet.has(seg.id);
              return (
                <button
                  key={seg.id}
                  type="button"
                  className={
                    "motion-transcript-item " +
                    (excluded ? "excluded " : "") +
                    (seg.isPureFiller ? "filler" : "")
                  }
                  onClick={() => onToggleCueExclude(seg.id, seg.start)}
                >
                  <div className="motion-transcript-meta mono">
                    <span>
                      {seg.start.toFixed(1)}s–{seg.end.toFixed(1)}s
                    </span>
                    {seg.hasLongPause && (
                      <em className="tag-pause">
                        停顿 {seg.leadingPauseSec.toFixed(1)}s
                      </em>
                    )}
                    {seg.fillers.length > 0 && (
                      <em className="tag-filler">
                        语气词：{seg.fillers.join("/")}
                      </em>
                    )}
                  </div>
                  <p>{seg.text}</p>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="button primary full small"
            disabled={
              roughCutPreview.savedSec <= 0 && roughCutPreview.removedCount === 0
            }
            onClick={onApplyRoughCut}
          >
            <Sparkles size={13} />
            波纹粗剪（精简 {roughCutPreview.savedSec.toFixed(1)}s）
          </button>
        </div>
      )}
    </div>
  );
});
