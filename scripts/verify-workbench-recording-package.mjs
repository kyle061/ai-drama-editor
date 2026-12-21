import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyWorkbenchRecordingPackage({ base, log, directory, ffmpeg, ffprobe, fetchMotion }) {
  const result = await evaluateInstalledWorkbench({ base, log }, async () => {
    const bridge = window.autoStudioDesktop;
    const fixture = document.createElement("div");
    Object.assign(fixture.style, {
      position: "fixed", inset: "0", zIndex: "999999", backgroundColor: "#d61a22",
    });
    document.body.append(fixture);
    const waitFor = async (predicate) => {
      const deadline = performance.now() + 15000;
      while (performance.now() < deadline) {
        const status = await bridge.recordingStatus();
        if (status.error) throw new Error(status.error);
        if (predicate(status)) return status;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("Timed out waiting for workbench recording");
    };
    try {
      const started = await bridge.startRecording(true);
      const canceled = await bridge.discardRecording();
      await bridge.startRecording(false);
      const red = await waitFor((status) => status.state === "recording" && status.seconds >= 1);
      await bridge.pauseRecording(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const paused = await bridge.recordingStatus();
      fixture.style.backgroundColor = "#144be9";
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const held = await bridge.recordingStatus();
      await bridge.pauseRecording(false);
      await waitFor((status) => status.seconds >= red.seconds + 1);
      const saved = await bridge.stopRecording();
      return { asset: saved.asset, seconds: saved.seconds, beganWaiting: started.state === "waiting", canceled: canceled.state === "idle", paused, held };
    } finally {
      await bridge.discardRecording();
      fixture.remove();
    }
  });
  assert.equal(result.beganWaiting, true);
  assert.equal(result.canceled, true);
  assert.equal(result.paused.state, "paused");
  assert.equal(result.held.seconds, result.paused.seconds);
  assert.equal(result.asset.kind, "video");
  assert.equal(result.asset.mode, "copy");
  assert.equal(result.asset.probe.hasAudio, false);
  const response = await fetchMotion(result.asset.url);
  assert(response.ok);
  const file = path.join(directory, "installed-workbench-recording.mp4");
  await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
  const probe = JSON.parse(execFileSync(ffprobe, [
    "-v", "error", "-show_streams", "-show_format", "-of", "json", file,
  ], { encoding: "utf8" }));
  const [video] = probe.streams;
  assert.deepEqual([video.codec_name, video.width, video.height, video.r_frame_rate], ["h264", 1280, 720, "12/1"]);
  assert.equal(probe.streams.length, 1);
  assert(Math.abs(Number(probe.format.duration) - result.seconds) < 0.09);
  const pixel = (seconds) => execFileSync(ffmpeg, [
    "-v", "error", "-ss", String(seconds), "-i", file, "-frames:v", "1",
    "-vf", "crop=2:2:639:359", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
  ]);
  const red = pixel(0.3);
  const blue = pixel(result.seconds - 0.3);
  assert(red.length && red[0] > red[2] + 100, "First frames did not record the red workbench");
  assert(blue.length && blue[2] > blue[0] + 100, "Resumed frames did not record the blue workbench");
  return { frames: Number(video.nb_frames), pausedWithoutAddingFrames: true, resumed: true, offlineAsset: true };
}
