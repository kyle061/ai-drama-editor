import { AppError } from "./errors.js";
import { nid } from "./ids.js";
import { clipDurationMs, clipSpeed } from "./time.js";
import type {
  Clip,
  Command,
  Cue,
  Impact,
  Project,
  AtomicOperationRecord,
} from "./types.js";

export function applyCommands(
  project: Project,
  commands: Command[],
): { project: Project; impact: Impact; operations: AtomicOperationRecord[] } {
  const next = structuredClone(project);
  const impact: Impact = {
    notes: [],
    removedCueIds: [],
    manualCueIds: [],
    createdIds: [],
  };
  const operations: AtomicOperationRecord[] = [];
  for (const command of commands) {
    for (const value of Object.values(command)) {
      if (typeof value === "number" && !Number.isFinite(value))
        throw new AppError("bad_number", "时间和数值必须有效");
    }
    const before = {
      clips: structuredClone(next.clips),
      cues: structuredClone(next.cues),
    };
    applyOne(next, command, impact);
    const affected = <T extends { id: string }>(old: T[], current: T[]) => {
      const a = new Map(old.map((v) => [v.id, v])),
        b = new Map(current.map((v) => [v.id, v]));
      const ids = [...new Set([...a.keys(), ...b.keys()])].filter(
        (id) => JSON.stringify(a.get(id)) !== JSON.stringify(b.get(id)),
      );
      return {
        before: ids.flatMap((id) => (a.has(id) ? [a.get(id)!] : [])),
        after: ids.flatMap((id) =>
          b.has(id) ? [structuredClone(b.get(id)!)] : [],
        ),
      };
    };
    const clips = affected(before.clips, next.clips),
      cues = affected(before.cues, next.cues);
    operations.push({
      operationId: nid("operation"),
      operationType: command.type,
      projectId: project.id,
      baseRevision: project.mutationGeneration,
      targetId:
        "clipId" in command
          ? command.clipId
          : "cueId" in command
            ? command.cueId
            : command.type === "addClip"
              ? command.clip.id
              : command.type === "addCue"
                ? command.cue.id
                : "track" in command
                  ? command.track
                  : project.id,
      parameters: structuredClone(command),
      before: { clips: clips.before, cues: cues.before },
      after: { clips: clips.after, cues: cues.after },
    });
  }
  return { project: next, impact, operations };
}

function applyOne(project: Project, command: Command, impact: Impact): void {
  switch (command.type) {
    case "addClip":
      return addClip(project, command.clip, impact, command.ripple);
    case "split":
      return splitClip(project, command, impact);
    case "trim":
      return trimClip(project, command, impact);
    case "move":
      return moveClip(project, command, impact);
    case "delete":
      return deleteClip(project, command, impact);
    case "setVolume":
      return setVolume(project, command);
    case "setAudioFades": {
      const clip = clipById(project, command.clipId);
      assertMutable(clip, "调整声音", command.overrideLock ?? false);
      if (
        command.fadeInMs < 0 ||
        command.fadeOutMs < 0 ||
        command.fadeInMs + command.fadeOutMs > clipDurationMs(clip)
      )
        throw new AppError(
          "audio_fade_range",
          "声音淡入与淡出时长之和不能超过片段时长",
        );
      clip.audioFadeInMs = command.fadeInMs;
      clip.audioFadeOutMs = command.fadeOutMs;
      return;
    }
    case "setTransition":
      return setTransition(project, command);
    case "setTransitionOut":
      return setTransitionOut(project, command);
    case "setSpeed":
      return setSpeed(project, command);
    case "setFilter":
      return setFilter(project, command);
    case "closeGaps":
      return closeGaps(project, command, impact);
    case "replaceTrackClips":
      return replaceTrackClips(project, command, impact);
    case "setLock":
      return setLock(project, command);
    case "setVideoLayout":
      throw new AppError("go_required", "画面布局仅由 Go 原子执行器处理");
    case "setCrop":
      return setCrop(project, command);
    case "attachImportedAudio":
      return attachAudio(project, command);
    case "clearAudio":
      return clearAudio(project, command);
    case "addCue":
      return addCue(
        project,
        command.cue,
        command.overrideLock ?? false,
        impact,
      );
    case "updateCue":
      return updateCue(project, command, impact);
    case "deleteCue":
      return deleteCue(project, command, impact);
    default: {
      const unknown: never = command;
      throw new AppError(
        "bad_command",
        `不认识的编辑命令：${JSON.stringify(unknown)}`,
      );
    }
  }
}

