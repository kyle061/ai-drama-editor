import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Project, StyleTemplate } from "../core/types";
import { styleTemplates } from "./api";

export function StyleTemplatePanel({
  project,
  busy,
  onApply,
}: {
  project: Project | null;
  busy: boolean;
  onApply?: (template: StyleTemplate) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const [selectedAsset, setSelectedAsset] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const query = useQuery({ queryKey: ["style-templates"], queryFn: styleTemplates.list });
  const analyze = async () => {
    setWorking(true);
    setMessage("");
    try {
      const file = input.current?.files?.[0];
      const template = file
        ? await styleTemplates.analyze(file, file.name)
        : selectedAsset && project
          ? await styleTemplates.analyzeAsset(project.id, selectedAsset)
          : undefined;
      if (!template) throw new Error("请选择参考视频或当前工程中的视频素材");
      await queryClient.invalidateQueries({ queryKey: ["style-templates"] });
      if (file && input.current) input.current.value = "";
      setMessage(`已拆解 ${template.cutPointsMs.length} 个切点`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "模版拆解失败");
    } finally {
      setWorking(false);
    }
  };
  const remove = async (id: string) => {
    try {
      await styleTemplates.remove(id);
      await queryClient.invalidateQueries({ queryKey: ["style-templates"] });
      setMessage("已删除参考模版");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除模版失败");
    }
  };
  return (
    <section className="style-template-panel" aria-label="参考视频拆解模版">
      <div className="section-heading"><h2>参考视频模版</h2><span className="muted">Step 01</span></div>
      <p className="muted small">上传不超过 5 分钟的参考视频，提取镜头节奏、音乐节拍和画面风格。</p>
      <div className="row wrap">
        <input ref={input} type="file" accept="video/*" disabled={busy || working} />
        <select aria-label="选择工程视频素材" value={selectedAsset} onChange={(event) => { setSelectedAsset(event.target.value); if (input.current) input.current.value = ""; }} disabled={busy || working || !project}>
          <option value="">选择当前工程视频</option>
          {project?.assets.filter((asset) => asset.kind === "video" && asset.status === "ready").map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select>
        <button className="button primary" type="button" onClick={() => void analyze()} disabled={busy || working}>拆解模版</button>
      </div>
      {message && <p role="status" className="small">{message}</p>}
      {query.error && <p role="alert" className="warning">{query.error instanceof Error ? query.error.message : "模版读取失败"}</p>}
      <div className="style-template-list">
        {(query.data || []).map((template) => (
          <article key={template.id} className="style-template-card">
            <div className="row between"><strong>{template.name}</strong><button className="button subtle" type="button" onClick={() => void remove(template.id)}>删除</button></div>
            <p className="small">{template.cutPointsMs.length} 个切点 · 平均 {Math.round(template.avgCutDurationMs)}ms · {template.pace} · BPM {template.bpm ?? "无节拍"}</p>
            <p className="small">滤镜 {template.recommendedFilter} · 转场 {template.recommendedTransition}</p>
            {onApply && project && <button className="button" type="button" disabled={busy} onClick={() => onApply(template)}>套用模版生成方案</button>}
          </article>
        ))}
      </div>
    </section>
  );
}
