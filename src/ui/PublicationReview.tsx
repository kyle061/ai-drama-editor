import { useEffect, useRef, useState } from "react";
import { Check, Download } from "lucide-react";
import type {
  ProductionTask,
  PublishCopy,
  DeliveryRecord,
} from "../core/workflow";
import { api } from "./api";
import { PublicationJournal } from "./PublicationJournal";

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
  revision,
}: {
  output: unknown;
  canDownload: boolean;
  taskId: string;
  revision: number;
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
      {canDownload && (
        <DeliveryExport key={taskId} taskId={taskId} revision={revision} />
      )}
    </div>
  );
}

function DeliveryExport({
  taskId,
  revision,
}: {
  taskId: string;
  revision: number;
}) {
  const [at, setAt] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [record, setRecord] = useState<DeliveryRecord | null>(null);
  const [packages, setPackages] = useState<DeliveryRecord[]>([]);
  const packing = useRef<AbortController | null>(null);
  useEffect(() => () => packing.current?.abort(), []);
  useEffect(() => {
    let active = true;
    void api<DeliveryRecord[]>("/production/tasks/" + taskId + "/packages")
      .then((saved) => {
        if (!active) return;
        setPackages(saved);
        if (saved[0]) {
          setRecord(saved[0]);
          setAt(String(saved[0].coverAtMs / 1000));
        }
      })
      .catch((failure: unknown) => {
        if (active)
          setError(
            failure instanceof Error
              ? failure.message
              : "资料包记录读取失败，请刷新重试",
          );
      });
    return () => {
      active = false;
    };
  }, [taskId, revision]);
  return (
    <div className="mt-2 grid gap-3 rounded-lg border border-[var(--line)] p-4">
      <strong className="text-sm">发布资料包</strong>
      <p className="text-xs leading-6 text-[var(--muted)]">
        包含最近已导出的MP4、该次导出的SRT、成片截图、已审核文案与真实质量报告。封面文字单独提供，截图不叠字；候选质量问题仍需复核。仅本地打包，不对外发布。
      </p>
      {packages.length > 0 && (
        <label className="grid gap-2 text-xs">
          已保存资料包
          <select
            value={record?.id ?? ""}
            disabled={busy}
            onChange={(event) => {
              const saved = packages.find(
                (item) => item.id === event.target.value,
              );
              setRecord(saved ?? null);
              if (saved) setAt(String(saved.coverAtMs / 1000));
            }}
          >
            <option value="">选择已保存资料包</option>
            {packages.map((saved) => (
              <option key={saved.id} value={saved.id}>
                {new Date(saved.createdAt).toLocaleString()} · 封面
                {saved.coverAtMs / 1000}秒
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="grid gap-2 text-xs">
        封面源时间（秒）
        <input
          type="number"
          min={0}
          max={86400}
          step={0.001}
          value={at}
          disabled={busy}
          onChange={(event) => {
            setAt(event.target.value);
            setRecord(null);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-xs text-red-200">
          {error}
        </p>
      )}
      <button
        className="button justify-self-start"
        disabled={
          busy || at === "" || !Number.isFinite(Number(at)) || Number(at) < 0
        }
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          setError("");
          const controller = new AbortController();
          packing.current = controller;
          try {
            const saved = await api<DeliveryRecord>(
              "/production/tasks/" + taskId + "/packages",
              { revision, coverAtMs: Math.round(Number(at) * 1000) },
              undefined,
              controller.signal,
            );
            setRecord(saved);
            setPackages((current) => [
              saved,
              ...current.filter((item) => item.id !== saved.id),
            ]);
          } catch (failure) {
            setError(
              controller.signal.aborted
                ? "打包已取消；已保存的资料包保留，可以重新生成。"
                : failure instanceof Error
                  ? failure.message
                  : "资料包生成失败，请检查后重试",
            );
          } finally {
            packing.current = null;
            setBusy(false);
          }
        }}
      >
        {busy ? "正在检查成片并打包…" : "生成本地资料包"}
      </button>
      {busy && (
        <button
          className="button justify-self-start"
          onClick={() => packing.current?.abort()}
        >
          取消打包
        </button>
      )}
      <p className="text-xs text-[var(--muted)]">
        MP4上限1GB；先在专业编辑器导出，再创建并审核发布文案。工程变化时需基于新版本重新创建任务。
      </p>
      {record && (
        <>
          <p className="text-xs">
            {record.files.length + 1} 个文件 ·{" "}
            {(record.size / 1048576).toFixed(2)} MB · 封面{" "}
            {(record.coverAtMs / 1000).toFixed(3)} 秒
          </p>
          <p className="break-all font-mono text-xs text-[var(--muted)]">
            SHA-256: {record.sha256}
          </p>
          <a
            className="button primary justify-self-start"
            download={record.id + ".zip"}
            href={"/api/production/tasks/" + taskId + "/packages/" + record.id}
          >
            <Download size={16} />
            下载发布资料包
          </a>
          <PublicationJournal key={record.id} taskId={taskId} bundle={record} />
        </>
      )}
    </div>
  );
}
