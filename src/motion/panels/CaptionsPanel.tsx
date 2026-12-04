import React, { useMemo, useState } from "react";
import { z } from "zod";
import {
  AlertTriangle,
  Link2,
  Merge,
  Mic,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SubtitleCueSchema, type MotionTimeline, type SubtitleCue } from "../schema";
import { captionWordSpans } from "../captionWords";
import { CaptionWordEditor } from "./CaptionWordEditor";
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
  onApplyTranscription,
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
  onUpdateSubtitles: (nextSubs: SubtitleCue[], reason: string, immediate?: boolean) => void;
  onApplyTranscription: (base: MotionTimeline, cues: SubtitleCue[]) => number;
  onUpdateCaptionOptions: (patch: {
    showBilingualCaptions?: boolean;
    burnInSubtitles?: boolean;
    followCaptionWords?: boolean;
    terminology?: string[];
  }) => void;
  onRemapWordAnchors: () => void;
  onSeek: (sec: number) => void;
}) {
  const [subMode, setSubMode] = useState<"edit" | "roughcut">("edit");
  const [termDraft, setTermDraft] = useState(
    (timeline.terminology || []).join(", "),
  );
  const [asrLang, setAsrLang] = useState("zh-CN");
  const [asrMediaSrc, setAsrMediaSrc] = useState("");
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrStatus, setAsrStatus] = useState<string>("");

  const transcribableSources = useMemo(() => {
    const out: Array<{ id: string; label: string; src: string; start: number; end: number; sourceStart: number }> = [];
    for (const m of timeline.mediaTrack) {
      if (m.type === "video") {
        out.push({
          id: `media:${m.id}`,
          label: `视频 · ${m.label || m.id} (${m.start.toFixed(1)}–${m.end.toFixed(1)}s)`,
          src: m.src,
          start: m.start,
          end: m.end,
          sourceStart: m.sourceStart ?? 0,
        });
      }
    }
    for (const a of timeline.audioTracks) {
      if (a.role === "voice" && !a.linkedMediaId) {
        out.push({
          id: `audio:${a.id}`,
          label: `人声 · ${a.label || a.id} (${a.start.toFixed(1)}–${a.end.toFixed(1)}s)`,
          src: a.src,
          start: a.start,
          end: a.end,
          sourceStart: a.sourceStart ?? 0,
        });
      }
    }
    return out;
  }, [timeline.mediaTrack, timeline.audioTracks]);

  const handleRunTranscribe = async () => {
    const matched = transcribableSources.find((s) => s.id === asrMediaSrc) ?? transcribableSources[0];
    if (!matched) {
      setAsrStatus("请先导入并添加含人声的视频或音频素材到时间线。");
      return;
    }
    setAsrBusy(true);
    setAsrStatus("");
    try {
      const res = await fetch("/__motion/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaSrc: matched.src,
          language: asrLang,
          terminology: timeline.terminology || [],
          startSec: matched.sourceStart,
          endSec: matched.sourceStart + (matched.end - matched.start),
          clipStartOnTimeline: matched.start,
          wordTimings: timeline.followCaptionWords === true,
        }),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const failure = z.object({ error: z.string() }).safeParse(data);
        throw new Error(failure.success ? failure.data.error : "无法读取语音识别结果。");
      }
      const parsed = z.object({
        ok: z.literal(true), cached: z.boolean(), source: z.literal("model-gateway-asr"),
        segments: SubtitleCueSchema.array(),
      }).safeParse(data);
      if (!parsed.success) throw new Error("没有获得真实识别字幕。请检查语音识别服务。");
      const nextCues = parsed.data.segments;
      if (!nextCues.length) {
        setAsrStatus("所选片段范围内没有识别到字幕。");
        return;
      }
      const applied = onApplyTranscription(timeline, nextCues);
      const timed = nextCues.filter((cue) => captionWordSpans(cue).length > 0).length;
      const written = applied ? `已写入 ${applied} 条字幕` : "字幕轨已覆盖此范围";
      setAsrStatus(`${parsed.data.cached ? "复用转写缓存 · " : ""}${written}${timeline.followCaptionWords
        ? ` · ${timed ? `${timed} 条包含可用词时间` : "当前字幕只有可用的分句时间"}` : ""}`);
    } catch (error) {
      setAsrStatus(error instanceof Error ? error.message : "转写失败，请检查语音识别服务。");
    } finally {
      setAsrBusy(false);
    }
  };

  const handleEditSource = (id: string, text: string) => {
    const next = timeline.subtitleTrack.map((c) =>
      c.id === id
        ? {
            ...c,
            text,
            words: captionWordSpans({ ...c, text }).length ? c.words : undefined,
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
    const middle = (cue.start + cue.end) / 2;
    const spans = captionWordSpans(cue);
    const split = spans.slice(1).sort((a, b) => Math.abs(a.start - middle) - Math.abs(b.start - middle))[0];
    const midTime = split?.start ?? Number(middle.toFixed(3));
    if (midTime <= cue.start + 0.1 || midTime >= cue.end - 0.1) return;
    const midChar = split?.from ?? Math.max(1, Math.floor(cue.text.length / 2));
    const left: SubtitleCue = {
      ...cue,
      end: midTime,
      text: cue.text.slice(0, midChar).trim() || cue.text,
      words: split ? cue.words?.slice(0, split.wordIndex) : undefined,
    };
    const right: SubtitleCue = {
      ...cue,
      id: `${cue.id}_s${Date.now().toString(36).slice(-3)}`,
      start: midTime,
      text: cue.text.slice(midChar).trim() || cue.text,
      words: split ? cue.words?.slice(split.wordIndex) : undefined,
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
      words: curr.words && nextCue.words ? [...curr.words, ...nextCue.words] : undefined,
      translation:
        curr.translation || nextCue.translation
          ? `${curr.translation || ""} ${nextCue.translation || ""}`.trim()
          : undefined,
      translationStale: Boolean(curr.translationStale || nextCue.translationStale),
    };
    if (!captionWordSpans(merged).length) merged.words = undefined;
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
          <label className="template-bgm-toggle">
            <input type="checkbox" checked={timeline.followCaptionWords === true}
              onChange={(event) => onUpdateCaptionOptions({ followCaptionWords: event.currentTarget.checked })} />
            <span>逐词跟读</span>
          </label>
          <button
            type="button"
            className="button subtle small"
            title="根据最新字幕重新对齐已绑定口播词锚点的动效与音效"
            onClick={onRemapWordAnchors}
          >
            <Link2 size={11} /> 重新核对词锚点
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
        {/* F05: Local/Cached ASR Transcription Launcher */}
        <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
          <select
            className="apple-select small"
            aria-label="转写语言"
            value={asrLang}
            onChange={(e) => setAsrLang(e.target.value)}
          >
            <option value="zh-CN">中文 (zh-CN)</option>
            <option value="en-US">English (en-US)</option>
            <option value="ja-JP">日本語 (ja-JP)</option>
            <option value="auto">自动检测</option>
          </select>
          {transcribableSources.length > 0 && (
            <select
              className="apple-select small"
              aria-label="选择转写素材"
              value={transcribableSources.some(({ id }) => id === asrMediaSrc) ? asrMediaSrc : transcribableSources[0].id}
              onChange={(e) => setAsrMediaSrc(e.target.value)}
              style={{ flex: 1, minWidth: 110 }}
            >
              {transcribableSources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.label}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="button subtle small"
            disabled={asrBusy || timeline.lockedTracks?.subtitle}
            onClick={() => void handleRunTranscribe()}
            title="按内容指纹缓存转写，相同素材重复出现在时间线上仅转写一次"
          >
            <Mic size={11} /> {asrBusy ? "转写中…" : "转写/复用缓存"}
          </button>
        </div>
        {asrStatus && (
          <p className="motion-empty-tip" role="status" style={{ margin: "4px 0 0", fontSize: 12 }}>
            {asrStatus}
          </p>
        )}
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
                <CaptionWordEditor cue={cue} locked={timeline.lockedTracks?.subtitle === true} onSeek={onSeek}
                  onSave={(words) => onUpdateSubtitles(
                    timeline.subtitleTrack.map((item) => item.id === cue.id ? { ...item, words } : item),
                    "更新字幕词时间",
                    true,
                  )} />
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
