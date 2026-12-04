// ============================================================================
// P4: Mobile Conversational Creation Flow (FR-38 ~ FR-40)
// ============================================================================

export const MOBILE_FIVE_STEPS = [
  "想法/素材",
  "整理内容",
  "查看草稿",
  "对话修改",
  "确认导出",
] as const;

export type MobileFlowStepIndex = 0 | 1 | 2 | 3 | 4;

export interface MobileLocalAsset {
  id: string;
  filename: string;
  localUri: string;
  durationSec: number;
  storedOnDevice: true;
  rawFootageUploaded: false;
}

export interface MobileChatTurn {
  role: "user" | "assistant";
  text: string;
  draftPreviewReady?: boolean;
  progressPct?: number;
}

export interface MobileCompanionSession {
  sessionId: string;
  stepIndex: MobileFlowStepIndex;
  stepName: (typeof MOBILE_FIVE_STEPS)[number];
  requiresTimelineUI: false;
  assets: MobileLocalAsset[];
  cloudDisclosure: {
    rawVideoStaysLocal: true;
    cloudProcessedItems: string[];
    noticeText: string;
  };
  messages: MobileChatTurn[];
  draftVersion: number;
  exportedVideoPath: string | null;
}

/**
 * FR-38 & FR-39: Start a mobile conversational Vlog session with local-first privacy disclosure.
 */
export function startMobileVlogSession(
  ideaPrompt: string,
  localClips: Array<{ id: string; filename: string; localUri: string; durationSec: number }>,
): MobileCompanionSession {
  const assets: MobileLocalAsset[] = localClips.map((c) => ({
    ...c,
    storedOnDevice: true,
    rawFootageUploaded: false,
  }));

  return {
    sessionId: `mob_${Date.now()}`,
    stepIndex: 0,
    stepName: MOBILE_FIVE_STEPS[0],
    requiresTimelineUI: false,
    assets,
    cloudDisclosure: {
      rawVideoStaysLocal: true,
      cloudProcessedItems: ["对话指令文本", "镜头摘要与字幕文字"],
      noticeText: "原片视频始终保存在手机本地，不上传原始素材；仅对话指令与文字摘要由云端模型处理。",
    },
    messages: [
      { role: "user", text: ideaPrompt },
      {
        role: "assistant",
        text: `已收到 ${assets.length} 段本地素材，正在按「${ideaPrompt}」整理草稿…`,
        draftPreviewReady: false,
        progressPct: 25,
      },
    ],
    draftVersion: 0,
    exportedVideoPath: null,
  };
}

/**
 * FR-40: Advance through the 5-step mobile workflow without ever needing a professional timeline.
 */
export function advanceMobileFlowStep(
  session: MobileCompanionSession,
  userFeedback?: string,
): MobileCompanionSession {
  const nextIdx = Math.min(4, session.stepIndex + 1) as MobileFlowStepIndex;
  const nextMessages = [...session.messages];
  let draftVersion = session.draftVersion;
  let exportedVideoPath = session.exportedVideoPath;

  if (nextIdx === 1) {
    nextMessages.push({
      role: "assistant",
      text: `已完成内容整理：共 ${session.assets.length} 段本地素材，准备生成草稿。`,
      progressPct: 50,
    });
  } else if (nextIdx === 2) {
    draftVersion = Math.max(1, draftVersion + 1);
    nextMessages.push({
      role: "assistant",
      text: `草稿 v${draftVersion} 已生成，可直接在对话中预览并提修改意见。`,
      draftPreviewReady: true,
      progressPct: 75,
    });
  } else if (nextIdx === 3) {
    if (userFeedback) {
      nextMessages.push({ role: "user", text: userFeedback });
    }
    draftVersion += 1;
    nextMessages.push({
      role: "assistant",
      text: `已根据反馈「${userFeedback || "节奏更轻快"}」更新至草稿 v${draftVersion}。`,
      draftPreviewReady: true,
      progressPct: 90,
    });
  } else if (nextIdx === 4) {
    exportedVideoPath = `local://exports/${session.sessionId}_vlog_v${Math.max(1, draftVersion)}.mp4`;
    nextMessages.push({
      role: "assistant",
      text: `已在本机完成成片导出：${exportedVideoPath}`,
      draftPreviewReady: true,
      progressPct: 100,
    });
  }

  return {
    ...session,
    stepIndex: nextIdx,
    stepName: MOBILE_FIVE_STEPS[nextIdx],
    messages: nextMessages,
    draftVersion,
    exportedVideoPath,
  };
}
