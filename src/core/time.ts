export function clipSpeed(clip: { speed?: number }): number {
  const s = clip.speed ?? 1;
  return Number.isFinite(s) && s > 0 ? s : 1;
}

export function clipDurationMs(clip: {
  sourceInMs: number;
  sourceOutMs: number;
  speed?: number;
}): number {
  const raw = Math.max(0, clip.sourceOutMs - clip.sourceInMs);
  const speed = clipSpeed(clip);
  return speed === 1 ? raw : Math.max(1, Math.round(raw / speed));
}

export function formatTimecode(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const value = Math.max(0, Math.round(Math.abs(ms)));
  const hours = Math.floor(value / 3_600_000);
  const minutes = Math.floor((value % 3_600_000) / 60_000);
  const seconds = Math.floor((value % 60_000) / 1000);
  const millis = value % 1000;
  const pad = (n: number, length = 2) => String(n).padStart(length, "0");
  return `${sign}${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`;
}

export function formatSrtTime(ms: number): string {
  return formatTimecode(ms).replace(".", ",");
}

export function frameSize(
  aspect: "9:16" | "16:9" | "1:1",
  preset: "1080" | "preview",
): { width: number; height: number } {
  if (preset === "preview") {
    if (aspect === "9:16") return { width: 540, height: 960 };
    if (aspect === "1:1") return { width: 720, height: 720 };
    return { width: 960, height: 540 };
  }
  if (aspect === "9:16") return { width: 1080, height: 1920 };
  if (aspect === "1:1") return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}
