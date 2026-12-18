import { useCallback, useEffect, useState } from "react";
import type { MepFollowStep } from "./mepFollow";
import type { MotionTimeline } from "./schema";

interface SavedFollow {
  projectId: string;
  timeline: MotionTimeline;
  steps: MepFollowStep[];
  index: number;
  active: boolean;
  source?: string;
}

export function useMepFollow(
  timeline: MotionTimeline | null,
  projectId: string,
  locate: (step: MepFollowStep) => void,
) {
  const [run, setRun] = useState<SavedFollow>();
  const current = run?.timeline === timeline && run.projectId === projectId ? run : undefined;
  const start = useCallback((saved: MotionTimeline, ownerId: string, steps: MepFollowStep[], source?: string) => {
    setRun(steps.length ? { projectId: ownerId, timeline: saved, steps, source, index: 0, active: true } : undefined);
  }, []);
  const stop = useCallback(() => {
    setRun((previous) => previous?.active ? { ...previous, active: false } : previous);
  }, []);
  const replay = useCallback(() => {
    setRun((previous) => previous && { ...previous, index: 0, active: true });
  }, []);

  useEffect(() => {
    setRun((previous) => previous?.timeline === timeline && previous.projectId === projectId ? previous : undefined);
  }, [projectId, timeline]);

  useEffect(() => {
    if (!current?.active) return;
    locate(current.steps[current.index]);
    const timer = window.setTimeout(() => setRun((previous) => {
      if (previous !== current) return previous;
      return current.index + 1 < current.steps.length
        ? { ...current, index: current.index + 1 }
        : { ...current, active: false };
    }), 1100);
    const takeOver = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".mep-follow-bar")) return;
      stop();
    };
    window.addEventListener("pointerdown", takeOver, true);
    window.addEventListener("keydown", takeOver, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", takeOver, true);
      window.removeEventListener("keydown", takeOver, true);
    };
  }, [current, locate, stop]);

  return { current, start, stop, replay };
}
