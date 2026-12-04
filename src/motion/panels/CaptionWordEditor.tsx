import { useState } from "react";
import { captionWordSpans } from "../captionWords";
import type { SubtitleCue } from "../schema";

export function CaptionWordEditor({ cue, locked, onSeek, onSave }: {
  cue: SubtitleCue;
  locked: boolean;
  onSeek: (time: number) => void;
  onSave: (words: SubtitleCue["words"]) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const spans = captionWordSpans(cue);

  const save = () => {
    const lines = (draft ?? "").trim().split(/\r?\n/).filter((line) => line.trim());
    if (!lines.length) {
      onSave(undefined);
      setDraft(undefined);
      return;
    }
    const words = lines.map((line) => {
      const row = line.trim().match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(.+)$/);
      return row ? { start: Number(row[1]), end: Number(row[2]), text: row[3].trim() } : null;
    });
    const valid = words.filter((word) => word !== null);
    if (valid.length !== words.length || valid.length > 200 ||
        captionWordSpans({ ...cue, words: valid }).length !== valid.length) {
      setError("每行填写开始秒、结束秒和词语。词语须按顺序对应整句，时间须在字幕范围内且互不重叠。");
      return;
    }
    onSave(valid);
    setDraft(undefined);
  };

  return (
    <details className="grid gap-2 text-[12px]">
      <summary>{spans.length > 0 ? `词时间 · ${spans.length} 项` : "词时间"}</summary>
      {draft === undefined ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {spans.map((span) => (
            <button className="button small" type="button" key={span.wordIndex} onClick={() => onSeek(span.start)}>
              {cue.text.slice(span.from, span.to)} · {span.start.toFixed(3)}s
            </button>
          ))}
          <button className="button small" type="button" disabled={locked} onClick={() => {
            setError("");
            setDraft(spans.map(({ start, end, from, to }) => `${start} ${end} ${cue.text.slice(from, to)}`).join("\n"));
          }}>{spans.length ? "编辑词时间" : "设置词时间"}</button>
        </div>
      ) : (
        <div className="mt-2 grid gap-2">
          <label className="grid gap-1">
            开始秒、结束秒、词语，每行一项
            <textarea aria-label="逐词时间" value={draft} rows={3} disabled={locked}
              onChange={(event) => setDraft(event.target.value)} />
          </label>
          {error && <p className="warning" role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="button small" type="button" onClick={() => setDraft(undefined)}>取消</button>
            <button className="button primary small" type="button" disabled={locked} onClick={save}>保存词时间</button>
          </div>
        </div>
      )}
    </details>
  );
}
