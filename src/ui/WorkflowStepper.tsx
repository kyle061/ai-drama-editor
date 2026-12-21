import { Sparkles } from "lucide-react";

export type WorkflowTarget =
  | "trends"
  | "editor"
  | "captions"
  | "music"
  | "tasks";

export interface WorkflowStep {
  id: string;
  number: string;
  label: string;
  target: WorkflowTarget;
  editorTool?: WorkflowTarget;
}

export const WORKFLOW_STEPS: WorkflowStep[] = [
  { id: "reference", number: "01", label: "参考模版", target: "trends" },
  { id: "edit", number: "02", label: "自动剪辑", target: "editor" },
  {
    id: "captions",
    number: "03",
    label: "字幕包装",
    target: "captions",
    editorTool: "captions",
  },
  {
    id: "music",
    number: "04",
    label: "语音配乐",
    target: "music",
    editorTool: "music",
  },
  {
    id: "export",
    number: "05",
    label: "质检导出",
    target: "tasks",
    editorTool: "tasks",
  },
];

export function workflowTargetForStep(step: WorkflowStep): WorkflowTarget {
  return step.target;
}

export function activeWorkflowStep(
  page: string,
  editorTool = "",
): string | undefined {
  if (page === "editor" && editorTool === "captions") return "captions";
  if (page === "editor" && editorTool === "music") return "music";
  if (page === "editor" && editorTool === "tasks") return "export";
  return WORKFLOW_STEPS.find((step) => step.target === page)?.id ||
    (page === "editor" ? "edit" : undefined);
}

export function WorkflowStepper({
  activeStep,
  disabled = false,
  onNavigate,
  onAutoEdit,
}: {
  activeStep?: string;
  disabled?: boolean;
  onNavigate: (step: WorkflowStep) => void;
  onAutoEdit: () => void;
}) {
  return (
    <div className="workflow-stepper" aria-label="引导式创作流程">
      <div className="workflow-step-list" role="list">
        {WORKFLOW_STEPS.map((step) => (
          <button
            key={step.id}
            type="button"
            className={
              "workflow-step " +
              (activeStep === step.id ? "active" : "")
            }
            role="listitem"
            aria-current={activeStep === step.id ? "step" : undefined}
            disabled={disabled}
            onClick={() => onNavigate(step)}
            title={`${step.number} ${step.label}`}
          >
            <span className="workflow-step-number">{step.number}</span>
            <span className="workflow-step-label">{step.label}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="workflow-auto-edit"
        disabled={disabled}
        onClick={onAutoEdit}
        title="打开 AI 剪辑规划"
      >
        <Sparkles size={15} aria-hidden="true" />
        <span>一键 AI 自动剪辑</span>
      </button>
    </div>
  );
}
