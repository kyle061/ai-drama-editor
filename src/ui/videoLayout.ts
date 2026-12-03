import type { CSSProperties } from "react";
import type { Clip, Project } from "../core/types";
import { frameSize } from "../core/time";
export const layerOf = (c: Clip) => c.videoLayer ?? 0;
export function pictureStyle(
  project: Pick<Project, "aspect">,
  clip?: Clip,
): CSSProperties {
  const { width, height } = frameSize(project.aspect, "1080");
  return {
    position: "absolute",
    ...(clip?.box
      ? {
          left: `${(clip.box.x / width) * 100}%`,
          top: `${(clip.box.y / height) * 100}%`,
          width: `${(clip.box.w / width) * 100}%`,
          height: `${(clip.box.h / height) * 100}%`,
        }
      : { inset: 0 }),
    overflow: "hidden",
  };
}
