import type { SnapshotEntry } from "../motion/versions.js";

export interface MotionPackageMedia {
  file: string;
  name: string;
  kind: "video" | "image" | "audio";
  bytes: number;
  sha256: string;
}

export type MotionPackageVersion = Pick<SnapshotEntry, "id" | "reason" | "createdAt">;

export interface MotionPackageVersionTarget {
  id: string;
  tag: string;
}

export interface MotionPackagePreview {
  id: string;
  title: string;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  nameConflict: boolean;
  media: MotionPackageMedia[];
  versions: MotionPackageVersion[];
}
