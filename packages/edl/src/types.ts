// Generated from edl.schema.json. Do not edit by hand.
export interface EdlBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface EdlFrameRate {
  numerator: number;
  denominator: number;
}
export interface EdlResolution {
  width: number;
  height: number;
}
export interface EdlTimebase {
  ticksPerSecond: 35280000;
}
export interface EdlProject {
  id: string;
  name: string;
  revision: number;
  frameRate: EdlFrameRate;
  resolution: EdlResolution;
  timebase: EdlTimebase;
}
export interface EdlAsset {
  id: string;
  type: "video" | "audio" | "image" | "subtitle";
  uri: string;
  name: string;
  durationTicks: number;
  hasAudio: boolean;
  status: "ready" | "missing" | "unsupported" | "damaged";
}
export interface EdlTransition {
  type: "fade" | "flash";
  durationTicks: number;
}
export interface EdlTransitionOut {
  type: "fade";
  durationTicks: number;
}
export interface EdlClipFilter {
  preset: "none" | "cinema" | "suspense" | "warm" | "cool" | "bw";
  brightness?: number;
  contrast?: number;
  saturation?: number;
}
export interface EdlClip {
  id: string;
  assetId: string;
  timelineStart: number;
  timelineDuration: number;
  sourceStart: number;
  sourceDuration: number;
  speed: number;
  volume: number;
  audioFadeInTicks?: number;
  audioFadeOutTicks?: number;
  cropX: number;
  cropY: number;
  locked: boolean;
  mustKeep: boolean;
  audioStatus: "native" | "imported" | "none";
  importedAudioAssetId?: string;
  transitionIn?: EdlTransition;
  transitionOut?: EdlTransitionOut;
  filter?: EdlClipFilter;
  shotId?: string;
  box?: EdlBox;
}
export interface EdlTrack {
  id: string;
  type: "video" | "audio";
  name: string;
  order: number;
  muted: boolean;
  locked: boolean;
  clips: Array<EdlClip>;
}
export interface EdlTechFlow {
  nodes: Array<string>;
  firstStep: number;
  accentColor: string;
  strokeWidth: number;
  speed: number;
}
export interface EdlCueStyle {
  fontFamily: string;
  fontSize: number;
  color: string;
  background: string;
  position: "bottom" | "top" | "center";
  maxLines: number;
  animation?: "fade-in" | "tech-line" | "tech-flow";
  techFlow?: EdlTechFlow;
}
export interface EdlSubtitle {
  id: string;
  groupId: string;
  clipId?: string;
  offsetTicks: number;
  absoluteStart?: number;
  durationTicks: number;
  language: string;
  role: "source" | "translation";
  text: string;
  manualProof: boolean;
  stale: boolean;
  uncertain: boolean;
  origin: "auto" | "manual" | "import";
  quality: "translated" | "pending" | "source";
  style?: EdlCueStyle;
}
export interface EdlRender {
  subtitleMode?: "sidecar" | "burn-in";
  format: "mp4";
  videoCodec: "h264";
  audioCodec: "aac";
}
export interface EdlSetSpeedCommand {
  type: "setSpeed";
  clipId: string;
  speed: number;
  overrideLock?: boolean;
}
export interface EdlSetFilterCommand {
  type: "setFilter";
  clipId: string;
  filter: EdlClipFilter;
  overrideLock?: boolean;
}
export interface EdlCloseGapsCommand {
  type: "closeGaps";
  track: "video" | "audio";
  overrideLock?: boolean;
}
export interface EdlReplaceTrackClipsCommand {
  type: "replaceTrackClips";
  track: "video" | "audio";
  clips: Array<EdlClip>;
  overrideLock?: boolean;
}
export interface EdlSetTransitionOutCommand {
  type: "setTransitionOut";
  clipId: string;
  transition: EdlTransitionOut;
  overrideLock?: boolean;
}
export interface Edl {
  schemaVersion: "2.0.0";
  project: EdlProject;
  assets: Array<EdlAsset>;
  tracks: Array<EdlTrack>;
  subtitles: Array<EdlSubtitle>;
  render: EdlRender;
}
