import { useRef, useState } from "react";
import { ArrowRight, Loader2, Mic } from "lucide-react";
import type { ProductionTask } from "../core/workflow";
import { providerPermissions } from "../core/permissions";
import { api, type Bootstrap } from "./api";

export function ScriptNarration({
  task,
  nodeId,
  bootstrap,
  disabled,
  onCreated,
}: {
  task: ProductionTask;
  nodeId: string;
  bootstrap?: Bootstrap;
  disabled: boolean;
  onCreated: (task: ProductionTask) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [providerId, setProviderId] = useState("");
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<ProductionTask | null>(null);
  const request = useRef({ key: "", id: "" });
  const providers =
    bootstrap?.settings.providers.filter(
      (p) =>
        p.enabled &&
        p.supportsSpeech &&
        p.model &&
        (bootstrap.hasKeys[p.id] ||
          /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(p.baseUrl)) &&
        providerPermissions(bootstrap.settings.dataScope, p.id).text,
    ) || [];
  const selected = providerId || providers[0]?.id || "";
  const ready =
    providers.some((p) => p.id === selected) &&
    /^[a-zA-Z0-9_.:-]{1,100}$/.test(voice) &&
    Number.isFinite(speed) &&
    speed >= 0.25 &&
    speed <= 4;

  const create = async () => {
    if (busy || disabled || !ready) return;
    setBusy(true);
    setError("");
    try {
      // Creation is durable and does not submit a paid request. The new task
      // remains pending until its normal explicit start action.
      const body = {
        revision: task.revision,
        nodeId,
        providerId: selected,
        voice,
        speed,
      };
      const key = JSON.stringify(body);
      if (request.current.key !== key)
        request.current = { key, id: crypto.randomUUID() };
      const next = await api<ProductionTask>(
        `/production/tasks/${task.id}/narration`,
        { ...body, requestId: request.current.id },
      );
      setSaved(next);
      await onCreated(next);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "创建失败，请刷新任务列表检查，不会自动重试",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="mt-4 rounded-lg border border-[var(--mint)]/25 p-4"
      aria-label="已审核脚本生成配音"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Mic size={16} />
            继续制作配音
          </h4>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
            使用已审核的旁白全文，保存脚本来源；配音仍可试听、审核和预览入轨。
          </p>
        </div>
        {!expanded && (
          <button
            className="button"
            disabled={disabled}
            onClick={() => setExpanded(true)}
          >
            选择配音设置
            <ArrowRight size={15} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="mt-4 space-y-3">
          {providers.length === 0 ? (
            <p className="text-sm leading-6 text-[var(--muted)]">
              请先在 AI
              设置保存支持语音合成的服务、模型及文字授权。当前仅文字模型不能用于配音。
            </p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="min-w-0 text-xs text-[var(--muted)]">
                  语音服务
                  <select
                    className="mt-2 w-full min-w-0"
                    value={selected}
                    disabled={busy || !!saved}
                    onChange={(e) => setProviderId(e.target.value)}
                    aria-label="脚本配音服务"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.model}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0 text-xs text-[var(--muted)]">
                  音色 ID
                  <input
                    className="mt-2 w-full"
                    value={voice}
                    maxLength={100}
                    disabled={busy || !!saved}
                    onChange={(e) => setVoice(e.target.value)}
                    placeholder="填写服务支持的音色"
                    aria-label="脚本配音音色"
                  />
                </label>
                <label className="min-w-0 text-xs text-[var(--muted)]">
                  语速
                  <input
                    className="mt-2 w-full"
                    type="number"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={speed}
                    disabled={busy || !!saved}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    aria-label="脚本配音语速"
                  />
                </label>
              </div>
              <p className="text-xs leading-5 text-[var(--muted)]">
                创建后进入待开始任务。开始时复核服务授权与预算，失败暂停；超过3000字会提示调整，不会截断旁白。
              </p>
              {!saved && (
                <button
                  className="button primary"
                  disabled={disabled || busy || !ready}
                  onClick={() => void create()}
                >
                  {busy ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Mic size={15} />
                  )}
                  创建配音任务
                </button>
              )}
            </>
          )}
          {saved && (
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void onCreated(saved)}
            >
              查看已创建的配音任务
              <ArrowRight size={15} />
            </button>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-200">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
