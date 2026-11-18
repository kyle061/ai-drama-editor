import { useState } from "react";
import { Check, Download } from "lucide-react";
import type { ProductionTask, PublishCopy } from "../core/workflow";

export function publicationValue(value: unknown): PublishCopy | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.title !== "string" ||
    typeof record.description !== "string" ||
    typeof record.coverText !== "string" ||
    !Array.isArray(record.hashtags) ||
    !record.hashtags.every((tag: unknown) => typeof tag === "string")
  )
    return null;
  return {
    title: record.title,
    description: record.description,
    coverText: record.coverText,
    hashtags: record.hashtags as string[],
  };
}

export function publicationForReview(task: ProductionTask, nodeId: string) {
  const node = task.workflow.nodes.find((item) => item.id === nodeId);
  const dependency = task.workflow.nodes.find(
    (item) =>
      node?.needs.includes(item.id) && item.toolId === "generate_publish_copy",
  );
  const output = task.steps.find(
    (step) => step.nodeId === dependency?.id,
  )?.output;
  if (!output || typeof output !== "object") return null;
  return publicationValue((output as Record<string, unknown>).result);
}

export function PublicationReview({
  initial,
  disabled,
  onApprove,
}: {
  initial: PublishCopy;
  disabled: boolean;
  onApprove: (copy: PublishCopy) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [tags, setTags] = useState(initial.hashtags.join(" "));
  return (
    <form
      className="mb-4 grid gap-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void onApprove({
          ...draft,
          hashtags: tags.trim().split(/\s+/u).filter(Boolean),
        });
      }}
    >
      <label className="grid gap-2">
        标题
        <input
          required
          maxLength={120}
          value={draft.title}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, title: event.target.value })
          }
        />
      </label>
      <label className="grid gap-2">
        简介
        <textarea
          required
          maxLength={2000}
          rows={4}
          value={draft.description}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, description: event.target.value })
          }
        />
      </label>
      <label className="grid gap-2">
        标签（空格分隔，不含 #，最多10个）
        <input
          required
          maxLength={409}
          value={tags}
          disabled={disabled}
          onChange={(event) => setTags(event.target.value)}
        />
      </label>
      <label className="grid gap-2">
        封面文字（最多40字）
        <input
          required
          maxLength={40}
          value={draft.coverText}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, coverText: event.target.value })
          }
        />
      </label>
      <p className="text-xs leading-6 text-[var(--muted)]">
        校对内容随本次审批保存，保留模型原稿与用量记录。下载后由你手动发布。
      </p>
      <button
        type="submit"
        className="button primary justify-self-start"
        disabled={disabled}
      >
        <Check size={16} />
        校对完成并批准
      </button>
    </form>
  );
}

export function ReviewedPublication({
  output,
  canDownload,
  taskId,
}: {
  output: unknown;
  canDownload: boolean;
  taskId: string;
}) {
  if (!output || typeof output !== "object") return null;
  const copy = publicationValue(
    (output as Record<string, unknown>).publishCopy,
  );
  if (!copy) return null;
  const download = () => {
    const content = `${copy.title}\n\n${copy.description}\n\n${copy.hashtags.map((tag) => "#" + tag).join(" ")}\n\n封面文字：${copy.coverText}\n`;
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = taskId + "-发布文案.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="mt-4 grid gap-3 border-t border-[var(--line)] pt-4 text-sm">
      <p className="text-xs font-semibold text-[var(--mint)]">已审核文案</p>
      <h4 className="break-words font-semibold">{copy.title}</h4>
      <p className="whitespace-pre-wrap break-words">{copy.description}</p>
      <p className="break-words text-[var(--muted)]">
        {copy.hashtags.map((tag) => "#" + tag).join(" ")}
      </p>
      <p className="break-words">封面文字：{copy.coverText}</p>
      {canDownload && (
        <button className="button justify-self-start" onClick={download}>
          <Download size={16} />
          下载发布文案
        </button>
      )}
    </div>
  );
}
