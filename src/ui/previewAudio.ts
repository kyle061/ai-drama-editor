// Playback only: the EDL/Go renderer remains the authority for saved volume.
// HTMLMediaElement.volume is capped at 1; Web Audio preserves 0–200% gains.
export function connectPreviewGain(
  context: BaseAudioContext,
  source: AudioNode,
) {
  const gain = context.createGain();
  source.connect(gain);
  gain.connect(context.destination);
  return gain;
}

export interface PreviewEnvelope {
  localMs: number;
  durationMs: number;
  fadeInMs: number;
  fadeOutMs: number;
  playing: boolean;
  rate: number;
}

// Schedule straight amplitude ramps on the audio clock, including after seeks
// and rate changes. A timeupdate-only gain would produce audible 250ms steps.
export function schedulePreviewGain(
  gain: AudioParam,
  now: number,
  volume: number,
  envelope?: PreviewEnvelope,
) {
  const base = Math.max(0, Math.min(2, volume));
  gain.cancelScheduledValues(now);
  if (!envelope) {
    gain.setValueAtTime(base, now);
    return;
  }
  const { localMs, durationMs, fadeInMs, fadeOutMs, playing, rate } = envelope;
  const at = (time: number) => {
    if (time < 0 || time >= durationMs) return 0;
    return (
      base *
      Math.min(
        1,
        fadeInMs > 0 ? time / fadeInMs : 1,
        fadeOutMs > 0 ? (durationMs - time) / fadeOutMs : 1,
      )
    );
  };
  gain.setValueAtTime(at(localMs), now);
  if (!playing || localMs < 0 || localMs >= durationMs || rate <= 0) return;
  const corners = [...new Set([fadeInMs, durationMs - fadeOutMs, durationMs])]
    .filter((time) => time > localMs)
    .sort((a, b) => a - b);
  for (const time of corners) {
    const value = time === durationMs && fadeOutMs === 0 ? base : at(time);
    gain.linearRampToValueAtTime(value, now + (time - localMs) / 1000 / rate);
  }
  // An unfaded clip ends with a cut, not an accidental full-length fade.
  if (fadeOutMs === 0)
    gain.setValueAtTime(0, now + (durationMs - localMs) / 1000 / rate);
}

export class PreviewAudioMixer {
  private context?: AudioContext;
  private cached = new WeakMap<
    HTMLMediaElement,
    { source: MediaElementAudioSourceNode; gain: GainNode; connected: boolean }
  >();
  private sources = new Set<{
    source: MediaElementAudioSourceNode;
    gain: GainNode;
    connected: boolean;
  }>();
  private getContext() {
    this.context ||= new AudioContext();
    return this.context;
  }
  async resume() {
    await this.getContext().resume();
  }
  level(media: HTMLMediaElement, volume: number, envelope?: PreviewEnvelope) {
    const context = this.getContext();
    let entry = this.cached.get(media);
    if (!entry) {
      const source = context.createMediaElementSource(media);
      entry = {
        source,
        gain: connectPreviewGain(context, source),
        connected: true,
      };
      this.cached.set(media, entry);
    } else if (!entry.connected) {
      entry.source.connect(entry.gain);
      entry.gain.connect(context.destination);
      entry.connected = true;
    }
    this.sources.add(entry);
    media.volume = 1;
    schedulePreviewGain(entry.gain.gain, context.currentTime, volume, envelope);
  }
  detach(media: HTMLMediaElement) {
    const entry = this.cached.get(media);
    if (entry) {
      entry.source.disconnect();
      entry.gain.disconnect();
      entry.connected = false;
      this.sources.delete(entry);
    }
    media.pause();
    // Weakly cache the node: a media element may only be attached once.
  }
  close() {
    for (const entry of this.sources) {
      entry.source.disconnect();
      entry.gain.disconnect();
    }
    this.sources.clear();
    if (this.context) void this.context.close();
  }
}
