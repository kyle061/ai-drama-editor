// Compatibility facade: one implementation remains authoritative during migration.
export { applyCommands } from "../../../src/core/edit.js";
export { contentSnapshot, restoreContent } from "../../../src/core/content.js";
export type { Command, Project, Clip, Cue } from "../../../src/core/types.js";
