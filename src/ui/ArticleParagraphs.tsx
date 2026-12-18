import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Mic } from "lucide-react";
import { formatTimecode } from "../core/time";
import type { ArticleParagraphOptions, ProductionTask } from "../core/workflow";
import { api } from "./api";

export function ArticleParagraphs({
  taskId,
  operationId,
  disabled,
  onCreated,
}: {
  taskId: string;
  operationId: string;
  disabled: boolean;
  onCreated: (task: ProductionTask) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ segmentId: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ key: string; id: string }>();
  const route = `/production/tasks/${taskId}/paragraphs`;
  const options = useQuery({
    queryKey: ["article-paragraphs", taskId, operationId],
    queryFn: () => api<ArticleParagraphOptions>(route),
    enabled: open,
    retry: false,
  });
  const paragraphs = options.data?.paragraphs ?? [];
  const paragraph = paragraphs.find((row) => row.segmentId === draft?.segmentId) ?? paragraphs[0];
  const text = draft?.text ?? paragraph?.text ?? "";
  async function replace() {
    if (!paragraph || !options.data || busy) return;
    setBusy(true);
    setError("");
    const body = {
      segmentId: paragraph.segmentId,
      text,
      projectSha256: options.data.projectSha256,
    };
    const key = JSON.stringify(body);
    if (key !== request.current?.key) {
      request.current = { key, id: crypto.randomUUID() };
    }
    try {
      const saved = await api<ProductionTask>(route, {
        ...body,
        requestId: request.current.id,
      });
      await onCreated(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法重配段落");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="tool-disclosure mt-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>重配一段讲解</summary>
      {open && (
        <div className="mt-3 grid gap-3 text-sm">
          {options.isFetching && !paragraph && <p role="status">正在读取段落</p>}
          {options.error && (
            <p role="status">{options.error.message}</p>
          )}
          {paragraph && (
            <>
              <label className="grid gap-2">
                讲解段落
                <select
                  aria-label="讲解段落"
                  value={paragraph.segmentId}
                  disabled={busy || disabled}
                  onChange={(event) => {
                    const next = paragraphs.find((row) => row.segmentId === event.target.value);
                    if (next) setDraft({ segmentId: next.segmentId, text: next.text });
                    setError("");
                  }}
                >
                  {paragraphs.map((row, index) => (
                    <option key={row.segmentId} value={row.segmentId}>
                      第 {index + 1} 段 · {formatTimecode(row.startMs)}–{formatTimecode(row.endMs)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2">
                段落正文
                <textarea
                  aria-label="段落正文"
                  rows={3}
                  maxLength={2000}
                  value={text}
                  disabled={busy || disabled}
                  onChange={(event) => setDraft({ segmentId: paragraph.segmentId, text: event.target.value })}
                />
              </label>
              <div className="flex">
                <button
                  className="button primary"
                  disabled={busy || disabled || options.isError || !text.trim() || text.trim() === paragraph.text}
                  onClick={() => void replace()}
                >
                  {busy ? <Loader2 size={15} className="spin" /> : <Mic size={15} />}
                  重配此段
                </button>
              </div>
            </>
          )}
          {error && <p role="status">{error}</p>}
        </div>
      )}
    </details>
  );
}