function clipById(project: Project, clipId: string): Clip {
  const clip = project.clips.find((item) => item.id === clipId);
  if (!clip) throw new AppError("missing_clip", `找不到片段 ${clipId}`);
  return clip;
}

function assertMutable(
  clip: Clip,
  action: string,
  overrideLock: boolean,
): void {
  if (clip.locked && !overrideLock) {
    throw new AppError("locked", `片段已锁定，不能${action}`, {
      clipId: clip.id,
    });
  }
}

function linkedCues(project: Project, clipId: string): Cue[] {
  return project.cues.filter((cue) => cue.clipId === clipId);
}

function removeCue(project: Project, cue: Cue, impact: Impact): void {
  project.cues = project.cues.filter((item) => item.id !== cue.id);
  impact.removedCueIds.push(cue.id);
  if (cue.manualProof || cue.origin === "manual") {
    impact.manualCueIds.push(cue.id);
    impact.notes.push(`手动字幕「${cue.text}」随片段一起处理`);
  }
}

function sameLane(a: Clip, b: Clip): boolean {
  return a.track === b.track && (a.audioLayer ?? 0) === (b.audioLayer ?? 0);
}

function shiftFollowers(
  project: Project,
  clip: Clip,
  atMs: number,
  deltaMs: number,
  exceptId?: string,
): void {
  if (deltaMs === 0) return;
  for (const other of project.clips) {
    if (other.id === exceptId || !sameLane(other, clip)) continue;
    if (other.timelineInMs >= atMs - 0.5) {
      if (other.locked)
        throw new AppError(
          "locked_follower",
          "后续片段已锁定，不能移动其时间位置；请先解锁后再进行波纹编辑",
        );
      other.timelineInMs += deltaMs;
    }
  }
}

function addClip(
  project: Project,
  clip: Clip,
  impact: Impact,
  ripple = true,
): void {
  if (project.clips.some((item) => item.id === clip.id)) return;
  if (!project.assets.some((asset) => asset.id === clip.assetId)) {
    throw new AppError(
      "missing_asset",
      `片段引用了不存在的素材 ${clip.assetId}`,
    );
  }
  const duration = clipDurationMs(clip);
  const asset = project.assets.find((a) => a.id === clip.assetId)!;
  if (
    ![
      clip.sourceInMs,
      clip.sourceOutMs,
      clip.timelineInMs,
      clip.volume,
      clip.cropX,
      clip.cropY,
    ].every(Number.isFinite) ||
    clip.sourceInMs < 0 ||
    (asset.kind !== "image" && clip.sourceOutMs > asset.durationMs + 5)
  )
    throw new AppError("bad_range", "片段范围超出素材或包含非法数值");
  if (duration <= 0) throw new AppError("bad_range", "片段时长必须大于 0");
  const next = structuredClone(clip);
  if (next.timelineInMs < 0) {
    next.timelineInMs = project.clips
      .filter((item) => sameLane(item, next))
      .reduce(
        (end, item) => Math.max(end, item.timelineInMs + clipDurationMs(item)),
        0,
      );
  }
  if (ripple) shiftFollowers(project, next, next.timelineInMs, duration);
  project.clips.push(next);
  impact.createdIds.push(next.id);
}

