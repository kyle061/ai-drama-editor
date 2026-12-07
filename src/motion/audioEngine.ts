import { clipGainAt } from "./clipGain";
import { duckingGain, type DuckingPlan } from "./audioDucking";
import type { AudioClip, SfxName } from "./schema";

function isWorkspaceSfx(src: string | undefined): src is string {
  return !!src && /^\/__motion\/(media|linked|sfx)\//.test(src);
}

export class MotionAudioEngine {
  private ctx: AudioContext | null = null;
  private sfxOutput: GainNode | null = null;
  private sfxBuffers = new Map<string, AudioBuffer>();
  private loadingSfx = new Set<string>();
  private trackElements = new Map<string, HTMLAudioElement>();
  private pendingPlays = new Set<string>();

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.sfxOutput = this.ctx.createGain();
        this.sfxOutput.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  async preloadSfx(names: SfxName[], sourceUrls: string[] = []) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const sources = [
      ...names.map((name) => [name, [`/__motion/sfx/${name}.wav`, `/workspace/sfx/${name}.wav`]] as const),
      ...sourceUrls.filter(isWorkspaceSfx).map((src) => [src, [src]] as const),
    ];
    await Promise.all(sources.map(async ([key, urls]) => {
      if (this.sfxBuffers.has(key) || this.loadingSfx.has(key)) return;
      this.loadingSfx.add(key);
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
          this.sfxBuffers.set(key, decoded);
          break;
        } catch {
          // Allow the next built-in location or a later retry.
        }
      }
      this.loadingSfx.delete(key);
    }));
  }

  playSfx(name: SfxName, volume = 0.85, muted = false, sourceUrl?: string) {
    if (muted || volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const source = isWorkspaceSfx(sourceUrl) ? sourceUrl : undefined;
    const buffer = this.sfxBuffers.get(source ?? name);
    if (buffer) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = Math.min(1.5, Math.max(0, volume));
      src.connect(gain);
      gain.connect(this.sfxOutput ?? ctx.destination);
      src.onended = () => {
        src.disconnect();
        gain.disconnect();
      };
      src.start();
      return;
    }

    if (source) return;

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
    gain.connect(this.sfxOutput ?? ctx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  syncTracks(
    tracks: AudioClip[],
    currentTimeSec: number,
    playing: boolean,
    rate: number,
    muted: boolean,
    ducking?: DuckingPlan,
    mixGain = 1,
  ) {
    if (typeof Audio === "undefined") return;
    if (this.sfxOutput) this.sfxOutput.gain.value = muted ? 0 : mixGain;
    const activeIds = new Set(tracks.map((t) => t.id));
    for (const [id, el] of this.trackElements) {
      if (!activeIds.has(id)) {
        el.pause();
        el.removeAttribute("src");
        el.load();
        this.trackElements.delete(id);
        this.pendingPlays.delete(id);
      }
    }

    const musicGain = duckingGain(ducking, currentTimeSec);

    for (const track of tracks) {
      let el = this.trackElements.get(track.id);
      if (!el || el.dataset.src !== track.src) {
        if (el) {
          el.pause();
          el.removeAttribute("src");
          el.load();
        }
        el = new Audio(track.src);
        el.dataset.src = track.src;
        el.preload = "auto";
        this.trackElements.set(track.id, el);
        this.pendingPlays.delete(track.id);
      }

      const baseVol = Math.min(1, Math.max(0, track.volume ?? 1));
      const duckFactor = track.role === "bgm" ? musicGain : 1;
      const localElapsed = Math.max(0, currentTimeSec - track.start);
      const localRemain = Math.max(0, track.end - currentTimeSec);
      const fadeIn =
        track.fadeInSec && track.fadeInSec > 0
          ? Math.min(1, localElapsed / track.fadeInSec)
          : 1;
      const length = track.end - track.start;
      const defaultFadeOut = track.role === "bgm" && length >= 1.5 ? Math.min(1.2, length * 0.15) : 0;
      const fadeOutSec = track.fadeOutSec || defaultFadeOut;
      const fadeOut = fadeOutSec > 0 && length > fadeOutSec ? Math.min(1, localRemain / fadeOutSec) : 1;
      el.muted = muted || Boolean(track.muted);
      const gain = clipGainAt(track.gainPoints, (track.sourceStart ?? 0) + localElapsed);
      el.volume = Math.min(1, Math.max(0, baseVol * gain * duckFactor * fadeIn * fadeOut * mixGain));
      el.playbackRate = rate;

      const inRange =
        currentTimeSec >= track.start && currentTimeSec < track.end;
      const expected = Math.max(
        0,
        (track.sourceStart ?? 0) + (currentTimeSec - track.start),
      );
      const pastMediaEnd =
        Number.isFinite(el.duration) &&
        el.duration > 0 &&
        expected >= el.duration - 0.05;

      if (playing && inRange && !pastMediaEnd) {
        if (el.readyState >= 1 && Math.abs(el.currentTime - expected) > 0.25) {
          try {
            el.currentTime = expected;
          } catch {
            // ignore seek error before decode
          }
        }
        if (el.paused && !this.pendingPlays.has(track.id)) {
          this.pendingPlays.add(track.id);
          void el
            .play()
            .catch(() => undefined)
            .finally(() => {
              this.pendingPlays.delete(track.id);
            });
        }
      } else {
        if (!el.paused) el.pause();
        // Keep paused tracks seeked to scrubbed position so resume has no stale-audio blip
        if (
          !playing &&
          inRange &&
          !pastMediaEnd &&
          el.readyState >= 1 &&
          Math.abs(el.currentTime - expected) > 0.1
        ) {
          try {
            el.currentTime = expected;
          } catch {
            // ignore
          }
        }
      }
    }
  }

  dispose() {
    for (const el of this.trackElements.values()) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    this.trackElements.clear();
    this.pendingPlays.clear();
    this.sfxBuffers.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.sfxOutput = null;
    }
  }
}
