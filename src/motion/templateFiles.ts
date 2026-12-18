import { parseMotionBundle } from "../shared/motionTemplates";

export async function readMotionBundleFile(file: File) {
  if (file.size > 2 * 1024 * 1024) throw new Error("模板或工程文件须小于 2 MB。");
  const parsed = parseMotionBundle(await file.text());
  if (!parsed.ok || !parsed.timeline) {
    throw new Error(parsed.error || "请选择 ClipForge 导出的模板或工程 JSON 文件。");
  }
  return { timeline: parsed.timeline, kind: parsed.kind };
}