function splitClip(
  project: Project,
  command: Extract<Command, { type: "split" }>,
  impact: Impact,
): void {
  if (project.clips.some((item) => item.id === command.rightId)) return;
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "分割", command.overrideLock ?? false);
  const speed = clipSpeed(clip);
  const duration = clipDurationMs(clip);
  const atMs =
    command.atSourceMs != null
      ? clip.timelineInMs + Math.round((command.atSourceMs - clip.sourceInMs) / speed)
      : command.atMs;
  if (atMs == null) throw new AppError("bad_split", "分割命令缺少时间位置");
  const offset = atMs - clip.timelineInMs;
  if (offset < 40 || duration - offset < 40) {
    throw new AppError("bad_split", "分割点必须离开片段两端至少 40 毫秒");
  }
  if (
    offset < (clip.audioFadeInMs || 0) ||
    duration - offset < (clip.audioFadeOutMs || 0)
  )
    throw new AppError(
      "audio_fade_split",
      "分割点位于声音淡入淡出区域，请先缩短声音淡入淡出时长",
    );
  const right: Clip = {
    ...structuredClone(clip),
    id: command.rightId,
    timelineInMs: atMs,
    sourceInMs: clip.sourceInMs + offset,
    audioFadeInMs: 0,
  };
  clip.audioFadeOutMs = 0;
  clip.sourceOutMs = clip.sourceInMs + offset;
  const rightGroups = new Map<string, string>();
  const rightGroup = (group: string) => {
    if (!rightGroups.has(group)) rightGroups.set(group, nid("grp"));
    return rightGroups.get(group)!;
  };
  for (const cue of [...linkedCues(project, clip.id)]) {
    const cueEnd = cue.offsetInClipMs + cue.durationMs;
    if (cue.offsetInClipMs >= offset) {
      cue.groupId = rightGroup(cue.groupId);
      cue.clipId = right.id;
      cue.offsetInClipMs -= offset;
    } else if (cueEnd > offset) {
      const rightCue: Cue = {
        ...structuredClone(cue),
        id: nid("cue"),
        groupId: rightGroup(cue.groupId),
        offsetInClipMs: 0,
        durationMs: cueEnd - offset,
        clipId: right.id,
      };
      cue.durationMs = offset - cue.offsetInClipMs;
      project.cues.push(rightCue);
      impact.createdIds.push(rightCue.id);
      if (cue.manualProof)
        impact.notes.push("手动字幕在分割点被拆成两段，校对标记仍保留");
    }
  }
  project.clips.push(right);
  impact.createdIds.push(right.id);
}

function trimClip(
  project: Project,
  command: Extract<Command, { type: "trim" }>,
  impact: Impact,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "裁切", command.overrideLock ?? false);
  const asset = project.assets.find((item) => item.id === clip.assetId);
  const speed = clipSpeed(clip);
  const oldDuration = clipDurationMs(clip);
  const nextIn = command.sourceInMs ?? clip.sourceInMs;
  const nextOut = command.sourceOutMs ?? clip.sourceOutMs;
  if ((clip.audioFadeInMs || 0) + (clip.audioFadeOutMs || 0) > nextOut - nextIn)
    throw new AppError(
      "audio_fade_range",
      "裁切后不足以容纳声音淡入淡出，请先缩短淡入淡出时长",
    );
  if (nextOut - nextIn < 40)
    throw new AppError("bad_range", "裁切后的片段至少保留 40 毫秒");
  if (
    asset &&
    asset.kind !== "image" &&
    (nextIn < 0 || nextOut > asset.durationMs + 5)
  ) {
    throw new AppError("bad_range", "裁切范围超出素材时长");
  }
  const head = Math.round((nextIn - clip.sourceInMs) / speed);
  if (head !== 0) {
    for (const cue of [...linkedCues(project, clip.id)]) {
      cue.offsetInClipMs -= head;
      if (cue.offsetInClipMs < 0) {
        cue.durationMs += cue.offsetInClipMs;
        cue.offsetInClipMs = 0;
      }
      if (cue.durationMs <= 0) removeCue(project, cue, impact);
    }
  }
  clip.sourceInMs = nextIn;
  clip.sourceOutMs = nextOut;
  const newDuration = clipDurationMs(clip);
  for (const cue of [...linkedCues(project, clip.id)]) {
    if (cue.offsetInClipMs >= newDuration) removeCue(project, cue, impact);
    else if (cue.offsetInClipMs + cue.durationMs > newDuration)
      cue.durationMs = newDuration - cue.offsetInClipMs;
  }
  if (command.ripple !== false)
    shiftFollowers(
      project,
      clip,
      clip.timelineInMs + oldDuration,
      newDuration - oldDuration,
      clip.id,
    );
}

