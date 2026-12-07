import { useState } from "react";
import { ImagePlus, Music, Sparkles } from "lucide-react";
import { Modal } from "../../ui/Modal";
import type { PhotoStoryInput } from "../../shared/photoStory";
import { tryUploadToDisk, type WorkspaceMediaAsset } from "./MediaLibraryPanel";

export function PhotoStoryComposer({
  assets,
  initialTitle,
  onAssetsAdded,
  onCreate,
  onClose,
}: {
  assets: WorkspaceMediaAsset[];
  initialTitle: string;
  onAssetsAdded: (assets: WorkspaceMediaAsset[]) => void;
  onCreate: (input: PhotoStoryInput) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(
    initialTitle.trim().slice(0, 60) || "照片故事",
  );
  const [ending, setEnding] = useState("");
  const [aspect, setAspect] = useState<PhotoStoryInput["aspect"]>("9:16");
  const [fit, setFit] = useState<PhotoStoryInput["fit"]>("contain");
  const [photoIds, setPhotoIds] = useState<string[]>(Array(5).fill(""));
  const [musicId, setMusicId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const photos = assets.filter(
    (asset) =>
      asset.kind === "image" &&
      !asset.missing &&
      !asset.src.startsWith("blob:"),
  );
  const music = assets.filter(
    (asset) =>
      asset.kind === "audio" &&
      !asset.missing &&
      !asset.src.startsWith("blob:"),
  );
  const selected = new Set(photoIds.filter(Boolean));
  const ready =
    !!title.trim() &&
    photos.filter((photo) => selected.has(photo.id)).length === 5;

  async function importFiles(files: File[], kind: "image" | "audio") {
    if (!files.length || busy) return;
    if (files.length > (kind === "image" ? 5 : 1)) {
      setError(
        kind === "image" ? "一次最多选择五张照片。" : "请选择一首配乐。",
      );
      return;
    }
    setError("");
    setBusy(kind === "image" ? "正在导入照片" : "正在导入配乐");
    const imported: WorkspaceMediaAsset[] = [];
    const errors: string[] = [];
    try {
      for (const file of files) {
        const result = await tryUploadToDisk(file);
        const asset = result?.asset;
        if (asset?.kind === kind) imported.push(asset);
        else
          errors.push(
            `${file.name} · ${result?.error?.reason || "文件类型不符或导入失败"}`,
          );
      }
      onAssetsAdded(imported);
      if (kind === "image" && imported.length) {
        const ids = [...new Set(imported.map((asset) => asset.id))];
        setPhotoIds((previous) => {
          const merged = [
            ...new Set([...ids, ...previous.filter(Boolean)]),
          ].slice(0, 5);
          return Array.from({ length: 5 }, (_, i) => merged[i] ?? "");
        });
      }
      if (kind === "audio" && imported[0]) setMusicId(imported[0].id);
      setError(errors.join("。"));
    } finally {
      setBusy("");
    }
  }

  return (
    <Modal title="五图卡点" onClose={() => !busy && onClose()}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!ready || busy) return;
          setError("");
          setBusy("正在检测鼓点并生成工程");
          try {
            await onCreate({
              title: title.trim(),
              ending: ending.trim(),
              aspect,
              fit,
              photoIds,
              musicId,
            });
          } catch (failure) {
            setError(
              failure instanceof Error ? failure.message : "无法生成照片工程。",
            );
          } finally {
            setBusy("");
          }
        }}
      >
        <fieldset disabled={!!busy} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              片头标题
              <input
                value={title}
                maxLength={60}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              片尾文字（可选）
              <input
                value={ending}
                maxLength={80}
                onChange={(event) => setEnding(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              成片画幅
              <select
                aria-label="成片画幅"
                value={aspect}
                onChange={(event) =>
                  setAspect(event.target.value === "16:9" ? "16:9" : "9:16")
                }
              >
                <option value="9:16">竖屏 9:16</option>
                <option value="16:9">横屏 16:9</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              照片适配
              <select
                aria-label="照片适配"
                value={fit}
                onChange={(event) =>
                  setFit(event.target.value === "cover" ? "cover" : "contain")
                }
              >
                <option value="contain">保留完整照片</option>
                <option value="cover">居中裁切铺满</option>
              </select>
            </label>
          </div>
          <div className="grid gap-2">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <ImagePlus size={16} /> 导入照片
              <input
                type="file"
                aria-label="导入照片"
                accept=".png,.jpg,.jpeg,.webp"
                multiple
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  void importFiles(files, "image");
                }}
              />
            </label>
            {photoIds.map((id, index) => {
              const photo = photos.find((asset) => asset.id === id);
              return (
                <label
                  key={index}
                  className="grid grid-cols-[2.5rem_1fr_3rem] items-center gap-2 text-sm"
                >
                  <span>第 {index + 1} 张</span>
                  <select
                    aria-label={`第 ${index + 1} 张照片`}
                    value={id}
                    onChange={(event) => {
                      const value = event.target.value;
                      setPhotoIds((previous) =>
                        previous.map((old, slot) =>
                          slot === index ? value : old,
                        ),
                      );
                    }}
                  >
                    <option value="">选择照片</option>
                    {photos.map((item) => (
                      <option
                        key={item.id}
                        value={item.id}
                        disabled={item.id !== id && selected.has(item.id)}
                      >
                        {item.name}
                      </option>
                    ))}
                  </select>
                  {photo && (
                    <img
                      src={photo.src}
                      alt=""
                      className="h-8 w-12 rounded object-cover"
                    />
                  )}
                </label>
              );
            })}
          </div>
          <label className="grid gap-1 text-sm">
            背景音乐
            <select
              aria-label="背景音乐"
              value={musicId}
              onChange={(event) => setMusicId(event.target.value)}
            >
              <option value="">暖调叙事 · 内置配乐</option>
              {music.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <Music size={16} /> 导入配乐
            <input
              type="file"
              aria-label="导入配乐"
              accept=".mp3,.wav,.m4a,.aac,.ogg,.flac"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void importFiles(files, "audio");
              }}
            />
          </label>
        </fieldset>
        {error && (
          <p className="warning small" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="button primary"
          disabled={!ready || !!busy}
        >
          <Sparkles size={15} />
          {busy || "生成卡点工程"}
        </button>
      </form>
    </Modal>
  );
}
