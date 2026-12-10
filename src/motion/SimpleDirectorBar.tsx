import { useState } from "react";
import { RotateCcw, Send, Sparkles, Upload } from "lucide-react";

const QUICK_DIRECT_PRESETS: Array<{ label: string; prompt: string }> = [
  { label: "✨ 一键成片", prompt: "全自动一键成片：去掉静音停顿、加顶部不挡人标题并自动配乐" },
  { label: "✂️ 智能去静音", prompt: "去掉静音停顿并无缝合缝" },
  { label: "✂️ 剪掉前 2 秒", prompt: "剪掉前 2 秒" },
  { label: "📱 9:16 竖屏铺满", prompt: "改成 9:16 竖屏铺满" },
  { label: "🎯 人脸居中竖屏", prompt: "改成 9:16 人脸居中竖屏构图" },
  { label: "✨ 一键丝滑转场", prompt: "给所有镜头加上丝滑转场" },
  { label: "⚡ 节奏加快 1.2x", prompt: "加快 1.2 倍" },
  { label: "🎵 自动配乐避人声", prompt: "配一首轻快背景音乐并避让人声" },
];

export function SimpleDirectorBar({
  hasMedia,
  detectedSilenceCount,
  lastActionSummary,
  canUndo,
  onExecutePrompt,
  onUndo,
  onImportVideo,
}: {
  hasMedia: boolean;
  detectedSilenceCount: number;
  lastActionSummary: string | null;
  canUndo: boolean;
  onExecutePrompt: (prompt: string) => void;
  onUndo: () => void;
  onImportVideo: (file: File) => void;
}) {
  const [input, setInput] = useState("");

  const submit = (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text) return;
    onExecutePrompt(text);
    if (!raw) setInput("");
  };

  return (
    <div
      data-testid="simple-director-bar"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "10px 14px",
        borderRadius: 14,
        background: "rgba(24, 24, 28, 0.92)",
        border: "1px solid rgba(255, 255, 255, 0.12)",
        boxShadow: "0 10px 30px rgba(0, 0, 0, 0.35)",
      }}
    >
      <div className="row between wrap" style={{ gap: 8, fontSize: 12 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              color: "#7ee787",
              fontWeight: 600,
            }}
          >
            <Sparkles size={13} /> 极简直出模式 · 下发即直接执行
          </span>
          {hasMedia ? (
            <span className="muted">
              已加载视频{detectedSilenceCount > 0 ? ` · 检测到 ${detectedSilenceCount} 处真实静音停顿` : ""}
            </span>
          ) : (
            <label
              className="button subtle small"
              style={{ cursor: "pointer", padding: "2px 8px" }}
            >
              <Upload size={12} /> 导入本地视频开始
              <input
                type="file"
                accept="video/*,audio/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportVideo(f);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          )}
        </div>
        <div className="row" style={{ gap: 8 }}>
          {lastActionSummary && (
            <span style={{ color: "#64d2ff", maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              ✓ {lastActionSummary}
            </span>
          )}
          {canUndo && (
            <button
              type="button"
              className="button subtle small"
              onClick={onUndo}
              title="撤销上一步剪辑（Cmd+Z）"
            >
              <RotateCcw size={12} /> 撤销
            </button>
          )}
        </div>
      </div>

      <form
        className="row"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          type="text"
          style={{
            flex: 1,
            height: 38,
            padding: "0 12px",
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.16)",
            background: "rgba(255,255,255,0.06)",
            color: "#fff",
            fontSize: 13,
          }}
          placeholder="一句话直接剪辑：如「剪掉前3秒」「去掉静音停顿」「改成9:16竖屏铺满」「加快1.2倍」「加个标题『今日探店』」…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button
          type="submit"
          className="button primary"
          disabled={!input.trim()}
          style={{ height: 38, padding: "0 16px", whiteSpace: "nowrap" }}
        >
          <Send size={13} /> ⚡ 直接执行
        </button>
      </form>

      <div className="row wrap" style={{ gap: 6 }}>
        {QUICK_DIRECT_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            className="button subtle small"
            style={{ fontSize: 11, padding: "3px 9px", borderRadius: 999 }}
            onClick={() => submit(p.prompt)}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}
