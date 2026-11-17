import { createProjectData } from "../core/content.js";
import { migrateEdl, restoreEdlContent } from "../core/protocol.js";
import type { MediaAsset } from "../core/types.js";
import { renderProject } from "./media.js";
/** EDL owns edit decisions; the local registry alone resolves stable IDs to files. */
export async function renderEdl(
  input: unknown,
  assets: MediaAsset[],
  directory: string,
  signal: AbortSignal,
  progress: (value: number, phase: string) => void,
) {
  const edl = migrateEdl(input);
  const p = createProjectData({
    name: edl.project.name,
    mode: "edit",
    aspect: "16:9",
    directory,
    now: new Date().toISOString(),
  });
  p.id = edl.project.id;
  p.assets = structuredClone(assets);
  restoreEdlContent(p, edl);
  return renderProject(p, signal, progress);
}