function moveClip(
  project: Project,
  command: Extract<Command, { type: "move" }>,
  _impact: Impact,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "移动", command.overrideLock ?? false);
  if (command.ripple === false) {
    clip.timelineInMs = command.timelineInMs;
    return;
  }
  const duration = clipDurationMs(clip);
  const oldStart = clip.timelineInMs;
  project.clips = project.clips.filter((item) => item.id !== clip.id);
  shiftFollowers(project, clip, oldStart + duration, -duration);
  let target = Math.max(0, Math.round(command.timelineInMs));
  const overlapping = project.clips.find(
    (c) =>
      sameLane(c, clip) &&
      target > c.timelineInMs &&
      target < c.timelineInMs + clipDurationMs(c),
  );
  if (overlapping) {
    const mid = overlapping.timelineInMs + clipDurationMs(overlapping) / 2;
    target =
      target < mid
        ? overlapping.timelineInMs
        : overlapping.timelineInMs + clipDurationMs(overlapping);
  }
  shiftFollowers(project, clip, target, duration);
  clip.timelineInMs = target;
  project.clips.push(clip);
}

function deleteClip(
  project: Project,
  command: Extract<Command, { type: "delete" }>,
  impact: Impact,
): void {
  const clip = clipById(project, command.clipId);
  if (clip.mustKeep && !command.releaseMustKeep) {
    throw new AppError("must_keep", "必留片段不能删除", { clipId: clip.id });
  }
  assertMutable(clip, "删除", command.overrideLock ?? false);
  const ripple = command.ripple !== false;
  const start = clip.timelineInMs;
  const duration = clipDurationMs(clip);
  for (const cue of [...linkedCues(project, clip.id)])
    removeCue(project, cue, impact);
  project.clips = project.clips.filter((item) => item.id !== clip.id);
  if (ripple) shiftFollowers(project, clip, start + duration, -duration);
  impact.notes.push(
    `删除片段 ${clip.id}${ripple ? "，后续片段已前移" : "，保留空隙"}`,
  );
}

function setVolume(
  project: Project,
  command: Extract<Command, { type: "setVolume" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "调整音量", command.overrideLock ?? false);
  if (command.volume < 0 || command.volume > 2)
    throw new AppError("bad_volume", "音量必须在 0 到 2 之间");
  clip.volume = command.volume;
}

function setTransition(
  project: Project,
  command: Extract<Command, { type: "setTransition" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "设置转场", command.overrideLock ?? false);
  if (
    command.transition &&
    (command.transition.durationMs < 40 ||
      command.transition.durationMs > 2000 ||
      command.transition.durationMs > clipDurationMs(clip))
  ) {
    throw new AppError("bad_transition", "转场时长需在 40 到 2000 毫秒之间");
  }
  clip.transitionIn = command.transition;
}

function setTransitionOut(
  project: Project,
  command: Extract<Command, { type: "setTransitionOut" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "设置淡出", command.overrideLock ?? false);
  if (
    command.transition &&
    (command.transition.durationMs < 40 ||
      command.transition.durationMs > 2000 ||
      command.transition.durationMs > clipDurationMs(clip))
  ) {
    throw new AppError("bad_transition", "淡出时长需在 40 到 2000 毫秒之间");
  }
  clip.transitionOut = command.transition;
}

function setSpeed(
  project: Project,
  command: Extract<Command, { type: "setSpeed" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "调整倍速", command.overrideLock ?? false);
  if (command.speed < 0.25 || command.speed > 4) {
    throw new AppError("bad_speed", "倍速需在 0.25x 到 4x 之间");
  }
  const oldSpeed = clipSpeed(clip);
  const oldDuration = clipDurationMs(clip);
  clip.speed = Math.round(command.speed * 100) / 100;
  const newSpeed = clipSpeed(clip);
  const newDuration = clipDurationMs(clip);
  const ratio = oldSpeed / newSpeed;
  for (const cue of linkedCues(project, clip.id)) {
    cue.offsetInClipMs = Math.round(cue.offsetInClipMs * ratio);
    cue.durationMs = Math.max(40, Math.round(cue.durationMs * ratio));
  }
  shiftFollowers(
    project,
    clip,
    clip.timelineInMs + oldDuration,
    newDuration - oldDuration,
    clip.id,
  );
}

function setFilter(
  project: Project,
  command: Extract<Command, { type: "setFilter" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "调整调色滤镜", command.overrideLock ?? false);
  if (command.filter) {
    const { brightness = 0, contrast = 1, saturation = 1 } = command.filter;
    if (
      brightness < -1 ||
      brightness > 1 ||
      contrast < 0 ||
      contrast > 3 ||
      saturation < 0 ||
      saturation > 3
    ) {
      throw new AppError("bad_filter", "滤镜参数超出有效范围");
    }
  }
  clip.filter = command.filter;
}

