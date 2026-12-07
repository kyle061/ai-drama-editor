import type { SfxName } from "../motion/schema.js";

export const SFX_LIBRARY = {
  whoosh: { label: "快速掠过", category: "转场", duration: 0.42 },
  swoosh: { label: "柔和扫过", category: "转场", duration: 0.34 },
  pop: { label: "短促撞击", category: "撞击", duration: 0.14 },
  ding: { label: "清脆提示", category: "提示音", duration: 0.55 },
  tap: { label: "轻触", category: "提示音", duration: 0.08 },
} satisfies Record<SfxName, { label: string; category: string; duration: number }>;

export const sfxSource = (name: SfxName) => `/__motion/sfx/${name}.wav`;
