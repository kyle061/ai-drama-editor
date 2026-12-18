import type { MotionClip, MotionTheme, MotionTimeline } from "./schema.js";

export type ProjectStylePreferences = NonNullable<MotionTimeline["stylePreferences"]>;
export type MotionAppearance = Omit<ProjectStylePreferences, "notes">;

export const MOTION_FONT_LABELS = {
  "sf-pro": "系统无衬线",
  pingfang: "苹方",
  serif: "衬线",
  mono: "等宽",
};

export const MOTION_FONT_STACKS: Record<keyof typeof MOTION_FONT_LABELS, string> = {
  "sf-pro": '"SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
  pingfang: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  serif: '"Songti SC", "Noto Serif SC", Georgia, serif',
  mono: '"SF Mono", ui-monospace, Menlo, Consolas, monospace',
};

export interface WorkspacePreferences {
  defaultTheme: MotionTheme;
  defaultAccentColor: string;
  defaultFontFamily: NonNullable<ProjectStylePreferences["fontFamily"]>;
  defaultAnimationSpeed?: number;
  defaultStrokeWidth?: number;
  notes?: string;
}

export function motionAppearanceOf(props: MotionClip["props"]): MotionAppearance {
  return {
    accentColor: "accentColor" in props ? props.accentColor : props.after.accentColor,
    fontFamily: props.fontFamily ?? "sf-pro",
    animationSpeed: props.animationSpeed ?? 1,
    ...("nodes" in props ? { strokeWidth: props.strokeWidth ?? 3 } : {}),
  };
}

export function describeMotionAppearanceChange(before: MotionClip, after: MotionClip): string {
  if (before.component !== after.component) return "";
  const old = motionAppearanceOf(before.props);
  const next = motionAppearanceOf(after.props);
  const changes: string[] = [];
  if (old.accentColor !== next.accentColor) changes.push(`强调色 ${old.accentColor ?? "模板默认"} → ${next.accentColor ?? "模板默认"}`);
  if (before.props.fontFamily !== after.props.fontFamily) {
    const family = (value: MotionAppearance["fontFamily"]) => value ? MOTION_FONT_LABELS[value] : "模板默认";
    changes.push(`字体 ${family(before.props.fontFamily)} → ${family(after.props.fontFamily)}`);
  }
  if (old.animationSpeed !== next.animationSpeed) changes.push(`动画 ${old.animationSpeed}× → ${next.animationSpeed}×`);
  if (old.strokeWidth !== next.strokeWidth) changes.push(`线宽 ${old.strokeWidth} → ${next.strokeWidth}`);
  return changes.join(" · ");
}

export function preferredMotionProps(
  props: MotionClip["props"],
  preferences: MotionAppearance | undefined,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (preferences?.accentColor && "accentColor" in props && props.accentColor !== preferences.accentColor) {
    patch.accentColor = preferences.accentColor;
  }
  if (preferences?.accentColor && "after" in props && props.after.accentColor !== preferences.accentColor) {
    patch.after = { ...props.after, accentColor: preferences.accentColor };
  }
  if (preferences?.fontFamily && props.fontFamily !== preferences.fontFamily) {
    patch.fontFamily = preferences.fontFamily;
  }
  if (preferences?.animationSpeed !== undefined && (props.animationSpeed ?? 1) !== preferences.animationSpeed) {
    patch.animationSpeed = preferences.animationSpeed;
  }
  if (preferences?.strokeWidth !== undefined && "nodes" in props && (props.strokeWidth ?? 3) !== preferences.strokeWidth) {
    patch.strokeWidth = preferences.strokeWidth;
  }
  return patch;
}
