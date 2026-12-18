import { AppError } from "./errors.js";
import { nid } from "./ids.js";
import { clipDurationMs, formatSrtTime } from "./time.js";
import type { Clip, Cue, CueStyle, Project, Term } from "./types.js";
import { VERIFIED_SUBTITLE_LANGS } from "./types.js";

export const CUE_FADE_IN_MS = 300;

export function isVisualCue(cue: Pick<Cue, "style">) {
  return cue.style?.animation === "tech-line" || cue.style?.animation === "tech-flow";
}

export const defaultCueStyle = (): CueStyle => ({
  fontFamily: "PingFang SC",
  fontSize: 42,
  color: "#FFFFFF",
  background: "#00000099",
  position: "bottom",
  maxLines: 2,
});

export function cueRange(
  cue: Cue,
  clips: Clip[],
): { inMs: number; outMs: number } | null {
  if (cue.clipId) {
    const clip = clips.find((item) => item.id === cue.clipId);
    if (!clip) return null;
    const inMs = clip.timelineInMs + cue.offsetInClipMs;
    return { inMs, outMs: inMs + cue.durationMs };
  }
  if (cue.absoluteInMs == null) return null;
  return { inMs: cue.absoluteInMs, outMs: cue.absoluteInMs + cue.durationMs };
}

export function defaultTargetLanguage(sourceLanguage: string): string {
  if (sourceLanguage.toLowerCase().startsWith("zh")) return "en";
  if (sourceLanguage.toLowerCase().startsWith("en")) return "zh";
  return "en";
}

export function languageVerified(language: string): boolean {
  return (VERIFIED_SUBTITLE_LANGS as readonly string[]).includes(
    language.toLowerCase(),
  );
}

export interface TranslationResult {
  created: string[];
  updated: string[];
  skippedManual: string[];
  pending: string[];
}

export function ensureTranslations(
  project: Project,
  targetLanguage: string,
  translate: (text: string, from: string, to: string) => string | null,
  options?: { confirmOverwriteManual?: boolean },
): TranslationResult {
  const result: TranslationResult = {
    created: [],
    updated: [],
    skippedManual: [],
    pending: [],
  };
  const sources = project.cues.filter(
    (cue) => cue.role === "source" && !isVisualCue(cue) && cue.language !== targetLanguage,
  );
  for (const source of sources) {
    const existing = project.cues.find(
      (cue) =>
        cue.groupId === source.groupId &&
        cue.language === targetLanguage &&
        cue.role === "translation",
    );
    if (existing?.manualProof && !options?.confirmOverwriteManual) {
      result.skippedManual.push(existing.id);
      continue;
    }
    const translated = translate(source.text, source.language, targetLanguage);
    const text =
      translated && translated.trim() ? translated : `（待翻译）${source.text}`;
    const quality = translated && translated.trim() ? "translated" : "pending";
    if (!translated) result.pending.push(source.id);
    if (existing) {
      if (existing.text === text && !existing.stale) continue;
      existing.text = text;
      existing.quality = quality;
      existing.stale = false;
      existing.role = "translation";
      result.updated.push(existing.id);
      continue;
    }
    const created: Cue = {
      ...source,
      id: nid("cue"),
      language: targetLanguage,
      role: "translation",
      text,
      manualProof: false,
      stale: false,
      origin: "auto",
      quality,
      style: source.style ? structuredClone(source.style) : defaultCueStyle(),
    };
    project.cues.push(created);
    result.created.push(created.id);
  }
  if (!project.targetLanguages.includes(targetLanguage))
    project.targetLanguages.push(targetLanguage);
  return result;
}

export function cueWarnings(cue: Cue, clips: Clip[]): string[] {
  const warnings: string[] = [];
  const lines = cue.text.split("\n");
  const maxLines = cue.style?.maxLines ?? 2;
  const maxChars = cue.language.toLowerCase().startsWith("zh") ? 18 : 42;
  if (lines.length > maxLines || lines.some((line) => line.length > maxChars))
    warnings.push("overflow");
  const range = cueRange(cue, clips);
  if (
    range &&
    range.outMs - range.inMs < 500 &&
    cue.text.replace(/（待翻译）/g, "").length > 8
  )
    warnings.push("too_short");
  if (cue.stale) warnings.push("stale");
  if (cue.uncertain) warnings.push("uncertain");
  if (!languageVerified(cue.language)) warnings.push("unverified_language");
  return warnings;
}

export interface GlossaryChange {
  cueId: string;
  from: string;
  to: string;
  skippedManual: boolean;
}

export function previewGlossary(
  cues: Cue[],
  terms: Term[],
  language: string,
): GlossaryChange[] {
  const changes: GlossaryChange[] = [];
  for (const cue of cues) {
    if (isVisualCue(cue) || cue.language !== language) continue;
    let next = cue.text;
    for (const term of terms) {
      if (term.language !== language || !term.source) continue;
      next = next.split(term.source).join(term.target);
    }
    if (next !== cue.text) {
      changes.push({
        cueId: cue.id,
        from: cue.text,
        to: next,
        skippedManual: cue.manualProof,
      });
    }
  }
  return changes;
}

