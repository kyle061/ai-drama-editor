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
  level(media: HTMLMediaElement, volume: number) {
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
    entry.gain.gain.setValueAtTime(
      Math.max(0, Math.min(2, volume)),
      context.currentTime,
    );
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
