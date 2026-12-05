import {
  TimelineSchema,
  type MotionClip,
  type MotionTimeline,
} from "../motion/schema.js";
import { previewTemplate } from "./motionTemplates.js";

export const PHOTO_STORY_TEMPLATE = "photo-beat-story";

export interface PhotoStoryInput {
  title: string;
  ending: string;
  aspect: "9:16" | "16:9";
  fit: "contain" | "cover";
  photoIds: string[];
  musicId: string;
}

export interface PhotoStoryTiming {
  slots: { start: number; end: number }[];
  cutBeats: number[];
  beats: number[];
  bpm: number;
  durationSec: number;
  sourceHashes: Record<string, string>;
}

export function composePhotoStory(
  input: PhotoStoryInput,
  photos: { src: string; label: string }[],
  music: { src: string; label: string },
  fps: number,
  timing: PhotoStoryTiming,
): MotionTimeline {
  const template = previewTemplate(PHOTO_STORY_TEMPLATE, input.title);
  const first = timing.slots[0];
  const last = timing.slots.at(-1);
  const opening = template.motionTrack[0];
  const ending = template.motionTrack.at(-1);
  if (
    !first ||
    !last ||
    opening?.component !== "TitleHook" ||
    ending?.component !== "HighlightQuote" ||
    timing.slots.length !== photos.length
  ) {
    throw new Error("照片模板和节拍编排不匹配。");
  }
  const musicId = "photo_story_music";
  const motionTrack: MotionClip[] = [
    {
      ...opening,
      start: first.start,
      end: first.end,
      label: "片头标题",
      sfx: undefined,
      props: { ...opening.props, title: input.title, subtitle: "", badge: "" },
    },
  ];
  if (input.ending) {
    motionTrack.push({
      ...ending,
      start: last.start,
      end: last.end,
      label: "片尾文字",
      sfx: undefined,
      props: {
        ...ending.props,
        quote: input.ending,
        speaker: "",
        keywords: [],
        holdUntilEnd: true,
      },
    });
  }
  const landscape = input.aspect === "16:9";
  return TimelineSchema.parse({
    ...template,
    title: input.title,
    width: landscape ? 1920 : 1080,
    height: landscape ? 1080 : 1920,
    fps,
    durationSec: timing.durationSec,
    aspectFitMode: input.fit,
    beatGrid: {
      audioId: musicId,
      src: music.src,
      bpm: timing.bpm,
      beats: timing.beats,
    },
    mediaTrack: photos.map((photo, i) => ({
      ...photo,
      id: `photo_story_${i + 1}`,
      type: "image",
      photoMotion: "gallery",
      ...timing.slots[i],
    })),
    motionTrack,
    subtitleTrack: [],
    audioTracks: [
      {
        ...music,
        id: musicId,
        role: "bgm",
        start: 0,
        end: timing.durationSec,
        sourceStart: 0,
        volume: 0.85,
        fadeOutSec: Math.min(0.25, timing.durationSec / 10),
        lufsTarget: -16,
      },
    ],
  });
}
