import { CaptionLanguageSchema, type CaptionDisplayLanguage, type MotionTimeline, type SubtitleCue } from "./schema.js";

export function captionTranslation(cue: SubtitleCue, language: CaptionDisplayLanguage = "legacy") {
  return language === "legacy"
    ? { text: cue.translation ?? "", stale: cue.translationStale }
    : cue.translations?.[language];
}

export function setCaptionTranslation(cue: SubtitleCue, language: CaptionDisplayLanguage, text: string) {
  if (language === "legacy") return { ...cue, translation: text || undefined, translationStale: false };
  const translations = { ...cue.translations };
  if (text) translations[language] = { text };
  else delete translations[language];
  return { ...cue, translations: Object.keys(translations).length ? translations : undefined };
}

export function availableCaptionLanguages(timeline: MotionTimeline) {
  return (["legacy", ...CaptionLanguageSchema.options] as const).filter((language) =>
    timeline.subtitleTrack.some((cue) => captionTranslation(cue, language)?.text.trim()),
  );
}

export function markCaptionTranslationsStale(cue: SubtitleCue): SubtitleCue {
  if (!cue.translation && !cue.translations) return cue;
  const translations = { ...cue.translations };
  for (const language of CaptionLanguageSchema.options) {
    const translation = translations[language];
    if (translation) translations[language] = { ...translation, stale: true };
  }
  return {
    ...cue,
    ...(cue.translation ? { translationStale: true } : {}),
    ...(cue.translations ? { translations } : {}),
  };
}