export function applyGlossary(
  project: Project,
  language: string,
  overwriteManual: boolean,
): GlossaryChange[] {
  const changes = previewGlossary(project.cues, project.glossary, language);
  for (const change of changes) {
    if (change.skippedManual && !overwriteManual) continue;
    const cue = project.cues.find((item) => item.id === change.cueId);
    if (cue) cue.text = change.to;
  }
  return changes;
}

export function toSrt(project: Project, language?: string): string {
  const cues = project.cues
    .filter((cue) => !isVisualCue(cue) && (!language || cue.language === language))
    .map((cue) => ({ cue, range: cueRange(cue, project.clips) }))
    .filter(
      (item): item is { cue: Cue; range: { inMs: number; outMs: number } } =>
        item.range !== null,
    )
    .sort(
      (a, b) =>
        a.range.inMs - b.range.inMs ||
        a.cue.language.localeCompare(b.cue.language),
    );
  return cues
    .map((item, index) => {
      const text = item.cue.text.replace(/\r/g, "");
      return `${index + 1}\n${formatSrtTime(item.range.inMs)} --> ${formatSrtTime(item.range.outMs)}\n${text}\n`;
    })
    .join("\n");
}

function formatAssTime(ms: number): string {
  const value = Math.max(0, Math.round(ms));
  const hours = Math.floor(value / 3_600_000);
  const minutes = Math.floor((value % 3_600_000) / 60_000);
  const seconds = Math.floor((value % 60_000) / 1000);
  const cs = Math.floor((value % 1000) / 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(cs)}`;
}

export function toAss(
  project: Project,
  width: number,
  height: number,
  mode: "bilingual" | "source" | "translation" | string = "bilingual",
): string {
  const isVertical = height > width;
  const sourceSize = isVertical ? 54 : 46;
  const transSize = isVertical ? 38 : 34;
  const marginV = isVertical ? 180 : 68;
  const cues = project.cues
    .filter((cue) => {
      if (mode === "bilingual" || mode === "all") return true;
      if (mode === "source") return cue.role === "source";
      if (mode === "translation") return cue.role === "translation";
      return cue.language === mode;
    })
    .map((cue) => ({ cue, range: cueRange(cue, project.clips) }))
    .filter(
      (item): item is { cue: Cue; range: { inMs: number; outMs: number } } =>
        item.range !== null && item.cue.text.trim().length > 0,
    )
    .sort(
      (a, b) =>
        a.range.inMs - b.range.inMs ||
        (a.cue.role === "source" ? -1 : 1),
    );
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 1",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Source,PingFang SC,${sourceSize},&H00FFFFFF,&H000000FF,&H00121418,&H96000000,1,0,0,0,100,100,0,0,1,3,1.5,2,60,60,${marginV + (mode === "bilingual" ? 56 : 0)},1`,
    `Style: Translation,PingFang SC,${transSize},&H00DAE6DF,&H000000FF,&H00121418,&H96000000,0,0,0,0,100,100,0,0,1,2.5,1,2,60,60,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const lines = cues.map(({ cue, range }) => {
    const style = cue.role === "translation" ? "Translation" : "Source";
    const escaped = cue.text
      .replace(/\r/g, "")
      .replace(/\\/g, "\\\\")
      .replace(/\{/g, "\\{")
      .replace(/\}/g, "\\}")
      .replace(/\n/g, "\\N");
    return `Dialogue: 0,${formatAssTime(range.inMs)},${formatAssTime(range.outMs)},${style},,0,0,0,,${escaped}`;
  });
  return [...header, ...lines, ""].join("\n");
}

export function parseSrt(text: string, language: string): Cue[] {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  const cues: Cue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim().length > 0);
    if (lines.length < 2) continue;
    const timing = lines.find((line) => line.includes("-->"));
    if (!timing) continue;
    const [rawIn, rawOut] = timing.split("-->").map((part) => part.trim());
    const inMs = parseSrtTime(rawIn);
    const outMs = parseSrtTime(rawOut);
    if (inMs == null || outMs == null || outMs <= inMs) continue;
    const textLines = lines.slice(lines.indexOf(timing) + 1);
    cues.push({
      id: nid("cue"),
      groupId: nid("grp"),
      language,
      role: "source",
      text: textLines.join("\n"),
      offsetInClipMs: 0,
      durationMs: outMs - inMs,
      absoluteInMs: inMs,
      manualProof: false,
      stale: false,
      uncertain: false,
      origin: "import",
      quality: "source",
    });
  }
  if (cues.length === 0 && text.trim())
    throw new AppError("bad_srt", "没有解析到有效字幕");
  return cues;
}

function parseSrtTime(value: string | undefined): number | null {
  if (!value) return null;
  const match = value.match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!match) return null;
  return (
    Number(match[1]) * 3_600_000 +
    Number(match[2]) * 60_000 +
    Number(match[3]) * 1000 +
    Number(match[4].padEnd(3, "0").slice(0, 3))
  );
}

export function timelineDurationMs(clips: Clip[]): number {
  return clips.reduce(
    (end, clip) => Math.max(end, clip.timelineInMs + clipDurationMs(clip)),
    0,
  );
}
