import { useState } from "react";
import type { MotionTheme } from "../schema";
import { MOTION_FONT_LABELS, type ProjectStylePreferences, type WorkspacePreferences } from "../stylePreferences";
import type { DiskProjectEntry } from "./ProjectHome";

function AppearanceFields({ prefix, style, onUpdate }: {
  prefix: string;
  style?: ProjectStylePreferences;
  onUpdate: (patch: ProjectStylePreferences) => void;
}) {
  return (
    <>
      <label>
        {prefix}强调色
        <input type="color" value={style?.accentColor ?? "#0a84ff"}
          onChange={(event) => onUpdate({ accentColor: event.target.value })}
        />
      </label>
      <label>
        {prefix}动效字体
        <select value={style?.fontFamily ?? "sf-pro"}
          onChange={(event) => onUpdate({ fontFamily: event.target.value as ProjectStylePreferences["fontFamily"] })}
        >
          {Object.entries(MOTION_FONT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>
        {prefix}动效速度
        <input key={style?.animationSpeed ?? 1} type="number" min={0.5} max={2.5} step={0.01}
          defaultValue={style?.animationSpeed ?? 1}
          onBlur={(event) => {
            const value = event.currentTarget.valueAsNumber;
            if (event.currentTarget.validity.valid && Number.isFinite(value)) {
              if ((style?.animationSpeed ?? 1) !== value) onUpdate({ animationSpeed: value });
            } else event.currentTarget.value = String(style?.animationSpeed ?? 1);
          }}
        />
      </label>
      <label>
        {prefix}科技流程线宽
        <input key={style?.strokeWidth ?? 3} type="number" min={1.5} max={6} step={0.01}
          defaultValue={style?.strokeWidth ?? 3}
          onBlur={(event) => {
            const value = event.currentTarget.valueAsNumber;
            if (event.currentTarget.validity.valid && Number.isFinite(value)) {
              if ((style?.strokeWidth ?? 3) !== value) onUpdate({ strokeWidth: value });
            } else event.currentTarget.value = String(style?.strokeWidth ?? 3);
          }}
        />
      </label>
    </>
  );
}

export default function WorkspacePreferencesPanel({
  project, workspace, referenceProjects, onUpdateWorkspace, onUpdateProject, onApplyWorkspace, onPromoteProject, onCopyProjectPreferences,
}: {
  project?: ProjectStylePreferences;
  workspace: WorkspacePreferences;
  referenceProjects: readonly DiskProjectEntry[];
  onUpdateWorkspace: (patch: Partial<WorkspacePreferences>) => void;
  onUpdateProject: (patch: ProjectStylePreferences) => void;
  onApplyWorkspace: () => void;
  onPromoteProject: () => void;
  onCopyProjectPreferences: (id: string) => Promise<void>;
}) {
  const [referenceId, setReferenceId] = useState("");
  const [copying, setCopying] = useState(false);
  const [copyResult, setCopyResult] = useState<{ error?: boolean; text: string }>();
  const reference = referenceProjects.find(({ id }) => id === referenceId);
  const copyPreferences = async () => {
    if (!reference || copying) return;
    setCopying(true);
    setCopyResult(undefined);
    try {
      await onCopyProjectPreferences(reference.id);
      setCopyResult({ text: `已保存「${reference.title}」的偏好。向导演说「照我的偏好来」即可使用。` });
    } catch (error) {
      setCopyResult({ error: true, text: error instanceof Error ? error.message : "无法复制工程偏好。" });
    } finally {
      setCopying(false);
    }
  };

  return (
    <>
      <section className="workspace-prefs-card" aria-label="工作区偏好">
        <strong>工作区偏好</strong>
        <div className="property-grid">
          <label>
            默认主题
            <select value={workspace.defaultTheme}
              onChange={(event) => onUpdateWorkspace({ defaultTheme: event.target.value as MotionTheme })}
            >
              <option value="apple-pro-dark">Apple Pro Dark</option>
              <option value="midnight-cyan">Midnight Cyan</option>
              <option value="liquid-glass">Liquid Glass</option>
              <option value="editorial-light">Editorial Light</option>
            </select>
          </label>
          <AppearanceFields
            prefix="默认"
            style={{
              accentColor: workspace.defaultAccentColor, fontFamily: workspace.defaultFontFamily,
              animationSpeed: workspace.defaultAnimationSpeed, strokeWidth: workspace.defaultStrokeWidth,
            }}
            onUpdate={({ accentColor, fontFamily, animationSpeed, strokeWidth }) => onUpdateWorkspace({
              defaultAccentColor: accentColor ?? workspace.defaultAccentColor,
              defaultFontFamily: fontFamily ?? workspace.defaultFontFamily,
              defaultAnimationSpeed: animationSpeed ?? workspace.defaultAnimationSpeed,
              defaultStrokeWidth: strokeWidth ?? workspace.defaultStrokeWidth,
            })}
          />
        </div>
        <label>
          工作区风格清单
          <textarea rows={3} maxLength={2000} value={workspace.notes ?? ""}
            placeholder="例如：字幕至少两行的空间，配乐压低到对白以下。"
            onChange={(event) => onUpdateWorkspace({ notes: event.target.value })}
          />
        </label>
        <button type="button" className="button small" onClick={onApplyWorkspace}>
          应用工作区偏好到当前工程
        </button>
      </section>
      <section className="workspace-prefs-card" aria-label="当前工程偏好">
        <strong>当前工程</strong>
        <div className="property-grid">
          <AppearanceFields
            prefix="工程"
            style={project}
            onUpdate={onUpdateProject}
          />
        </div>
        <label>
          工程风格清单
          <textarea rows={3} maxLength={2000}
            key={project?.notes ?? ""}
            defaultValue={project?.notes ?? ""}
            onBlur={(event) => {
              const notes = event.target.value.trim() || undefined;
              if (notes !== project?.notes) onUpdateProject({ notes });
            }}
          />
        </label>
        <button type="button" className="button subtle small" disabled={!project} onClick={onPromoteProject}>
          设为工作区偏好
        </button>
        {referenceProjects.length > 0 && (
          <>
            <label>
              来源工程
              <select value={reference?.id ?? ""} disabled={copying} onChange={(event) => {
                setReferenceId(event.target.value);
                setCopyResult(undefined);
              }}>
                <option value="">选择已保存的工程</option>
                {referenceProjects.map(({ id, title, updatedAt }) => (
                  <option key={id} value={id}>{title} · {new Date(updatedAt).toLocaleDateString("zh-CN")}</option>
                ))}
              </select>
            </label>
            <button type="button" className="button subtle small" disabled={!reference || copying}
              onClick={() => void copyPreferences()}>
              {copying ? "正在复制…" : "复制工程偏好"}
            </button>
            {copyResult && <p role={copyResult.error ? "alert" : "status"}>{copyResult.text}</p>}
          </>
        )}
      </section>
    </>
  );
}
