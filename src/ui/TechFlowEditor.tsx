import { useState } from "react";
import { cueRange } from "../core/subtitles";
import { formatTimecode } from "../core/time";
import type { Cue, CueStyle, Project } from "../core/types";

type EditAction = (
  route: string,
  body?: unknown,
  label?: string,
) => Promise<unknown>;

export function TechFlowEditor({
  project,
  busy,
  onAction,
  onSeek,
}: {
  project: Project;
  busy: boolean;
  onAction: EditAction;
  onSeek?: (atMs: number) => void;
}) {
  const pages = project.cues
    .flatMap((cue) => {
      const range = cueRange(cue, project.clips);
      const style = cue.style;
      return range && style?.animation === "tech-flow" && style.techFlow
        ? [{ cue, style, flow: style.techFlow, atMs: range.inMs }]
        : [];
    })
    .sort((a, b) => a.atMs - b.atMs);
  if (!pages.length) return null;
  return (
    <details className="tool-disclosure">
      <summary>科技流程图</summary>
      {pages.map(({ cue, style, flow, atMs }) => (
        <details className="tool-disclosure" key={cue.id}>
          <summary>
            {formatTimecode(atMs)} · 节点 {flow.firstStep}–
            {flow.firstStep + flow.nodes.length - 1}
          </summary>
          <FlowPageFields
            key={JSON.stringify([cue.text, flow])}
            cue={cue}
            style={style}
            flow={flow}
            busy={busy}
            onAction={onAction}
            onSeek={
              onSeek
                ? () => onSeek(atMs + Math.min(250, cue.durationMs / 2))
                : undefined
            }
          />
        </details>
      ))}
    </details>
  );
}

function FlowPageFields({
  cue,
  style,
  flow,
  busy,
  onAction,
  onSeek,
}: {
  cue: Cue;
  style: CueStyle;
  flow: NonNullable<CueStyle["techFlow"]>;
  busy: boolean;
  onAction: EditAction;
  onSeek?: () => void;
}) {
  const [title, setTitle] = useState(cue.text);
  const [nodes, setNodes] = useState(flow.nodes);
  const [accentColor, setAccentColor] = useState(flow.accentColor);
  const [stroke, setStroke] = useState(String(flow.strokeWidth));
  const [speed, setSpeed] = useState(String(flow.speed));
  const validLine = (value: string, limit: number) =>
    value.trim().length > 0 &&
    Array.from(value.trim()).length <= limit &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
  const canSave =
    !busy &&
    validLine(title, 60) &&
    nodes.every((node) => validLine(node, 28)) &&
    Number(stroke) >= 1.5 &&
    Number(stroke) <= 6 &&
    Number(speed) >= 0.5 &&
    Number(speed) <= 2.5;
  return (
    <form
      className="opening-title-form grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        void onAction("edit", {
          label: "编辑科技流程图",
          commands: [
            {
              type: "updateCue",
              cueId: cue.id,
              text: title.trim(),
              style: {
                ...style,
                techFlow: {
                  ...flow,
                  nodes: nodes.map((node) => node.trim()),
                  accentColor,
                  strokeWidth: Number(stroke),
                  speed: Number(speed),
                },
              },
            },
          ],
        });
      }}
    >
      {onSeek && (
        <button type="button" className="button" onClick={onSeek}>
          定位流程图
        </button>
      )}
      <label>
        流程图标题
        <input
          value={title}
          disabled={busy}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      {nodes.map((node, index) => (
        <label key={flow.firstStep + index}>
          节点 {flow.firstStep + index}
          <input
            value={node}
            disabled={busy}
            onChange={(event) => {
              const value = event.target.value;
              setNodes((previous) =>
                previous.map((label, i) => (i === index ? value : label)),
              );
            }}
          />
        </label>
      ))}
      <div className="grid grid-cols-3 gap-2">
        <label>
          线条颜色
          <input
            type="color"
            value={accentColor}
            disabled={busy}
            onChange={(event) => setAccentColor(event.target.value)}
          />
        </label>
        <label>
          线宽
          <input
            type="number"
            min={1.5}
            max={6}
            step="any"
            value={stroke}
            disabled={busy}
            onChange={(event) => setStroke(event.target.value)}
          />
        </label>
        <label>
          动效速度
          <input
            type="number"
            min={0.5}
            max={2.5}
            step="any"
            value={speed}
            disabled={busy}
            onChange={(event) => setSpeed(event.target.value)}
          />
        </label>
      </div>
      <p className="muted small">标题最多 60 个字符，节点最多 28 个字符。</p>
      <button type="submit" className="button" disabled={!canSave}>
        保存流程图
      </button>
    </form>
  );
}
