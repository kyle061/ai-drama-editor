import { useEffect, useMemo, useRef, useState } from "react";
import { duckingVoices, type DuckingPlan } from "./audioDucking";
import { MotionAudioEngine } from "./audioEngine";
import { mixGainAt } from "./mixGain";
import type { MotionTimeline } from "./schema";

export function useMotionDucking(timeline: MotionTimeline | null, enabled: boolean, mediaRevision = 0) {
  const request = useMemo(
    () => JSON.stringify({ voices: timeline ? duckingVoices(timeline) : [] }),
    [timeline],
  );
  const hasVoices = request !== '{"voices":[]}';
  const [result, setResult] = useState<{ request: string; plan?: DuckingPlan; error?: string }>();
  useEffect(() => {
    if (!enabled || !hasVoices) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/__motion/audio/ducking", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: request,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("暂时无法测量人声音轨");
        const plan: DuckingPlan = await response.json();
        if (!controller.signal.aborted) setResult({ request, plan });
      } catch {
        if (!controller.signal.aborted) setResult({ request, error: "暂时无法测量人声音轨" });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, hasVoices, request, mediaRevision]);
  return { hasVoices, result: enabled && result?.request === request ? result : undefined };
}

export function useMotionPreviewAudio({
  timeline, time, playing, rate, muted, ducking, enabled, mediaRevision = 0,
}: {
  timeline: MotionTimeline | null;
  time: number;
  playing: boolean;
  rate: number;
  muted: boolean;
  ducking?: DuckingPlan;
  enabled: boolean;
  mediaRevision?: number;
}) {
  const audio = useRef<MotionAudioEngine | null>(null);
  const previousTime = useRef(time);
  useEffect(() => {
    if (!enabled) return;
    const engine = new MotionAudioEngine();
    audio.current = engine;
    void engine.preloadSfx(["whoosh", "pop", "ding", "tap", "swoosh"]);
    return () => {
      engine.dispose();
      audio.current = null;
    };
  }, [enabled, mediaRevision]);

  useEffect(() => {
    const sources = timeline?.motionTrack.flatMap(({ sfx }) => sfx?.src ? [sfx.src] : []);
    if (enabled && sources?.length) void audio.current?.preloadSfx([], sources);
  }, [enabled, mediaRevision, timeline]);

  useEffect(() => {
    const prior = previousTime.current;
    previousTime.current = time;
    if (!enabled || !timeline || !audio.current) return;
    audio.current.syncTracks(timeline.audioTracks, time, playing, rate, muted, ducking, mixGainAt(timeline.mixGainRanges, time));
    if (!playing || time <= prior || time - prior >= 0.3) return;
    for (const clip of timeline.motionTrack) {
      if (!clip.sfx) continue;
      const triggerAt = Math.max(0, clip.start + (clip.sfx.offsetMs || 0) / 1000);
      if (triggerAt >= prior && triggerAt < time) {
        audio.current.playSfx(clip.sfx.name, clip.sfx.volume ?? 0.85, muted, clip.sfx.src);
      }
    }
  }, [ducking, enabled, mediaRevision, muted, playing, rate, time, timeline]);
}