function closeGaps(
  project: Project,
  command: Extract<Command, { type: "closeGaps" }>,
  impact: Impact,
): void {
  const lanes = new Map<number, Clip[]>();
  for (const clip of project.clips.filter((c) => c.track === command.track)) {
    const lane = command.track === "video" ? clip.videoLayer ?? 0 : clip.audioLayer ?? 0;
    const clips = lanes.get(lane) ?? [];
    clips.push(clip);
    lanes.set(lane, clips);
  }
  for (const trackClips of lanes.values()) {
    trackClips.sort((a, b) => a.timelineInMs - b.timelineInMs);
    let cursor = 0;
    for (const clip of trackClips) {
      if (Math.abs(clip.timelineInMs - cursor) > 1) {
        assertMutable(clip, "清理空隙", command.overrideLock ?? false);
        clip.timelineInMs = cursor;
      }
      cursor += clipDurationMs(clip);
    }
  }
  impact.notes.push("已收紧时间线空隙");
}

function replaceTrackClips(
  project: Project,
  command: Extract<Command, { type: "replaceTrackClips" }>,
  impact: Impact,
): void {
  const existing = project.clips.filter((c) => c.track === command.track);
  for (const clip of existing) {
    if (clip.locked && !command.overrideLock) {
      throw new AppError("locked", "轨道中存在已锁定片段，请先解锁后再重组");
    }
  }
  for (const clip of command.clips) {
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset) {
      throw new AppError(
        "missing_asset",
        `片段引用了不存在的素材 ${clip.assetId}`,
      );
    }
    if (
      clip.timelineInMs < 0 ||
      clip.sourceInMs < 0 ||
      (asset.kind !== "image" && clip.sourceOutMs > asset.durationMs + 20) ||
      clip.sourceOutMs - clip.sourceInMs < 40 ||
      clipSpeed(clip) < 0.25 ||
      clipSpeed(clip) > 4
    ) {
      throw new AppError("bad_range", "重组片段时间范围无效");
    }
  }
  // Collect source cues bound to old clips with their original asset time ranges so we can rebind!
  const oldCuesWithSource = project.cues
    .filter((cue) => existing.some((c) => c.id === cue.clipId))
    .map((cue) => {
      const clip = existing.find((c) => c.id === cue.clipId)!;
      const spd = clipSpeed(clip);
      return {
        cue: structuredClone(cue),
        assetId: clip.assetId,
        sourceInMs: clip.sourceInMs + Math.round(cue.offsetInClipMs * spd),
        sourceOutMs:
          clip.sourceInMs +
          Math.round((cue.offsetInClipMs + cue.durationMs) * spd),
      };
    });
  // Remove old track clips and their linked cues
  const oldIds = new Set(existing.map((c) => c.id));
  project.clips = project.clips.filter((c) => !oldIds.has(c.id));
  project.cues = project.cues.filter((cue) => !cue.clipId || !oldIds.has(cue.clipId));
  // Pack new clips cleanly onto timeline
  let cursor = 0;
  const placed: Clip[] = [];
  for (const raw of command.clips) {
    const next = structuredClone(raw);
    next.track = command.track;
    next.timelineInMs = cursor;
    cursor += clipDurationMs(next);
    placed.push(next);
    project.clips.push(next);
    impact.createdIds.push(next.id);
  }
  // Rebind overlapping cues onto the newly assembled clips!
  const groupRemap = new Map<string, string>();
  for (const clip of placed) {
    const spd = clipSpeed(clip);
    for (const item of oldCuesWithSource) {
      if (item.assetId !== clip.assetId) continue;
      const overlapIn = Math.max(clip.sourceInMs, item.sourceInMs);
      const overlapOut = Math.min(clip.sourceOutMs, item.sourceOutMs);
      if (overlapOut - overlapIn < 120) continue;
      const key = clip.id + ":" + item.cue.groupId;
      if (!groupRemap.has(key)) groupRemap.set(key, nid("grp"));
      const rebound: Cue = {
        ...structuredClone(item.cue),
        id: nid("cue"),
        groupId: groupRemap.get(key)!,
        clipId: clip.id,
        offsetInClipMs: Math.round((overlapIn - clip.sourceInMs) / spd),
        durationMs: Math.max(40, Math.round((overlapOut - overlapIn) / spd)),
        absoluteInMs: undefined,
      };
      project.cues.push(rebound);
      impact.createdIds.push(rebound.id);
    }
  }
  impact.notes.push(`已重组 ${placed.length} 个片段并同步关联字幕`);
}

