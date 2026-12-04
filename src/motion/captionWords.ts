import type { SubtitleCue } from "./schema.js";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function speechText(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{White_Space}]/gu, "");
}

export function captionWordSpans(cue: SubtitleCue) {
  if (!cue.words?.length) return [];
  const points: Array<{ from: number; to: number }> = [];
  let normalized = "";
  for (const { segment, index } of graphemes.segment(cue.text)) {
    const text = speechText(segment);
    normalized += text;
    for (let i = 0; i < text.length; i++) points.push({ from: index, to: index + segment.length });
  }
  const spans = [];
  let cursor = 0;
  let end = cue.start;
  for (const [wordIndex, word] of cue.words.entries()) {
    const text = speechText(word.text);
    if (!text) continue;
    if (word.start < end || word.end <= word.start || word.end > cue.end ||
        !normalized.startsWith(text, cursor)) return [];
    const from = points[cursor].from;
    cursor += text.length;
    const to = points[cursor - 1].to;
    if (spans.length && from < spans[spans.length - 1].to) return [];
    spans.push({ from, to, start: word.start, end: word.end, wordIndex });
    end = word.end;
  }
  return cursor === normalized.length ? spans : [];
}

export function activeCaptionWord(spans: ReturnType<typeof captionWordSpans>, time: number) {
  return spans.find((span) => time >= span.start && time < span.end);
}

export function mergeCaptionTranscription(existing: SubtitleCue[], incoming: SubtitleCue[]) {
  const cues = [...existing];
  let applied = 0;
  for (const cue of incoming) {
    const at = cues.findIndex((item) => item.id === cue.id || (item.start < cue.end && cue.start < item.end));
    if (at < 0) {
      cues.push(cue);
    } else {
      const original = cues[at];
      if (original.text !== cue.text || original.start !== cue.start || original.end !== cue.end ||
          original.words?.length || !captionWordSpans(cue).length) continue;
      cues[at] = { ...original, words: cue.words };
    }
    applied++;
  }
  return { cues: applied ? cues.sort((a, b) => a.start - b.start) : existing, applied };
}
