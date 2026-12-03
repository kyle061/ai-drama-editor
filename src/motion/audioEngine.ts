import type { AudioClip, SfxName } from "./schema";

export class MotionAudioEngine {
  private ctx: AudioContext | null = null;
  private sfxBuffers = new Map<string, AudioBuffer>();
  private loadingSfx = new Set<string>();
  private trackElements = new Map<string, HTMLAudioElement>();

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  async preloadSfx(names: SfxName[]) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    for (const name of names) {
      if (this.sfxBuffers.has(name) || this.loadingSfx.has(name)) continue;
      this.loadingSfx.add(name);
      const urls = [`/__motion/sfx/${name}.wav`, `/workspace/sfx/${name}.wav`];
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const arr = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr.slice(0));
          this.sfxBuffers.set(name, decoded);
          break;
        } catch {
          // try next url
        }
      }
      this.loadingSfx.delete(name);
    }
  }

  playSfx(name: SfxName, volume = 0.85, muted = false) {
    if (muted || volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const buffer = this.sfxBuffers.get(name);
    if (buffer) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = Math.min(1.5, Math.max(0, volume));
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      return;
    }

    // Procedural instant fallback if WAV hasn't finished decoding
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = name === "ding" ? "sine" : "triangle";
    const startFreq =
      name === "ding"
        ? 1046
        : name === "pop"
          ? 560
          : name === "tap"
            ? 680
            : 280;
    const endFreq =
      name === "ding"
        ? 1046
        : name === "pop"
          ? 190
          : name === "tap"
            ? 420
            : 120;
    const dur = name === "ding" ? 0.35 : name === "tap" ? 0.08 : 0.18;

    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, endFreq),
      now + dur,
    );
    gain.gain.setValueAtTime(Math.min(0.45, volume * 0.4), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  syncTracks(
    tracks: AudioClip[],
    currentTimeSec: number,
    playing: boolean,
    rate: number,
    muted: boolean,
  ) {
    if (typeof Audio === "undefined") return;
    const activeIds = new Set(tracks.map((t) => t.id));
    for (const [id, el] of this.trackElements) {
      if (!activeIds.has(id)) {
        el.pause();
        this.trackElements.delete(id);
      }
    }

    for (const track of tracks) {
      let el = this.trackElements.get(track.id);
      if (!el || el.dataset.src !== track.src) {
        if (el) el.pause();
        el = new Audio(track.src);
        el.dataset.src = track.src;
        el.preload = "auto";
        this.trackElements.set(track.id, el);
      }
      el.muted = muted;
      el.volume = Math.min(1, Math.max(0, track.volume ?? 1));
      el.playbackRate = rate;

      const inRange =
        currentTimeSec >= track.start && currentTimeSec < track.end;
      if (playing && inRange) {
        const expected = currentTimeSec - track.start;
        if (Math.abs(el.currentTime - expected) > 0.25) {
          el.currentTime = Math.max(0, expected);
        }
        if (el.paused) {
          void el.play().catch(() => undefined);
        }
      } else if (!el.paused) {
        el.pause();
      }
    }
  }

  dispose() {
    for (const el of this.trackElements.values()) {
      el.pause();
    }
    this.trackElements.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