function setLock(
  project: Project,
  command: Extract<Command, { type: "setLock" }>,
): void {
  const clip = clipById(project, command.clipId);
  if (command.locked !== undefined) clip.locked = command.locked;
  if (command.mustKeep !== undefined) clip.mustKeep = command.mustKeep;
}

function setCrop(
  project: Project,
  command: Extract<Command, { type: "setCrop" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "调整裁切", command.overrideLock ?? false);
  if (
    command.cropX < 0 ||
    command.cropX > 1 ||
    command.cropY < 0 ||
    command.cropY > 1
  ) {
    throw new AppError("bad_crop", "裁切焦点必须在 0 到 1 之间");
  }
  clip.cropX = command.cropX;
  clip.cropY = command.cropY;
}

function attachAudio(
  project: Project,
  command: Extract<Command, { type: "attachImportedAudio" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "替换音轨", command.overrideLock ?? false);
  const asset = project.assets.find((item) => item.id === command.assetId);
  if (!asset || (asset.kind !== "audio" && !asset.hasAudio)) {
    throw new AppError("missing_asset", "导入音轨必须是音频素材");
  }
  clip.importedAudioAssetId = asset.id;
  clip.audioStatus = "imported";
}

function clearAudio(
  project: Project,
  command: Extract<Command, { type: "clearAudio" }>,
): void {
  const clip = clipById(project, command.clipId);
  assertMutable(clip, "清除音轨", command.overrideLock ?? false);
  clip.importedAudioAssetId = undefined;
  clip.audioStatus = "none";
}

function addCue(
  project: Project,
  cue: Cue,
  overrideLock: boolean,
  impact: Impact,
): void {
  if (project.cues.some((item) => item.id === cue.id)) return;
  if (cue.clipId) {
    const clip = clipById(project, cue.clipId);
    assertMutable(clip, "添加字幕", overrideLock);
  }
  if (cue.durationMs <= 0)
    throw new AppError("bad_range", "字幕时长必须大于 0");
  project.cues.push(structuredClone(cue));
  impact.createdIds.push(cue.id);
}

function updateCue(
  project: Project,
  command: Extract<Command, { type: "updateCue" }>,
  impact: Impact,
): void {
  const cue = project.cues.find((item) => item.id === command.cueId);
  if (!cue) throw new AppError("missing_cue", `找不到字幕 ${command.cueId}`);
  if (cue.clipId)
    assertMutable(
      clipById(project, cue.clipId),
      "修改字幕",
      command.overrideLock ?? false,
    );
  if (
    command.text !== undefined &&
    command.text !== cue.text &&
    cue.role === "source"
  ) {
    for (const other of project.cues) {
      if (other.groupId === cue.groupId && other.id !== cue.id) {
        other.stale = true;
        impact.notes.push(
          `译文「${other.language}」已标为待更新，未覆盖现有文字`,
        );
      }
    }
  }
  if (command.text !== undefined) cue.text = command.text;
  if (command.offsetInClipMs !== undefined)
    cue.offsetInClipMs = command.offsetInClipMs;
  if (command.absoluteInMs !== undefined && !cue.clipId)
    cue.absoluteInMs = command.absoluteInMs;
  if (command.durationMs !== undefined) cue.durationMs = command.durationMs;
  if (command.manualProof !== undefined) {
    cue.manualProof = command.manualProof;
    if (command.manualProof) cue.stale = false;
  }
  if (command.style) cue.style = command.style;
}

function deleteCue(
  project: Project,
  command: Extract<Command, { type: "deleteCue" }>,
  impact: Impact,
): void {
  const cue = project.cues.find((item) => item.id === command.cueId);
  if (!cue) return;
  if (cue.clipId)
    assertMutable(
      clipById(project, cue.clipId),
      "删除字幕",
      command.overrideLock ?? false,
    );
  removeCue(project, cue, impact);
}
