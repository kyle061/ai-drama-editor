import type { MotionClip, MotionTimeline } from "./schema";

export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document !== "undefined") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(textarea);
    return ok;
  }

  return false;
}

export function buildLocalEditPrompt(
  clip: MotionClip,
  timeline: MotionTimeline,
): string {
  return [
    `请根据 GEMINI.md 规范，仅对当前工程《${timeline.title}》中的指定动效镜头进行局部修改：`,
    `- 目标镜头 ID: ${clip.id}`,
    `- 时间区间: ${clip.start.toFixed(2)}s – ${clip.end.toFixed(2)}s（保持起止时间不变，禁止破坏前后轨道对齐）`,
    `- 组件类型: ${clip.component}`,
    `- 当前参数 JSON:`,
    "```json",
    JSON.stringify(clip, null, 2),
    "```",
    "",
    "修改要求：",
    "1. 【在此填写你的文案、配色或组件调整要求】",
    "2. 修改后请运行时间轴校验并生成工程快照。",
  ].join("\n");
}
