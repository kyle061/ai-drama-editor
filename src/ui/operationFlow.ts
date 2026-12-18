import type { OperationPreview } from "../core/edl";
import type { Project } from "../core/types";

export function needsOperationReview(route: string): boolean {
  return ["rough-cut", "scene-split", "fit-music", "opening-title", "restore-edl"].includes(route);
}

// User-initiated edits still use the same server-side validation and atomic save.
export async function resolveOperationResult(
  result: Project | OperationPreview | undefined,
  handlers: {
    confirm: (preview: OperationPreview) => Promise<Project>;
    discard?: (preview: OperationPreview) => Promise<void>;
    review?: (preview: OperationPreview) => Promise<Project | undefined>;
  },
): Promise<Project | undefined> {
  if (!result) return;
  if (!("kind" in result) || result.kind !== "operation-preview")
    return result as Project;
  if (handlers.review) return handlers.review(result);
  if (result.readOnly) {
    await handlers.discard?.(result);
    return;
  }
  return handlers.confirm(result);
}
