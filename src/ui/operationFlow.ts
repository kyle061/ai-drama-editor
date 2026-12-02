import type { OperationPreview } from "../core/edl";
import type { Project } from "../core/types";

export function needsOperationReview(route: string, body: unknown): boolean {
  return (
    route === "batch-edit" ||
    route === "rough-cut" ||
    route === "scene-split" ||
    route === "fit-music" ||
    route === "opening-title" ||
    route === "restore-edl" ||
    route === "translate" ||
    route === "transcribe" ||
    route === "production-captions" ||
    route === "production-assembly" ||
    route === "ai-edit" ||
    route === "saved-ai-edit" ||
    (route === "storyboard" &&
      typeof body === "object" &&
      body !== null &&
      "useAI" in body &&
      body.useAI === true)
  );
}

// A manual gesture authorizes this exact staged edit. Keep the server's atomic
// commit and history without interrupting the editor or rendering preview frames.
export async function resolveOperationResult(
  result: Project | OperationPreview | undefined,
  handlers: {
    confirm: (preview: OperationPreview) => Promise<Project>;
    review?: (preview: OperationPreview) => Promise<Project | undefined>;
  },
): Promise<Project | undefined> {
  if (!result) return;
  if (!("kind" in result) || result.kind !== "operation-preview")
    return result as Project;
  return handlers.review ? handlers.review(result) : handlers.confirm(result);
}
