import type { MotionTheme } from "../schema";
import type { ProjectStylePreferences, WorkspacePreferences } from "../stylePreferences";

function AppearanceFields({ accentLabel, fontLabel, style, onUpdate }: {
  accentLabel: string;
  fontLabel: string;
  style?: ProjectStylePreferences;
  onUpdate: (patch: ProjectStylePreferences) => void;
}) {
  return (
    <>
      <label>
        {accentLabel}
        <input type="color" value={style?.accentColor ?? "#0a84ff"}
          onChange={(event) => onUpdate({ accentColor: event.target.value })}
        />
      </label>
      <label>
        {fontLabel}
        <select value={style?.fontFamily ?? "sf-pro"}
          onChange={(event) => onUpdate({ fontFamily: event.target.value as ProjectStylePreferences["fontFamily"] })}
        >
          <option value="sf-pro">系统无衬线</option>
          <option value="pingfang">苹方</option>
          <option value="serif">衬线</option>
          <option value="mono">等宽</option>
        </select>
      </label>
    </>
  );
}

export default function WorkspacePreferencesPanel({
  project, workspace, onUpdateWorkspace, onUpdateProject, onApplyWorkspace, onPromoteProject,
}: {
  project?: ProjectStylePreferences;
  workspace: WorkspacePreferences;
  onUpdateWorkspace: (patch: Partial<WorkspacePreferences>) => void;
  onUpdateProject: (patch: ProjectStylePreferences) => void;
  onApplyWorkspace: () => void;
  onPromoteProject: () => void;
}) {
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
            accentLabel="默认强调色"
            fontLabel="默认动效字体"
            style={{ accentColor: workspace.defaultAccentColor, fontFamily: workspace.defaultFontFamily }}
            onUpdate={({ accentColor, fontFamily }) => onUpdateWorkspace({
              defaultAccentColor: accentColor ?? workspace.defaultAccentColor,
              defaultFontFamily: fontFamily ?? workspace.defaultFontFamily,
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
            accentLabel="工程强调色"
            fontLabel="工程动效字体"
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
      </section>
    </>
  );
}
