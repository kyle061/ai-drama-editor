import { useState } from "react";
import { Code2, Copy, ClipboardCheck } from "lucide-react";
import { api } from "./api";
import type { Project } from "../core/types";

export function BatchEditor({
  project,
  busy,
  onPrepare,
  onOpenChange,
}: {
  project: Project;
  busy: boolean;
  onPrepare: (request: unknown) => Promise<Project | undefined>;
  onOpenChange: (open: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [context, setContext] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (loading || busy) return;
    setLoading(true);
    setError("");
    setCopied(false);
    try {
      const value = await api<{ base: string }>(
        `/projects/${project.id}/batch-context`,
      );
      const text = JSON.stringify(value, null, 2);
      setContext(text);
      if (!draft.trim())
        setDraft(JSON.stringify({ base: value.base, ops: [] }, null, 2));
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      } catch {
        setError("剪贴板不可用，可展开下方工程上下文手动复制。");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取上下文失败");
    } finally {
      setLoading(false);
    }
  }
  async function prepare() {
    if (busy || loading) return;
    setError("");
    let value: unknown;
    try {
      value = JSON.parse(draft);
    } catch {
      setError("请输入完整JSON；不需要代码围栏。");
      return;
    }
    setLoading(true);
    try {
      await onPrepare(value);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "批次校验失败，工程未修改",
      );
    } finally {
      setLoading(false);
    }
  }
  return (
    <details
      className="mt-4 border-t border-[var(--line)] pt-3 text-xs"
      onToggle={(e) => {
        if (e.target === e.currentTarget) onOpenChange(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer text-[var(--muted)]">
        <Code2 size={14} className="mr-2 inline" />
        外部 AI 批量指令
      </summary>
      <div className="mt-3 max-h-80 overflow-y-auto space-y-3">
        <p className="leading-5 text-[var(--muted)]">
          复制当前工程上下文给外部助手，将返回的基础 MEP ops
          粘贴到这里。使用秒数和已登记素材；整批预览确认，一步撤销。
        </p>
        <button
          className="button"
          disabled={busy || loading}
          onClick={() => void copy()}
        >
          {copied ? <ClipboardCheck size={14} /> : <Copy size={14} />}{" "}
          {loading ? "正在处理…" : copied ? "上下文已复制" : "复制工程上下文"}
        </button>
        {context && (
          <details>
            <summary className="cursor-pointer text-[var(--muted)]">
              查看可复制的工程上下文
            </summary>
            <textarea
              aria-label="批量编辑工程上下文"
              className="mt-2 w-full font-mono text-xs"
              rows={6}
              value={context}
              readOnly
            />
          </details>
        )}
        <label className="block" htmlFor="batch-json">
          批量指令 JSON
        </label>
        <textarea
          id="batch-json"
          className="w-full resize-y font-mono text-xs leading-5"
          rows={7}
          value={draft}
          maxLength={2 * 1024 * 1024}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={'{"base":"复制上下文中的base","ops":[…]}'}
          disabled={loading || busy}
        />
        <p className="leading-5 text-[var(--muted)]">
          支持 cut、move、remove、add 和 set 的
          at／time／volume／box（画布像素）。move/add 可选当前画面轨编号（0
          为最上层）或
          top，最多四层；文件、HTML、旋转、动画和速度暂不支持。这不是完整 MEP
          文件协作服务。
        </p>
        {error && (
          <p role="alert" className="warning">
            {error}
          </p>
        )}
        <button
          className="button primary"
          disabled={loading || busy || !draft.trim()}
          onClick={() => void prepare()}
        >
          校验并预览整批操作
        </button>
      </div>
    </details>
  );
}
