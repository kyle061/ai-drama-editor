import type { ClipFilter, ClipFilterPreset } from "./types.js";

export interface ResolvedFilter {
  preset: ClipFilterPreset;
  label: string;
  brightness: number; // -1..1 (0 = normal)
  contrast: number; // 0..3 (1 = normal)
  saturation: number; // 0..3 (1 = normal)
}

export const FILTER_PRESETS: Record<
  ClipFilterPreset,
  Omit<ResolvedFilter, "preset">
> = {
  none: { label: "原片", brightness: 0, contrast: 1, saturation: 1 },
  cinema: { label: "电影质感", brightness: -0.04, contrast: 1.16, saturation: 0.9 },
  suspense: { label: "悬疑高对比", brightness: -0.07, contrast: 1.28, saturation: 0.72 },
  warm: { label: "暖调情感", brightness: 0.04, contrast: 1.06, saturation: 1.22 },
  cool: { label: "冷峻都市", brightness: -0.02, contrast: 1.12, saturation: 0.82 },
  bw: { label: "黑白回忆", brightness: 0, contrast: 1.22, saturation: 0 },
};

export function resolveFilter(filter?: ClipFilter | null): ResolvedFilter {
  if (!filter) return { preset: "none", ...FILTER_PRESETS.none };
  const base = FILTER_PRESETS[filter.preset] ?? FILTER_PRESETS.none;
  return {
    preset: filter.preset,
    label: base.label,
    brightness: filter.brightness ?? base.brightness,
    contrast: filter.contrast ?? base.contrast,
    saturation: filter.saturation ?? base.saturation,
  };
}

export function isNeutralFilter(filter?: ClipFilter | null): boolean {
  const f = resolveFilter(filter);
  return (
    Math.abs(f.brightness) < 0.005 &&
    Math.abs(f.contrast - 1) < 0.005 &&
    Math.abs(f.saturation - 1) < 0.005 &&
    f.preset === "none"
  );
}

export function filterToCss(filter?: ClipFilter | null): string {
  if (isNeutralFilter(filter)) return "none";
  const f = resolveFilter(filter);
  const parts: string[] = [];
  if (Math.abs(f.brightness) >= 0.005)
    parts.push(`brightness(${(1 + f.brightness).toFixed(2)})`);
  if (Math.abs(f.contrast - 1) >= 0.005)
    parts.push(`contrast(${f.contrast.toFixed(2)})`);
  if (Math.abs(f.saturation - 1) >= 0.005)
    parts.push(`saturate(${f.saturation.toFixed(2)})`);
  if (f.preset === "warm") parts.push("sepia(0.14)");
  if (f.preset === "cool") parts.push("hue-rotate(-8deg)");
  return parts.length ? parts.join(" ") : "none";
}

export function filterToFfmpeg(filter?: ClipFilter | null): string[] {
  if (isNeutralFilter(filter)) return [];
  const f = resolveFilter(filter);
  const vf: string[] = [
    `eq=brightness=${f.brightness.toFixed(3)}:contrast=${f.contrast.toFixed(3)}:saturation=${f.saturation.toFixed(3)}`,
  ];
  if (f.preset === "warm") {
    vf.push("colorbalance=rs=0.06:gs=0.02:bs=-0.05");
  } else if (f.preset === "cool") {
    vf.push("colorbalance=rs=-0.04:gs=0.01:bs=0.06");
  }
  return vf;
}
