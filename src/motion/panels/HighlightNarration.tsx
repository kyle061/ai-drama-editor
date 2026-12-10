import { useEffect, useState } from "react";
import { api, type Bootstrap } from "../../ui/api";
import type { MepBatchRequest } from "../../shared/mepProtocol";

type HighlightPlan = Extract<MepBatchRequest["ops"][number], { op: "keepSemanticHighlights" }>;
export type NarrationInput = {
  segmentId: string;
  text: string;
  providerId: string;
  voice: string;
  speed: number;
};

export function HighlightNarration({ plan, busy, disabled, onOpen, onPrepare }: {
  plan: HighlightPlan;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
  onPrepare: (input: NarrationInput) => void;
}) {
  const [open, setOpen] = useState(false);
  const [providers, setProviders] = useState<Bootstrap["settings"]["providers"]>();
  const [error, setError] = useState("");
  const [segmentId, setSegmentId] = useState("");
  const [providerId, setProviderId] = useState("");
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState(1);
  const selected = plan.selected.filter(({ id }) => !plan.selectedIds || plan.selectedIds.includes(id));
  const segment = selected.find((item) => item.id === segmentId) ?? selected[0];
  const provider = providers?.find((item) => item.id === providerId) ?? providers?.[0];
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setError("");
    void api<Bootstrap>("/bootstrap", undefined, undefined, abort.signal).then((result) => {
      if (!abort.signal.aborted) setProviders(result.settings.providers.filter((item) =>
        item.enabled && item.supportsSpeech && item.model.trim()));
    }, (reason) => {
      if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : "无法读取配音服务。");
    });
    return () => abort.abort();
  }, [open]);
  return (
    <details className="motion-review-narration" onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (event.currentTarget.open) onOpen();
    }}>
      <summary>片段配音{plan.narration?.length ? ` · 已生成 ${plan.narration.length} 段` : ""}</summary>
      {open && (
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !disabled && provider && segment) {
            onPrepare({ providerId: provider.id, segmentId: segment.id, text, speed, voice });
          }
        }}>
          {error && <p role="alert">{error}</p>}
          {!providers && !error && <p role="status">正在读取已启用的配音服务…</p>}
          {providers?.length === 0 && <p>请在 AI 设置中启用支持语音合成的模型，并授权发送文字。</p>}
          {provider && segment && (
            <fieldset disabled={busy || disabled}>
              <div className="motion-smart-options">
                <label>配音片段<select value={segment.id} onChange={(event) => setSegmentId(event.target.value)}>
                  {selected.map((item, index) => <option key={item.id} value={item.id}>
                    {index + 1}. 源视频 {item.sourceStart.toFixed(2)}–{item.sourceEnd.toFixed(2)} 秒
                  </option>)}
                </select></label>
                <label>配音服务<select value={provider.id} onChange={(event) => setProviderId(event.target.value)}>
                  {providers?.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
                </select></label>
                <label>音色 ID<input value={voice} onChange={(event) => setVoice(event.target.value)}
                  required maxLength={100} pattern="[a-zA-Z0-9_.:\\-]{1,100}" /></label>
              </div>
              <label>配音文案<textarea value={text} required maxLength={3000} rows={2}
                onChange={(event) => setText(event.target.value)} /></label>
              <div className="row wrap">
                <label>语速<input type="number" value={Number.isNaN(speed) ? "" : speed} min={0.25} max={4}
                  step={0.05} required onChange={(event) => setSpeed(event.target.valueAsNumber)} /></label>
                <button type="submit" className="button subtle small" disabled={!text.trim() || !voice.trim()}>
                  {busy ? "生成配音中…" : "生成配音并试听"}
                </button>
              </div>
            </fieldset>
          )}
          {plan.narration?.filter(({ segmentId: id }) => selected.some((item) => item.id === id))
            .map((item) => <label key={item.segmentId}>
              片段 {selected.findIndex(({ id }) => id === item.segmentId) + 1} · {item.durationSec.toFixed(2)} 秒 · {item.model}
              <audio controls preload="none" src={item.src} />
            </label>)}
        </form>
      )}
    </details>
  );
}
