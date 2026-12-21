import { useEffect, useState, type RefObject } from "react";

type MeterNodes = {
  context: AudioContext;
  left: AnalyserNode;
  right: AnalyserNode;
};

const nodeCache = new WeakMap<HTMLMediaElement, MeterNodes>();

function createNodes(media: HTMLMediaElement): MeterNodes | undefined {
  if (nodeCache.has(media)) return nodeCache.get(media);
  if (typeof window === "undefined") return undefined;
  const Context =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Context) return undefined;
  try {
    const context = new Context();
    const capture = (
      media as HTMLMediaElement & { captureStream?: () => MediaStream }
    ).captureStream;
    const source = capture
      ? context.createMediaStreamSource(capture.call(media))
      : context.createMediaElementSource(media);
    const splitter = context.createChannelSplitter(2);
    const left = context.createAnalyser();
    const right = context.createAnalyser();
    left.fftSize = 256;
    right.fftSize = 256;
    const silentLeft = context.createGain();
    const silentRight = context.createGain();
    silentLeft.gain.value = 0;
    silentRight.gain.value = 0;
    if (!capture) source.connect(context.destination);
    source.connect(splitter);
    splitter.connect(left, 0);
    splitter.connect(right, 1);
    left.connect(silentLeft).connect(context.destination);
    right.connect(silentRight).connect(context.destination);
    const nodes = { context, left, right };
    nodeCache.set(media, nodes);
    return nodes;
  } catch {
    return undefined;
  }
}

function level(analyser: AnalyserNode): number {
  try {
    const values = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(values);
    let total = 0;
    for (const value of values) {
      const sample = (value - 128) / 128;
      total += sample * sample;
    }
    return Math.min(1, Math.sqrt(total / values.length) * 2.5);
  } catch {
    return 0;
  }
}

export function AudioLevelMeter({
  mediaRef,
  playing,
  muted,
  volume = 1,
}: {
  mediaRef: RefObject<HTMLMediaElement | null>;
  playing: boolean;
  muted: boolean;
  volume?: number;
}) {
  const [levels, setLevels] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    let frame = 0;
    const reset = () => setLevels((value) => (value[0] || value[1] ? [0, 0] : value));
    const sample = () => {
      const media = mediaRef.current;
      if (!media || !playing || muted || volume <= 0 || media.paused) {
        reset();
      } else {
        const nodes = createNodes(media);
        if (nodes) {
          if (nodes.context.state === "suspended")
            void Promise.resolve(nodes.context.resume()).catch(() => {});
          setLevels([level(nodes.left), level(nodes.right)]);
        } else {
          reset();
        }
      }
      frame = window.requestAnimationFrame(sample);
    };
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
    )
      frame = window.requestAnimationFrame(sample);
    return () => {
      if (
        frame &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      )
        window.cancelAnimationFrame(frame);
      reset();
    };
  }, [mediaRef, playing, muted, volume]);

  return (
    <div className="audio-level-meter" aria-label="立体声电平表" role="meter">
      {(["L", "R"] as const).map((channel, index) => (
        <div className="audio-level-channel" key={channel}>
          <span>{channel}</span>
          <i
            className="audio-level-bar"
            style={{ transform: `scaleY(${levels[index]})` }}
            aria-hidden="true"
          />
        </div>
      ))}
    </div>
  );
}

