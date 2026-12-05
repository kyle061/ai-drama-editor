export function packTimelineLanes<T extends { start: number; end: number }>(clips: readonly T[]): T[][] {
  const lanes: T[][] = [];
  for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
    const lane = lanes.find((items) => (items.at(-1)?.end ?? 0) <= clip.start + 0.000001);
    if (lane) lane.push(clip);
    else lanes.push([clip]);
  }
  return lanes;
}
