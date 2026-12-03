import fsp from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "public", "workspace", "sfx");

export function encodeWavMono16(samples, sampleRate = 44100) {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buffer;
}

export function synthSfxSamples(name, sampleRate = 44100) {
  const durations = {
    whoosh: 0.42,
    pop: 0.14,
    ding: 0.55,
    tap: 0.08,
    swoosh: 0.34,
  };
  const dur = durations[name] || 0.25;
  const len = Math.floor(dur * sampleRate);
  const out = new Float32Array(len);

  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const u = i / len;
    if (name === "pop") {
      const env = Math.exp(-t * 28);
      const freq = 220 + 480 * Math.exp(-t * 45);
      out[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.7;
    } else if (name === "ding") {
      const env = Math.exp(-t * 6.5);
      out[i] =
        (Math.sin(2 * Math.PI * 1046.5 * t) * 0.55 +
          Math.sin(2 * Math.PI * 1567.98 * t) * 0.3 +
          Math.sin(2 * Math.PI * 2093 * t) * 0.15) *
        env *
        0.65;
    } else if (name === "tap") {
      const env = Math.exp(-t * 55);
      out[i] = Math.sin(2 * Math.PI * 640 * t) * env * 0.6;
    } else {
      // whoosh / swoosh: shaped filtered noise + subtle sub sweep
      const env = Math.sin(Math.PI * u) ** 1.4;
      const white = Math.random() * 2 - 1;
      const cutoff =
        name === "swoosh"
          ? 0.18 + 0.35 * Math.sin(Math.PI * u)
          : 0.12 + 0.25 * u;
      lp += cutoff * (white - lp);
      const tone = Math.sin(2 * Math.PI * (120 + 260 * u) * t) * 0.15;
      out[i] = (lp * 0.8 + tone) * env * 0.7;
    }
  }
  return out;
}

export async function generateAllSfx(targetDir = outDir) {
  await fsp.mkdir(targetDir, { recursive: true });
  const names = ["whoosh", "pop", "ding", "tap", "swoosh"];
  const generated = [];
  for (const name of names) {
    const wav = encodeWavMono16(synthSfxSamples(name));
    const file = path.join(targetDir, `${name}.wav`);
    await fsp.writeFile(file, wav);
    generated.push(file);
  }
  return generated;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  generateAllSfx()
    .then((files) => {
      console.log(
        `✓ 已生成 ${files.length} 个基础音效文件 -> public/workspace/sfx/`,
      );
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
