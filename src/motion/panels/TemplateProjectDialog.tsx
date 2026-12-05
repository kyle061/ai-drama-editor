import { useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Modal } from "../../ui/Modal";
import { createTemplateProject, inspectTemplateEmptySlots, previewTemplate, type MotionTemplatePreset } from "../../shared/motionTemplates";
import type { MotionTimeline } from "../schema";
import { TemplatePreviewPlayer } from "./TemplatePreviewPlayer";

export type TemplateProjectSource =
  | { preset: MotionTemplatePreset }
  | { style: MotionTimeline; fileName: string };

export function TemplateProjectDialog({ source, initialTitle, onClose, onCreate, onUsePhotoStory }: {
  source: TemplateProjectSource;
  initialTitle: string;
  onClose: () => void;
  onCreate: (timeline: MotionTimeline) => Promise<void>;
  onUsePhotoStory?: () => void;
}) {
  const preset = "preset" in source ? source.preset : undefined;
  const sourceName = "preset" in source ? source.preset.name : source.style.title;
  const [title, setTitle] = useState(initialTitle.trim() || sourceName);
  const [music, setMusic] = useState(false);
  const [showDemo, setShowDemo] = useState(Boolean(preset));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const creating = useRef(false);
  const draft = useMemo(() => {
    if (onUsePhotoStory) return {};
    try {
      return { timeline: createTemplateProject("preset" in source ? source.preset : source.style, title.trim() || sourceName) };
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : "模板无法使用。" };
    }
  }, [source, sourceName, title, onUsePhotoStory]);
  const demo = useMemo(() => preset ? previewTemplate(preset.id) : undefined, [preset]);
  const preview = showDemo && demo ? demo : draft.timeline;
  const slots = draft.timeline ? inspectTemplateEmptySlots(draft.timeline) : [];
  const hasMusic = Boolean(draft.timeline?.audioTracks.length);

  const create = async () => {
    if (!draft.timeline || !title.trim() || creating.current) return;
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      await onCreate(music ? draft.timeline : { ...draft.timeline, audioTracks: [] });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法从模板创建工程。");
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };
  const close = () => { if (!creating.current) onClose(); };

  return (
    <Modal title="从模板新建" className="template-project-dialog" onClose={close}>
      <form onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <div className="template-project-layout">
          <section className="template-project-preview" aria-label="模板预览">
            {demo && !onUsePhotoStory && (
              <div className="template-preview-switch" role="group" aria-label="预览内容">
                <button type="button" className="button subtle small" aria-pressed={showDemo}
                  onClick={() => setShowDemo(true)}>演示</button>
                <button type="button" className="button subtle small" aria-pressed={!showDemo}
                  onClick={() => setShowDemo(false)}>新工程</button>
              </div>
            )}
            {preview && (
              <TemplatePreviewPlayer key={showDemo ? "demo" : "draft"} timeline={preview}
                end={preview.durationSec} maxWidth={320} maxHeight={280} />
            )}
          </section>
          <section className="template-project-settings" aria-label="工程规格">
            <h3>{sourceName}</h3>
            {preset && <p>{preset.description}</p>}
            <dl className="template-project-spec">
              <dt>类型</dt><dd>{preset?.category ?? "样式模板"}</dd>
              {preset && <><dt>编号</dt><dd className="mono">{preset.id}</dd></>}
              <dt>来源</dt><dd>{"fileName" in source ? source.fileName : "ClipForge 内置"}</dd>
              {draft.timeline && (
                <>
                  <dt>画幅</dt>
                  <dd className="mono">
                    {draft.timeline.width} × {draft.timeline.height} · {draft.timeline.fps} fps
                  </dd>
                </>
              )}
              {onUsePhotoStory && <><dt>画幅</dt><dd>横屏 16:9 或竖屏 9:16</dd></>}
            </dl>
            {onUsePhotoStory ? <p>选择五张照片和一首配乐，按实际节拍生成可编辑工程。</p> : (
              <label className="motion-field">
                <span>新工程名称</span>
                <input value={title} maxLength={60} required disabled={busy}
                  onChange={(event) => setTitle(event.target.value)} />
              </label>
            )}
            {hasMusic && (
              <label className="template-bgm-toggle">
                <input type="checkbox" checked={music} disabled={busy} onChange={(event) => setMusic(event.target.checked)} />
                <span>添加模板配乐</span>
              </label>
            )}
            {slots.length > 0 && (
              <div className="template-project-slots">
                <strong>待填素材</strong>
                <ul>{slots.map(({ id, slotName, hint }) => (
                  <li key={id}>
                    <span>{slotName}</span>
                    <span className="muted block">{hint}</span>
                  </li>
                ))}</ul>
              </div>
            )}
          </section>
        </div>
        {(error || draft.error) && <p className="warning" role="alert">{error || draft.error}</p>}
        <div className="modal-actions">
          <button type="button" className="button subtle" disabled={busy} onClick={close}>取消</button>
          {onUsePhotoStory ? (
            <button type="button" className="button primary" onClick={onUsePhotoStory}>
              <Plus size={14} /> 用五张照片制作
            </button>
          ) : (
            <button type="submit" className="button primary" disabled={busy || !draft.timeline || !title.trim()}>
              <Plus size={14} /> {busy ? "正在创建…" : "创建工程"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
