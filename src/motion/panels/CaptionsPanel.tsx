import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Link2,
  Merge,
  Mic,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import { CaptionDisplayLanguageSchema, CaptionStyleSchema, type CaptionDisplayLanguage, type CaptionLanguage, type CaptionStyle, type MotionTimeline, type SubtitleCue } from "../schema";
import { CAPTION_LANGUAGES, CaptionLanguageSchema, captionSources, type CaptionGenerationInput, type CaptionGenerationResult } from "../captionGeneration";
import { captionWordSpans } from "../captionWords";
import { availableCaptionLanguages, captionTranslation, markCaptionTranslationsStale, needsCaptionTranslation, setCaptionTranslation } from "../captionDisplay";
import { CaptionWordEditor } from "./CaptionWordEditor";
import { Modal } from "../../ui/Modal";
import { MOTION_FONT_LABELS } from "../stylePreferences";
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
  onGenerateCaptions,
  generationSourceId,
  onGenerationSourceChange,
  styleOpen,
  onStyleOpenChange,
  onUpdateCaptionOptions,
  onUpdateCaptionStyle,
  onRemapWordAnchors,
  getPlayheadTime,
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
  onGenerateCaptions: (options: CaptionGenerationInput) => Promise<CaptionGenerationResult>;
  generationSourceId?: string;
  onGenerationSourceChange: (sourceId?: string) => void;
  styleOpen: boolean;
  onStyleOpenChange: (open: boolean) => void;
  onUpdateCaptionOptions: (patch: {
    showBilingualCaptions?: boolean;
    captionDisplayLanguage?: CaptionDisplayLanguage;
    burnInSubtitles?: boolean;
    followCaptionWords?: boolean;
    terminology?: string[];
  }) => void;
  onRemapWordAnchors: () => void;
  onUpdateCaptionStyle: (patch: CaptionStyle) => void;
  getPlayheadTime: () => number;
  onSeek: (sec: number) => void;
}) {
  const [subMode, setSubMode] = useState<"edit" | "roughcut">("edit");
  const [termDraft, setTermDraft] = useState(
    (timeline.terminology || []).join(", "),
  );
  const [asrLang, setAsrLang] = useState<Extract<CaptionGenerationInput, { mode: "transcribe" }>["language"]>("zh-CN");
  const [targetLanguages, setTargetLanguages] = useState<CaptionLanguage[]>(["en-US"]);
  const [polish, setPolish] = useState(false);
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrStatus, setAsrStatus] = useState<string>("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const [reviewError, setReviewError] = useState("");
  const locked = timeline.lockedTracks?.subtitle === true;
  const displayLanguage = timeline.captionDisplayLanguage ?? "legacy";
  const availableLanguages = useMemo(() => availableCaptionLanguages(timeline), [timeline]);
  const displayLanguages = [...new Set([displayLanguage, ...availableLanguages])];
  const languageSelector = () => (
    <label className="motion-field">
      <span>显示与校对译文</span>
      <select aria-label="显示与校对译文" value={displayLanguage} onChange={(event) => onUpdateCaptionOptions({
        captionDisplayLanguage: CaptionDisplayLanguageSchema.parse(event.target.value),
      })}>
        {displayLanguages.map((language) => (
          <option key={language} value={language}>{language === "legacy" ? "已有译文（未标语种）" : CAPTION_LANGUAGES[language]}</option>
        ))}
      </select>
    </label>
  );
  const appearance = timeline.captionStyle;
  const updateStyle = (patch: unknown) => {
    const parsed = CaptionStyleSchema.safeParse(patch);
    if (parsed.success) onUpdateCaptionStyle(parsed.data);
  };

  const transcribableSources = useMemo(() => captionSources(timeline), [timeline]);
  const generationOpen = generationSourceId !== undefined;
  const sourceUnavailable = Boolean(generationSourceId && !transcribableSources.some(({ id }) => id === generationSourceId));
  const handleGenerate = async (translateOnly = false) => {
    if (asrBusy || locked || (!translateOnly && sourceUnavailable)) return;
    setAsrBusy(true);
    setAsrStatus("");
    try {
      const result = await onGenerateCaptions(translateOnly
        ? { mode: "translate", translations: targetLanguages }
        : { mode: "transcribe", sourceId: generationSourceId || undefined, language: asrLang,
            translations: targetLanguages, polish });
      if (!result.changed) {
        setAsrStatus(translateOnly ? "已有译文已保留，当前没有需补译的字幕。" : "该范围没有新增字幕。已校对的内容已保留。");
        return;
      }
      const summary = [
        result.captions ? `保存 ${result.captions} 条原文字幕` : "",
        result.translations ? `保存 ${result.translations} 条译文` : "",
        result.cached ? `${result.cached} 个片段复用转写缓存` : "",
      ].filter(Boolean);
      setAsrStatus(summary.join(" · "));
      setSubMode("edit");
      onGenerationSourceChange();
    } catch (error) {
      setAsrStatus(error instanceof Error ? error.message : "字幕处理失败，请检查所选服务。");
    } finally {
      setAsrBusy(false);
    }
  };

  const handleEditSource = (id: string, text: string) => {
    if (!text.trim()) {
      setReviewError("请输入字幕原文，或删除该条字幕。");
      return;
    }
    setReviewError("");
    const next = timeline.subtitleTrack.map((c) =>
      c.id === id
        ? markCaptionTranslationsStale({
            ...c,
            text,
            words: captionWordSpans({ ...c, text }).length ? c.words : undefined,
          })
        : c,
    );
    onUpdateSubtitles(next, `编辑字幕 ${id}`);
  };

  const handleEditTranslation = (id: string, translation: string) => {
    const next = timeline.subtitleTrack.map((c) =>
      c.id === id
        ? setCaptionTranslation(c, displayLanguage, translation)
        : c,
    );
    onUpdateSubtitles(next, `更新双语翻译 ${id}`);
  };

  const handleEditTime = (cue: SubtitleCue, field: "start" | "end", value: number) => {
    if (locked || value === cue[field]) return;
    const updated = { ...cue, [field]: value };
    if (!Number.isFinite(value) || updated.start < 0 || updated.end <= updated.start || updated.end > timeline.durationSec) {
      setReviewError("字幕起止时间须在工程范围内，结束时间须晚于开始时间。");
      return;
    }
    if (captionWordSpans(cue).length && cue.words) {
      const mapTime = (time: number) => updated.start + (time - cue.start) / (cue.end - cue.start) * (updated.end - updated.start);
      updated.words = cue.words.map((word) => ({ ...word, start: mapTime(word.start), end: mapTime(word.end) }));
    }
    setReviewError("");
    onUpdateSubtitles(timeline.subtitleTrack.map((item) => item.id === cue.id ? updated : item), "调整字幕起止时间", true);
    onSeek(updated.start);
  };

  const addCaptionAtPlayhead = () => {
    const text = captionDraft.trim();
    if (!text || locked) return;
    const start = Number(getPlayheadTime().toFixed(3));
    const next = sortedSubs.find((cue) => cue.start > start);
    const end = Math.min(timeline.durationSec, next?.start ?? Infinity, start + 2);
    if (end - start < 0.05 || sortedSubs.some((cue) => cue.start <= start && cue.end > start)) {
      setReviewError("请把播放头移到字幕轨的空白位置后添加。");
      return;
    }
    onUpdateSubtitles([...timeline.subtitleTrack, { id: `cue_${crypto.randomUUID()}`, text, start, end }], "在播放头添加字幕", true);
    setCaptionDraft("");
    setReviewError("");
  };

  const handleSplitCue = (cue: SubtitleCue) => {
    const middle = (cue.start + cue.end) / 2;
    const spans = captionWordSpans(cue);
    const split = spans.slice(1).sort((a, b) => Math.abs(a.start - middle) - Math.abs(b.start - middle))[0];
    const midTime = split?.start ?? Number(middle.toFixed(3));
    if (midTime <= cue.start + 0.1 || midTime >= cue.end - 0.1) return;
    const midChar = split?.from ?? Math.max(1, Math.floor(cue.text.length / 2));
    const left = markCaptionTranslationsStale({
      ...cue,
      end: midTime,
      text: cue.text.slice(0, midChar).trim() || cue.text,
      words: split ? cue.words?.slice(0, split.wordIndex) : undefined,
    });
    const right: SubtitleCue = {
      ...cue,
      id: `${cue.id}_s${Date.now().toString(36).slice(-3)}`,
      start: midTime,
      text: cue.text.slice(midChar).trim() || cue.text,
      words: split ? cue.words?.slice(split.wordIndex) : undefined,
      translation: undefined,
      translations: undefined,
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
      translationStale: Boolean(curr.translationStale || nextCue.translationStale || Boolean(curr.translation) !== Boolean(nextCue.translation)),
    };
    const translations: NonNullable<SubtitleCue["translations"]> = {};
    for (const language of CaptionLanguageSchema.options) {
      const first = curr.translations?.[language];
      const second = nextCue.translations?.[language];
      if (first || second) translations[language] = {
        text: [first?.text, second?.text].filter(Boolean).join(" "),
        stale: first?.stale || second?.stale || !first || !second,
      };
    }
    if (curr.translations || nextCue.translations) merged.translations = translations;
    if ((merged.translation?.length ?? 0) > 300 || Object.values(translations).some(({ text }) => text.length > 300)) {
      setReviewError("合并后的译文超过 300 字，请先缩短译文。");
      return;
    }
    if (!captionWordSpans(merged).length) merged.words = undefined;
    const next = [
      ...sorted.slice(0, idx),
      merged,
      ...sorted.slice(idx + 2),
    ];
    setReviewError("");
    onUpdateSubtitles(next, `合并字幕 ${curr.id} + ${nextCue.id}`);
  };

  const sortedSubs = [...timeline.subtitleTrack].sort((a, b) => a.start - b.start);
  const reviewRows = (
    <div className="captions-list">
      {sortedSubs.length === 0 ? (
        <p className="motion-empty-tip">
          暂无字幕。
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
                  disabled={locked}
                  onClick={() => handleSplitCue(cue)}
                >
                  <Scissors size={11} />
                </button>
                {idx < sortedSubs.length - 1 && (
                  <button
                    type="button"
                    className="icon-tiny"
                    title="与下一条字幕合并"
                  disabled={locked}
                    onClick={() => handleMergeWithNext(idx)}
                  >
                    <Merge size={11} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-tiny"
                  title="删除此条字幕"
                  disabled={locked}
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
            <div className="caption-parallel">
              <label>
                <span>原文</span>
                <textarea rows={2} value={cue.text} disabled={locked}
                  onChange={(event) => handleEditSource(cue.id, event.target.value)} aria-label="原文字幕" />
              </label>
              <label>
                <span>译文</span>
                <textarea rows={2} value={captionTranslation(cue, displayLanguage)?.text ?? ""} disabled={locked} maxLength={300}
                  onChange={(event) => handleEditTranslation(cue.id, event.target.value)} aria-label="译文字幕" />
                {captionTranslation(cue, displayLanguage)?.stale && <span className="caption-stale-badge"><AlertTriangle size={12} /> 译文待更新</span>}
              </label>
            </div>
            {reviewOpen && (
              <div className="caption-time-fields">
                {(["start", "end"] as const).map((field) => (
                  <label key={field}>
                    <span>{field === "start" ? "开始秒数" : "结束秒数"}</span>
                    <input key={cue[field]} type="number" min={0} max={timeline.durationSec} step="any"
                      defaultValue={cue[field]} disabled={locked}
                      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                      onBlur={(event) => {
                        const value = event.currentTarget.valueAsNumber;
                        event.currentTarget.value = String(cue[field]);
                        handleEditTime(cue, field, value);
                      }} />
                  </label>
                ))}
              </div>
            )}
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
  );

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

      <button type="button" className="button primary small" onClick={() => onGenerationSourceChange("")}>
        <Mic size={13} /> AI 字幕生成
      </button>
      {!generationOpen && asrStatus && <p className="motion-empty-tip" role="status">{asrStatus}</p>}

      <div className="captions-options-box">
        {displayLanguages.length > 1 && languageSelector()}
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
      </div>

      {generationOpen && (
        <Modal title="AI 字幕生成" className="caption-generation-dialog" onClose={() => onGenerationSourceChange()}>
          <fieldset className="caption-generation-fields" disabled={asrBusy || locked}>
            {(transcribableSources.length > 0 || sourceUnavailable) && (
              <label className="motion-field">
                <span>转写范围</span>
                <select aria-label="选择转写素材" value={generationSourceId} onChange={(event) => onGenerationSourceChange(event.target.value)}>
                  <option value="">时间线全部人声</option>
                  {sourceUnavailable && <option value={generationSourceId} disabled>所选片段已不可用</option>}
                  {transcribableSources.map((source) => <option key={source.id} value={source.id}>{source.label}</option>)}
                </select>
              </label>
            )}
            <label className="motion-field">
              <span>原文语言</span>
              <select aria-label="转写语言" value={asrLang} onChange={(event) => {
                const language = event.target.value === "auto" ? "auto" : CaptionLanguageSchema.parse(event.target.value);
                setAsrLang(language);
                setTargetLanguages((current) => current.filter((target) => target !== language));
              }}>
                {Object.entries(CAPTION_LANGUAGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                <option value="auto">自动检测</option>
              </select>
            </label>
            <fieldset className="caption-language-field">
              <legend>译文语言（可多选）</legend>
              <div className="caption-language-options">
                {CaptionLanguageSchema.options.filter((language) => language !== asrLang).map((language) => (
                  <label key={language} className="button small">
                    <input type="checkbox" name="caption-translation-language" checked={targetLanguages.includes(language)}
                      onChange={(event) => setTargetLanguages(event.currentTarget.checked
                        ? [...targetLanguages, language] : targetLanguages.filter((target) => target !== language))} /> {CAPTION_LANGUAGES[language]}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="motion-field">
              <span>人名、产品名与术语</span>
              <input type="text" className="captions-term-input" value={termDraft}
                aria-label="转写术语" placeholder="用顿号或逗号分隔"
                onChange={(event) => {
                  const value = event.target.value;
                  setTermDraft(value);
                  onUpdateCaptionOptions({ terminology: value.split(/[,，、\n]/).map((term) => term.trim()).filter(Boolean) });
                }} />
            </label>
            <label className="template-bgm-toggle">
              <input type="checkbox" name="caption-polish" checked={polish} onChange={(event) => setPolish(event.target.checked)} />
              <span>润色原文措辞</span>
            </label>
            {!transcribableSources.length && <p className="motion-empty-tip">添加带人声的素材后即可转写。</p>}
            <div className="row wrap gap-2">
              <button type="button" className="button primary small"
                disabled={asrBusy || locked || sourceUnavailable || !transcribableSources.length} onClick={() => void handleGenerate()}>
                <Mic size={13} /> {asrBusy ? "正在处理字幕…" : ["生成原文字幕", "生成双语字幕"][targetLanguages.length] ?? "生成多语字幕"}
              </button>
              {!generationSourceId && timeline.subtitleTrack.some((cue) => targetLanguages.some((language) => needsCaptionTranslation(cue, language, true))) && (
                <button type="button" className="button subtle small" disabled={asrBusy || locked} onClick={() => void handleGenerate(true)}>
                  补译或更新译文
                </button>
              )}
            </div>
          </fieldset>
          {locked && <p className="motion-empty-tip">请先解锁字幕轨。</p>}
          {asrStatus && <p className="motion-empty-tip" role="status">{asrStatus}</p>}
        </Modal>
      )}

      <details className="captions-options-box caption-style-options" open={styleOpen}
        onToggle={(event) => onStyleOpenChange(event.currentTarget.open)}>
        <summary>字幕样式</summary>
        <div className="caption-time-fields">
          <label>
            <span>预设</span>
            <select value={appearance?.preset ?? "glass"} disabled={locked} aria-label="字幕预设"
              onChange={(event) => updateStyle({ preset: event.target.value })}>
              <option value="glass">玻璃底</option>
              <option value="outline">细描边</option>
              <option value="bar">底色条</option>
              <option value="warm">暖黄色</option>
            </select>
          </label>
          <label>
            <span>字体</span>
            <select value={appearance?.fontFamily ?? ""} disabled={locked} aria-label="字幕字体"
              onChange={(event) => updateStyle({ fontFamily: event.target.value || undefined })}>
              <option value="">跟随画布</option>
              {Object.entries(MOTION_FONT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            <span>字号</span>
            <input key={appearance?.fontSize ?? 32} type="number" min={16} max={80} step={1}
              defaultValue={appearance?.fontSize ?? 32} disabled={locked} aria-label="字幕字号"
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
              onBlur={(event) => {
                if (event.currentTarget.validity.valid && Number.isFinite(event.currentTarget.valueAsNumber)) {
                  if (event.currentTarget.valueAsNumber !== (appearance?.fontSize ?? 32)) updateStyle({ fontSize: event.currentTarget.valueAsNumber });
                } else event.currentTarget.value = String(appearance?.fontSize ?? 32);
              }} />
          </label>
          <label>
            <span>字重</span>
            <select value={appearance?.fontWeight ?? 620} disabled={locked} aria-label="字幕字重"
              onChange={(event) => updateStyle({ fontWeight: Number(event.target.value) })}>
              <option value={400}>常规</option>
              <option value={620}>中粗</option>
              <option value={700}>粗体</option>
              <option value={800}>特粗</option>
            </select>
          </label>
        </div>
        <button className="button subtle small" type="button" disabled={locked || (appearance?.x === undefined && appearance?.y === undefined)}
          onClick={() => updateStyle({ x: undefined, y: undefined })}>恢复字幕位置</button>
      </details>

      {subMode === "edit" ? (
        <>
          <button type="button" className="button subtle small" onClick={() => { setReviewError(""); setReviewOpen(true); }}>
            查看所有字幕
          </button>
          {reviewOpen ? (
            <Modal title="字幕校对" className="caption-review-dialog" onClose={() => setReviewOpen(false)}>
              {displayLanguages.length > 1 && languageSelector()}
              <form className="caption-add-row" onSubmit={(event) => { event.preventDefault(); addCaptionAtPlayhead(); }}>
                <input className="captions-term-input" value={captionDraft} disabled={locked}
                  aria-label="要新增的字幕" placeholder="在播放头添加原文" onChange={(event) => setCaptionDraft(event.target.value)} />
                <button className="button small" type="submit" disabled={locked || !captionDraft.trim()}>添加字幕</button>
              </form>
              {reviewError && <p role="alert" className="caption-stale-badge">{reviewError}</p>}
              {reviewRows}
              <button type="button" className="button primary small" onClick={() => setReviewOpen(false)}>完成</button>
            </Modal>
          ) : (
            <>
              {reviewError && <p role="alert" className="caption-stale-badge">{reviewError}</p>}
              {reviewRows}
            </>
          )}
        </>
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
