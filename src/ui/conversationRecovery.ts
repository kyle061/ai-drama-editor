import type { ProductionTask } from "../core/workflow";
type RecoveryTask = Pick<
  ProductionTask,
  "id" | "state" | "projectId" | "input"
> & {
  steps: Pick<ProductionTask["steps"][number], "nodeId" | "requiresRetry">[];
};
export function speechFailure(task: RecoveryTask) {
  return (
    task.state === "paused" &&
    task.steps.some((s) => s.nodeId.startsWith("asr_") && s.requiresRetry)
  );
}
// Explicitly create a new task against the current saved project. Never mutate
// or pretend to complete the failed ASR receipt, and never carry its binding.
export function withoutSubtitlesRequest(
  task: RecoveryTask,
  binding: { providerId: string; model: string },
  requestId: string,
  framesAllowed: boolean,
) {
  if (!task.input.editor || !speechFailure(task))
    throw new Error("此消息没有可跳过的失败转写步骤");
  return {
    projectId: task.projectId,
    requestId,
    providerId: binding.providerId,
    providerModel: binding.model,
    parentTaskId: task.id,
    inspectFrames: !!task.input.editor.inspectFrames && framesAllowed,
    input: { ...task.input.editor.input, subtitles: false },
  };
}
