import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { getDesktopBridge } from "../desktopBridge";
import {
  MusicAggregatorClient,
  type AggregatorMusicTrack,
  type AggregatorVerifyExportResponse,
} from "../../shared/musicAggregatorClient";

const LICENSE_BADGE_STYLE: Record<
  AggregatorMusicTrack["license_level"],
  { label: string; bg: string; color: string }
> = {
  A: { label: "A 级 · 可商用", bg: "rgba(16,185,129,0.18)", color: "#34d399" },
  B: { label: "B 级 · 需署名", bg: "rgba(59,130,246,0.18)", color: "#60a5fa" },
  C: { label: "C 级 · 仅试听", bg: "rgba(245,158,11,0.18)", color: "#fbbf24" },
  D: { label: "D 级 · 禁商用", bg: "rgba(239,68,68,0.18)", color: "#f87171" },
};

export function MusicAggregatorPanel({
  videoDurationSec,
  onAddMusicTrack,
}: {
  videoDurationSec: number;
  onAddMusicTrack: (track: AggregatorMusicTrack) => void;
}) {
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:3798");
  const [query, setQuery] = useState("lofi");
  const [commercialOnly, setCommercialOnly] = useState(true);
  const [bpmMin, setBpmMin] = useState("");
  const [bpmMax, setBpmMax] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [tracks, setTracks] = useState<AggregatorMusicTrack[]>([]);
  const [previewTrack, setPreviewTrack] = useState<AggregatorMusicTrack | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [addedTracks, setAddedTracks] = useState<AggregatorMusicTrack[]>([]);
  const [verifyResult, setVerifyResult] =
    useState<AggregatorVerifyExportResponse | null>(null);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.getMusicAggregatorUrl) return;
    void bridge
      .getMusicAggregatorUrl()
      .then((info) => {
        if (info?.url) setBaseUrl(info.url);
      })
      .catch(() => undefined);
  }, []);

  const client = useMemo(() => new MusicAggregatorClient(baseUrl), [baseUrl]);

  const handleSearch = async () => {
    setLoading(true);
    setError(null);
    setActionNotice(null);
    try {
      const resp = await client.search({
        q: query.trim() || "lofi",
        commercialOnly,
        bpmMin: bpmMin ? Number(bpmMin) : undefined,
        bpmMax: bpmMax ? Number(bpmMax) : undefined,
        limit: 12,
      });
      setTracks(resp.results || []);
      setPartialWarning(
        resp.partial_warning
          ? `${resp.partial_warning}（${(resp.partial_sources || []).join(", ")}）`
          : null,
      );
    } catch (err) {
      setError(
        `无法连接本地 Go 音乐聚合服务 (${baseUrl})：${
          err instanceof Error ? err.message : String(err)
        }。请先启动 music-aggregator Sidecar。`,
      );
    } finally {
      setLoading(false);
    }
  };

  const handleAddTrack = async (track: AggregatorMusicTrack) => {
    setActionNotice(null);
    try {
      const res = await client.addToTimeline({
        track,
        video_duration_sec: Math.max(5, videoDurationSec),
        fade_out_sec: 2.0,
      });
      if (!res.ok) {
        const msg =
          typeof res.body?.message === "string"
            ? res.body.message
            : "该曲目授权等级不允许加入时间线，请更换 A/B 级商用曲目";
        setActionNotice(`已拦截 (${res.status})：${msg}`);
        return;
      }
      onAddMusicTrack(track);
      setAddedTracks((prev) => [...prev.filter((t) => t.id !== track.id), track]);
      setActionNotice(
        `已加入时间线（铺满全片 + 2s 淡出）：${track.title}${
          track.attribution ? ` · 署名：${track.attribution}` : ""
        }`,
      );
    } catch (err) {
      setActionNotice(
        `入轨校验失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleVerifyExport = async () => {
    try {
      const res = await client.verifyExport(
        addedTracks.map((t) => ({
          id: t.id,
          source: t.source,
          source_id: t.source_id,
          title: t.title,
          artist: t.artist,
          license: t.license,
          license_level: t.license_level,
          attribution: t.attribution || "",
        })),
      );
      setVerifyResult(res);
    } catch (err) {
      setActionNotice(
        `导出前配乐授权复核失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  return (
    <div className="music-aggregator-panel" data-testid="music-aggregator-panel">
      <div className="row between wrap" style={{ gap: 8, marginBottom: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <Music2 size={15} />
          <strong>在线配乐库（Go Sidecar · REST）</strong>
        </div>
        <span className="mono small muted">{baseUrl}</span>
      </div>

      <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
        <input
          type="text"
          style={{ flex: 1, minWidth: 160 }}
          placeholder="搜索情绪/风格/关键词，如 lofi、古风、chill…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void handleSearch();
          }}
        />
        <input
          type="number"
          style={{ width: 72 }}
          placeholder="BPM起"
          value={bpmMin}
          onChange={(e) => setBpmMin(e.target.value)}
        />
        <input
          type="number"
          style={{ width: 72 }}
          placeholder="BPM止"
          value={bpmMax}
          onChange={(e) => setBpmMax(e.target.value)}
        />
        <label className="row small" style={{ gap: 4, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={commercialOnly}
            onChange={(e) => setCommercialOnly(e.target.checked)}
          />
          仅可商用 (A/B)
        </label>
        <button
          type="button"
          className="button primary small"
          disabled={loading}
          onClick={() => void handleSearch()}
        >
          {loading ? <RefreshCw size={13} /> : <Search size={13} />}
          搜索配乐
        </button>
      </div>

      {partialWarning && (
        <div className="row small" style={{ gap: 6, color: "#fbbf24", marginBottom: 6 }}>
          <AlertTriangle size={13} />
          <span>{partialWarning}</span>
        </div>
      )}

      {error && (
        <div className="small" style={{ color: "#f87171", marginBottom: 8 }}>
          {error}
        </div>
      )}

      {actionNotice && (
        <div
          className="small"
          style={{
            padding: "6px 10px",
            borderRadius: 8,
            background: "rgba(59,130,246,0.12)",
            marginBottom: 8,
          }}
        >
          {actionNotice}
        </div>
      )}

      {previewTrack && (previewTrack.stream_url || previewTrack.preview_url) && (
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            background: "rgba(255,255,255,0.04)",
            marginBottom: 8,
          }}
        >
          <div className="row between small" style={{ marginBottom: 4 }}>
            <strong>正在试听：{previewTrack.title} — {previewTrack.artist}</strong>
            {previewTrack.preview_notice && (
              <span style={{ color: "#fbbf24" }}>{previewTrack.preview_notice}</span>
            )}
          </div>
          <audio
            controls
            autoPlay
            style={{ width: "100%", height: 32 }}
            src={previewTrack.stream_url || previewTrack.preview_url}
          />
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
        {tracks.map((tr) => {
          const badge = LICENSE_BADGE_STYLE[tr.license_level] || LICENSE_BADGE_STYLE.C;
          return (
            <div
              key={tr.id}
              className="row between wrap"
              style={{
                gap: 8,
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid rgba(255,255,255,0.08)",
                background: "rgba(255,255,255,0.02)",
              }}
            >
              <div style={{ minWidth: 160, flex: 1 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <strong className="small">{tr.title}</strong>
                  <span
                    className="small"
                    style={{
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: badge.bg,
                      color: badge.color,
                      fontSize: 11,
                    }}
                  >
                    {badge.label}
                  </span>
                </div>
                <div className="muted small mono" style={{ fontSize: 11 }}>
                  {tr.artist} · {tr.source} · {Math.round(tr.duration_sec)}s ·{" "}
                  {tr.bpm_label || (tr.bpm ? `${Math.round(tr.bpm)} BPM` : "未知")}
                </div>
                {tr.preview_notice && (
                  <div className="small" style={{ color: "#fbbf24", fontSize: 11 }}>
                    {tr.preview_notice}
                  </div>
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="button subtle small"
                  onClick={() => setPreviewTrack(tr)}
                >
                  <Play size={12} /> 试听
                </button>
                <button
                  type="button"
                  className={tr.can_add_to_timeline ? "button primary small" : "button subtle small"}
                  onClick={() => void handleAddTrack(tr)}
                >
                  <Plus size={12} /> 加入时间线
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {addedTracks.length > 0 && (
        <div className="row between wrap" style={{ marginTop: 10, gap: 8 }}>
          <button
            type="button"
            className="button subtle small"
            onClick={() => void handleVerifyExport()}
          >
            <ShieldCheck size={13} /> 导出前配乐授权复核 ({addedTracks.length} 首)
          </button>
          {verifyResult && (
            <span
              className="row small"
              style={{
                gap: 4,
                color: verifyResult.export_allowed ? "#34d399" : "#f87171",
              }}
            >
              {verifyResult.export_allowed ? (
                <>
                  <CheckCircle2 size={13} /> 全部配乐授权合规，允许导出
                </>
              ) : (
                <>
                  <ShieldAlert size={13} /> 存在不合规或缺少署名配乐，已阻止导出
                </>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
