import { useEffect, useId, useState } from "react";
import { customMotionCodeError, MAX_CUSTOM_MOTION_CODE } from "../../shared/customMotionLayer";

export interface CustomMotionDraft {
  id: string;
  base: string;
  code: string;
}

export function CustomMotionCodeEditor({
  id, value, disabled = false, onPreview, onApply,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  onPreview: (id: string, draft?: CustomMotionDraft) => void;
  onApply: (draft: CustomMotionDraft) => void;
}) {
  const inputId = useId();
  const statusId = useId();
  const [code, setCode] = useState(value);
  const error = customMotionCodeError(code);
  const changed = code !== value;
  const canApply = changed && !error && !disabled;

  useEffect(() => {
    if (!canApply) return;
    onPreview(id, { id, base: value, code });
    return () => onPreview(id);
  }, [canApply, code, id, onPreview, value]);

  const apply = () => {
    if (canApply) onApply({ id, base: value, code });
  };

  return (
    <div className="grid gap-2 mt-2 text-[12px]">
      <label htmlFor={inputId}>动效代码</label>
      <textarea
        id={inputId}
        aria-describedby={statusId}
        aria-invalid={!!error}
        rows={8}
        className="mono w-full text-[12px]"
        value={code}
        maxLength={MAX_CUSTOM_MOTION_CODE}
        onChange={(event) => setCode(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey)) return;
          event.preventDefault();
          apply();
        }}
        spellCheck={false}
      />
      {error ? (
        <p id={statusId} role="alert" className="warning">{error}</p>
      ) : (
        <p id={statusId} role="status" className="muted">
          {changed ? "在监视器中预览草稿。应用后保存到工程。" : "使用秒数 t、进度 progress 和图层参数 params。"}
        </p>
      )}
      <div className="row wrap gap-2">
        <button type="button" className="button primary small" disabled={!canApply} onClick={apply}>
          应用动效
        </button>
        {changed && (
          <button type="button" className="button subtle small" onClick={() => setCode(value)}>
            还原草稿
          </button>
        )}
      </div>
    </div>
  );
}
