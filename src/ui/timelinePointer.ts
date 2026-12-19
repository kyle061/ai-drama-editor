import { formatTimecode } from "../core/time";

export function formatPointerTimecode(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "--:--.--";
  return formatTimecode(ms).replace(/^00:/, "").slice(0, -1);
}
