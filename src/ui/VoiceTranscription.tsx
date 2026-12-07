import { useRef, useState } from "react";
import { ArrowRight, Captions, Loader2 } from "lucide-react";
import type { Project } from "../core/types";
import type { ProductionTask } from "../core/workflow";
import { providerPermissions } from "../core/permissions";
import { api, type Bootstrap } from "./api";

export function VoiceTranscription({
  task,
  nodeId,
  sha256,
  project,
  bootstrap,
  disabled,
  onCreated,
}: {
  task: ProductionTask;
  nodeId: string;
  sha256: string;
  project: Project | null;
  bootstrap?: Bootstrap;
  disabled: boolean;
  onCreated: (task: ProductionTask) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [providerId, setProviderId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [language, setLanguage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<ProductionTask | null>(null);
  const request = useRef({ key: "", id: "" });
  const assets =
    project?.id === task.projectId
      ? project.assets.filter(
          (a) =>
            a.kind === "audio" &&
            a.status === "ready" &&
            a.hasAudio &&
            a.contentSha256 === sha256 &&
            project.clips.some(
              (c) => c.assetId === a.id && c.track === "audio",
            ),
        )
      : [];
  const providers =
    bootstrap?.settings.providers.filter(
      (p) =>
        p.enabled &&
        ["openai", "compatible", "local"].includes(p.kind) &&
        p.model &&
        (bootstrap.hasKeys[p.id] ||
          /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(p.baseUrl)) &&
        providerPermissions(bootstrap.settings.dataScope, p.id).audio,
    ) || [];
  const selectedAsset = assets.some((a) => a.id === assetId)
    ? assetId
    : assets[0]?.id || "";
  const selectedProvider = providers.some((p) => p.id === providerId)
    ? providerId
    : providers[0]?.id || "";
  const create = async () => {
    if (busy || disabled || !selectedAsset || !selectedProvider) return;
    setBusy(true);
    setError("");
    try {
      const body = {
        revision: task.revision,
        nodeId,
        assetId: selectedAsset,
        providerId: selectedProvider,
        language,
      };
      const key = JSON.stringify(body);
      if (request.current.key !== key)
        request.current = { key, id: crypto.randomUUID() };
      const next = await api<ProductionTask>(
        `/production/tasks/${task.id}/transcription`,
        { ...body, requestId: request.current.id },
      );
      setSaved(next);
      await onCreated(next);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "创建失败，请刷新检查任务列表后重试",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="mt-4 border-t border-[var(--line)] pt-4"
      aria-label="已审核配音生成字幕"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Captions size={16} />
            继续制作字幕
          </h4>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
            识别这段配音的真实时间戳，审核后预览加入字幕轨。
          </p>
        </div>
        {!expanded && (
          <button
            className="button"
            disabled={disabled}
            onClick={() => setExpanded(true)}
          >
            选择转写设置
            <ArrowRight size={15} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="mt-4 space-y-3">
          {assets.length === 0 ? (
            <p className="text-sm leading-6 text-[var(--muted)]">
              请先用上方“预览加入音频轨”确认导入这段配音，再选择转写设置。
            </p>
          ) : providers.length === 0 ? (
            <p className="text-sm leading-6 text-[var(--muted)]">
              请先在 AI 设置保存支持 OpenAI
              音频转写协议的服务和模型，并开启音频发送授权。
            </p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="min-w-0 text-xs text-[var(--muted)]">
                  配音素材
                  <select
                    className="mt-2 w-full min-w-0"
                    aria-label="字幕配音素材"
                    value={selectedAsset}
                    disabled={busy || !!saved}
                    onChange={(e) => setAssetId(e.target.value)}
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0 text-xs text-[var(--muted)]">
                  转写服务
                  <select
                    className="mt-2 w-full min-w-0"
                    aria-label="配音转写服务"
                    value={selectedProvider}
                    disabled={busy || !!saved}
                    onChange={(e) => setProviderId(e.target.value)}
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.model}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0 text-xs text-[var(--muted)]">
                  原音语言
                  <select
                    className="mt-2 w-full"
                    aria-label="配音转写语言"
                    value={language}
                    disabled={busy || !!saved}
                    onChange={(e) => setLanguage(e.target.value)}
                  >
                    <option value="">自动识别</option>
                    <option value="zh">中文</option>
                    <option value="en">英文</option>
                  </select>
                </label>
              </div>
              <p className="text-xs leading-5 text-[var(--muted)]">
                服务需返回 verbose_json
                分段时间戳。创建后进入待开始任务；开始时复核音频授权与预算，失败暂停，由你选择重试。费用以服务账单为准。
              </p>
              {!saved && (
                <button
                  className="button primary"
                  disabled={disabled || busy}
                  onClick={() => void create()}
                >
                  {busy ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Captions size={15} />
                  )}
                  创建字幕任务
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
              查看已保存字幕任务
              <ArrowRight size={15} />
            </button>
          )}
          {error && (
            <p className="text-sm text-[var(--danger)]" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function TranscriptionResult({
  output,
  canImport,
  onImport,
}: {
  output: unknown;
  canImport: boolean;
  onImport?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const receipt = output as {
    model?: string;
    result?: {
      segments?: {
        startMs: number;
        endMs: number;
        text: string;
        language: string;
      }[];
      cachedChunks?: number;
    };
  };
  const segments = receipt.result?.segments || [];
  return (
    <div className="mt-4 space-y-3">
      <p className="text-xs leading-5 text-[var(--muted)]">
        {receipt.model} · {segments.length} 句 · 复用{" "}
        {receipt.result?.cachedChunks || 0} 段缓存 · 费用及 Token 未提供
      </p>
      <p className="text-xs leading-5 text-[var(--muted)]">
        {onImport
          ? "以下为配音源时间；入轨时按当前片段裁切、分割位置映射。审核后可在字幕页继续校对。"
          : "以下为配音源时间。讲解字幕按段落位置自动编排。"}
      </p>
      <ol
        className="max-h-72 overflow-auto divide-y divide-[var(--line)]"
        aria-label="配音转写字幕"
      >
        {segments.map((s, i) => (
          <li key={i} className="grid gap-2 py-3 sm:grid-cols-[10rem_1fr]">
            <span className="font-mono text-xs tabular-nums text-[var(--muted)]">
              {(s.startMs / 1000).toFixed(3)}–{(s.endMs / 1000).toFixed(3)} s ·{" "}
              {s.language}
            </span>
            <span className="break-words text-sm leading-6">{s.text}</span>
          </li>
        ))}
      </ol>
      {onImport && (
        <button
          className="button primary"
          disabled={!canImport || busy || !segments.length}
          onClick={() => {
            setBusy(true);
            setError("");
            void onImport()
              .catch((e: unknown) =>
                setError(e instanceof Error ? e.message : "无法准备字幕预览"),
              )
              .finally(() => setBusy(false));
          }}
        >
          {busy ? <Loader2 size={15} className="spin" /> : <Captions size={15} />}
          预览加入字幕轨
        </button>
      )}
      {onImport && !canImport && (
        <p className="text-xs text-[var(--muted)]">
          完成此任务的人工审核后，可预览加入当前工程。
        </p>
      )}
      {error && (
        <p className="text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
