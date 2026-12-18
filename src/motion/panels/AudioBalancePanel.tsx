import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AudioBalanceResult } from "../audioBalance";
import type { MotionTimeline } from "../schema";

const measuredValue = (value: number | null, unit: string) => value === null ? "—" : `${value.toFixed(1)} ${unit}`;

export function AudioBalancePanel({ timeline, onBalance, onSeek, measureOnOpen = false, pending = false }: {
  timeline: MotionTimeline;
  onBalance: (apply: boolean) => Promise<AudioBalanceResult>;
  onSeek: (time: number) => void;
  measureOnOpen?: boolean;
  pending?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<{ result: AudioBalanceResult; applied: boolean }>();
  const opened = useRef(false);
  const active = timeline.audioTracks.some((track) => !track.muted && track.volume > 0);
  const current = useMemo(() => report && JSON.stringify(timeline.audioTracks) === JSON.stringify(report.result.timeline.audioTracks)
    ? report : undefined, [report, timeline.audioTracks]);

  const measure = useCallback(async (apply: boolean) => {
    if (busy || pending || !active) return;
    setBusy(true);
    setError("");
    try {
      const result = await onBalance(apply);
      setReport({ result, applied: apply });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法测量音轨响度。");
    } finally {
      setBusy(false);
    }
  }, [active, busy, onBalance, pending]);

  useEffect(() => {
    if (measureOnOpen && !pending && !opened.current) {
      opened.current = true;
      void measure(false);
    }
  }, [measureOnOpen, measure, pending]);

  return (
    <section className="audio-mixer-box" aria-label="音轨响度">
      {!measureOnOpen && <strong className="audio-mixer-title">逐轨响度</strong>}
      <div className="row wrap" style={{ gap: 6 }}>
        <button type="button" className="button subtle small" disabled={!active || busy || pending} onClick={() => void measure(false)}>测量音轨</button>
        <button type="button" className="button small" disabled={!active || busy || pending || timeline.lockedTracks?.audio}
          onClick={() => void measure(true)}>统一响度</button>
      </div>
      {pending && <p className="motion-empty-tip" role="status">等待导演改动保存…</p>}
      {busy && <p className="motion-empty-tip" role="status">正在测量所用音频区间…</p>}
      {error && <p className="motion-empty-tip" role="alert">{error}</p>}
      {current && (
        <>
          <p className="motion-empty-tip" role="status">
            {current.applied ? (current.result.changed ? "已保存音量调整" : "当前音轨没有需要保存的调整") : "已测量当前音轨"}。数值基于源区间和调整前音量。
          </p>
          {current.result.rows.map((row) => {
            const track = timeline.audioTracks.find(({ id }) => row.id === id);
            if (!track) return null;
            const adjustment = row.nextVolume > 0 && row.volume > 0
              ? `${(20 * Math.log10(row.nextVolume / row.volume)).toFixed(1)} dB` : "静音";
            return (
              <div className="audio-mixer-row" key={row.id}>
                <button type="button" className="qc-jump-btn" onClick={() => onSeek(track.start)}>{track.label || track.id}</button>
                {row.state === "measured" ? (
                  <div className="audio-balance-reading">
                    <span>响度 {measuredValue(row.integratedLufs, "LUFS")}</span>
                    <span>真峰 {measuredValue(row.truePeakDbtp, "dBTP")}</span>
                    <span>起伏 {measuredValue(row.loudnessRangeLu, "LU")}</span>
                    <span>{current.applied ? "调整" : "建议"} {adjustment}{row.limited ? " · 受峰值或音量上限限制" : ""}</span>
                  </div>
                ) : <span className="motion-empty-tip">{row.state === "silent" ? "静音" : "源区间无法测量"}</span>}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
