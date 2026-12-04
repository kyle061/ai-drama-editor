import type { MotionClip, MotionTheme, MotionTimeline } from "./schema.js";

export type ProjectStylePreferences = NonNullable<MotionTimeline["stylePreferences"]>;

export interface WorkspacePreferences {
  defaultTheme: MotionTheme;
  defaultAccentColor: string;
  defaultFontFamily: NonNullable<ProjectStylePreferences["fontFamily"]>;
  notes?: string;
}

export function preferredMotionProps(
  props: MotionClip["props"],
  preferences: MotionTimeline["stylePreferences"],
): Record<string, string> {
  const patch: Record<string, string> = {};
  if (preferences?.accentColor && "accentColor" in props && props.accentColor !== preferences.accentColor) {
    patch.accentColor = preferences.accentColor;
  }
  if (preferences?.fontFamily && "fontFamily" in props && props.fontFamily !== preferences.fontFamily) {
    patch.fontFamily = preferences.fontFamily;
  }
  return patch;
}
