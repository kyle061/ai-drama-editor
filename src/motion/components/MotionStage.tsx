import React, { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasOverlay, MotionTimeline } from "../schema";
import { MOTION_FONT_STACKS } from "../stylePreferences";
import { getMotionFrame, mediaAspectFit, photoGalleryFrame } from "../renderFrames";
import { activeCaptionWord, captionWordSpans } from "../captionWords";
import { captionTranslation } from "../captionDisplay";
import { getThemePalette } from "./easing";
import { TitleHook } from "./TitleHook";
import { KeyPointCard } from "./KeyPointCard";
import { DataCounter } from "./DataCounter";
import { SplitCompare } from "./SplitCompare";
import { HighlightQuote } from "./HighlightQuote";
import { PipOverlay } from "./PipOverlay";
import { TechFlowDiagram } from "./TechFlowDiagram";
import { MotionTextSelection } from "./motionTextTargets";
import { MotionVideoFrame } from "./MotionVideoFrame";
import { PhotoGalleryStage } from "./PhotoGalleryStage";
import { canvasOverlayFrame } from "../../shared/canvasOverlayClock";
import { evaluateCustomMotionLayer } from "../../shared/customMotionLayer";

type CaptionPosition = { x: number; y: number };
type OverlayTransform = Partial<Pick<CanvasOverlay, "x" | "y" | "scale">>;
type OverlayGesture = {
  id: string;
  pointerId: number;
  clientX: number;
  clientY: number;
  draft?: OverlayTransform;
} & (
  | { mode: "move"; x: number; y: number }
  | { mode: "scale"; scale: number; radiusX: number; radiusY: number }
);

function overlayScale(value: number) {
  return Math.round(Math.min(3, Math.max(0.3, value)) * 100) / 100;
}

export const MotionStage = React.memo(function MotionStage({
  timeline,
  currentTimeSec,
  displayWidth,
  displayHeight,
  playing = false,
  captureFrames = false,
  playbackRate = 1,
  showSafeArea = false,
  showSubtitles = true,
  onSelectOverlay,
  onSelectMotionText,
  selectedOverlayId,
  onUpdateOverlay,
  onMoveCaption,
}: {
  timeline: MotionTimeline;
  currentTimeSec: number;
  displayWidth: number;
  displayHeight: number;
  playing?: boolean;
  captureFrames?: boolean;
  playbackRate?: number;
  showSafeArea?: boolean;
  showSubtitles?: boolean;
  onSelectOverlay?: (overlayId: string) => void;
  onSelectMotionText?: (clipId: string, field: string) => void;
  selectedOverlayId?: string;
  onUpdateOverlay?: (overlayId: string, patch: Partial<CanvasOverlay>) => void;
  onMoveCaption?: (position: CaptionPosition) => void;
}) {
  const palette = getThemePalette(timeline.theme);
  const scaleFactor = displayWidth / timeline.width;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const backdropVideoRef = useRef<HTMLVideoElement | null>(null);
  const playPendingRef = useRef(new WeakSet<HTMLVideoElement>());
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [captionDrag, setCaptionDrag] = useState<CaptionPosition>();
  const captionDragRef = useRef<{
    x: number; y: number; clientX: number; clientY: number; pointerId: number; position?: CaptionPosition;
  }>();
  const clearCaptionDrag = () => {
    captionDragRef.current = undefined;
    setCaptionDrag(undefined);
  };
  const [editingOverlayId, setEditingOverlayId] = useState<string | null>(null);
  const [overlayDrag, setOverlayDrag] = useState<{ id: string; patch: OverlayTransform }>();
  const dragOverlayRef = useRef<OverlayGesture>();
  const clearOverlayDrag = () => {
    dragOverlayRef.current = undefined;
    setOverlayDrag(undefined);
  };

  const {
    media: activeMedia,
    motion: activeMotion,
    subtitle: activeSub,
    overlays: activeOverlays,
  } = getMotionFrame(timeline, currentTimeSec, showSubtitles);
  const aspectFit = mediaAspectFit(timeline, activeMedia);
  const gallery = photoGalleryFrame(timeline, activeMedia, currentTimeSec);

  const targetVideoTime =
    activeMedia && activeMedia.type === "video"
      ? Math.max(
          0,
          (activeMedia.sourceStart ?? 0) +
            Math.max(0, currentTimeSec - activeMedia.start),
        )
      : 0;

  useEffect(() => {
    if (captureFrames || activeMedia?.type !== "video") return;
    const syncVideo = (el: HTMLVideoElement) => {
      const applySeek = () => {
        if (el.readyState < 1) return;
        const clamped = Number.isFinite(el.duration) && el.duration > 0
          ? Math.min(targetVideoTime, Math.max(0, el.duration - 0.02))
          : targetVideoTime;
        const drift = Math.abs(el.currentTime - clamped);
        if (!playing) {
          if (!el.paused) el.pause();
          if (drift > 0.02) {
            try {
              el.currentTime = clamped;
            } catch {
              // ignore seek before decode ready
            }
          }
        } else {
          el.playbackRate = playbackRate;
          if (drift > 0.22) {
            try {
              el.currentTime = clamped;
            } catch {
              // ignore
            }
          }
          if (el.paused && !playPendingRef.current.has(el)) {
            playPendingRef.current.add(el);
            void el
              .play()
              .catch(() => undefined)
              .finally(() => {
                playPendingRef.current.delete(el);
              });
          }
        }
      };

      if (el.readyState >= 1) applySeek();
      else el.addEventListener("loadedmetadata", applySeek, { once: true });
      return () => el.removeEventListener("loadedmetadata", applySeek);
    };
    const cleanups = [videoRef.current, backdropVideoRef.current].flatMap((el) => el ? [syncVideo(el)] : []);
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [activeMedia?.id, activeMedia?.src, activeMedia?.type, targetVideoTime, playing, playbackRate, aspectFit, captureFrames]);

  const subtitleTokens = useMemo(() => {
    if (!activeSub) return null;
    const highlights = (activeSub.highlightWords || []).filter(Boolean);
    const highlightSet = new Set(highlights);
    if (!highlights.length) {
      return [{ text: activeSub.text, highlighted: false }];
    }
    const regex = new RegExp(
      `(${highlights.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
      "g",
    );
    return activeSub.text.split(regex).map((part) => ({
      text: part,
      highlighted: highlightSet.has(part),
    }));
  }, [activeSub?.id, activeSub?.text, activeSub?.highlightWords]);
  const wordSpans = useMemo(
    () => timeline.followCaptionWords && activeSub ? captionWordSpans(activeSub) : [],
    [activeSub, timeline.followCaptionWords],
  );
  const activeWord = activeCaptionWord(wordSpans, currentTimeSec);
  const foregroundFit = aspectFit === "cover" ? "cover" : "contain";
  const backdropStyle: React.CSSProperties = {
    position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
    filter: `blur(${Math.min(displayWidth, displayHeight) * 0.045}px) brightness(0.72)`,
    transform: "scale(1.16)", pointerEvents: "none",
  };

  const renderMotionComponent = () => {
    if (!activeMotion) return null;
    const sourceTime = Math.max(0, currentTimeSec - activeMotion.start);
    // The flow diagram already uses its own animation clock for its paths and pulses.
    const speed = activeMotion.component === "TechFlowDiagram" ? 1 : activeMotion.props.animationSpeed ?? 1;
    const localTime = sourceTime * speed;
    const duration = Math.max(0.1, activeMotion.end - activeMotion.start) * speed;

    switch (activeMotion.component) {
      case "TitleHook":
        return (
          <TitleHook
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
            shortSide={Math.min(displayWidth, displayHeight)}
          />
        );
      case "KeyPointCard":
        return (
          <KeyPointCard
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "DataCounter":
        return (
          <DataCounter
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "SplitCompare":
        return (
          <SplitCompare
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "HighlightQuote":
        return (
          <HighlightQuote
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "PipOverlay":
        return (
          <PipOverlay
            clip={activeMotion}
            localTime={localTime}
            sourceTime={sourceTime}
            captureFrames={captureFrames}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "TechFlowDiagram":
        return (
          <TechFlowDiagram
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
    }
  };

  const renderSubtitle = () => {
    if (!activeSub || !subtitleTokens) return null;
    const translation = timeline.showBilingualCaptions !== false
      ? captionTranslation(activeSub, timeline.captionDisplayLanguage)?.text : undefined;
    const style = timeline.captionStyle;
    const x = captionDrag?.x ?? style?.x ?? 50;
    const y = captionDrag?.y ?? style?.y ?? 92;
    const preset = style?.preset ?? "glass";
    const glass = preset === "glass";
    const outline = preset === "outline" || preset === "warm";
    const fontSize = (style?.fontSize ?? 32) * scaleFactor;
    const canDrag = !!onMoveCaption && !playing;

    return (
      <div
        style={{
          position: "absolute",
          left: `${x}%`,
          top: `${y}%`,
          transform: "translate(-50%, -100%)",
          width: "max-content",
          maxWidth: `${Math.min(88, 2 * Math.min(x, 100 - x) - 4)}%`,
          pointerEvents: "none",
          zIndex: 4,
        }}
      >
        <div
          data-clipforge-caption={activeSub.id}
          onPointerDown={canDrag ? (event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            captionDragRef.current = { x, y, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          } : undefined}
          onPointerMove={canDrag ? (event) => {
            const drag = captionDragRef.current;
            const stage = stageRef.current?.getBoundingClientRect();
            if (!drag || drag.pointerId !== event.pointerId || !stage || !stage.width || !stage.height) return;
            const dx = event.clientX - drag.clientX;
            const dy = event.clientY - drag.clientY;
            if (!drag.position && Math.hypot(dx, dy) < 3) return;
            const box = event.currentTarget.getBoundingClientRect();
            const half = Math.min(50, Math.max(6, box.width / stage.width * 50 + 2));
            const minimumY = Math.min(98, Math.max(4, box.height / stage.height * 100 + 2));
            const clamp = (value: number, min: number, max: number) => Number(Math.max(min, Math.min(max, value)).toFixed(1));
            const position = {
              x: clamp(drag.x + dx / stage.width * 100, half, 100 - half),
              y: clamp(drag.y + dy / stage.height * 100, minimumY, 98),
            };
            drag.position = position;
            setCaptionDrag(position);
          } : undefined}
          onPointerUp={canDrag ? (event) => {
            const drag = captionDragRef.current;
            if (drag?.pointerId !== event.pointerId) return;
            clearCaptionDrag();
            if (drag.position) onMoveCaption?.(drag.position);
          } : undefined}
          onPointerCancel={clearCaptionDrag}
          onLostPointerCapture={clearCaptionDrag}
          style={{
            pointerEvents: canDrag ? "auto" : "none",
            cursor: canDrag ? captionDrag ? "grabbing" : "grab" : undefined,
            touchAction: canDrag ? "none" : undefined,
            userSelect: canDrag ? "none" : undefined,
            padding: outline ? 0 : `${12 * scaleFactor}px ${22 * scaleFactor}px`,
            borderRadius: (glass ? 16 : 3) * scaleFactor,
            background: glass ? palette.subtitleBg : preset === "bar" ? "rgba(0,0,0,0.82)" : "transparent",
            border: glass ? "1px solid rgba(255, 255, 255, 0.14)" : undefined,
            backdropFilter: glass ? "blur(14px)" : undefined,
            WebkitBackdropFilter: glass ? "blur(14px)" : undefined,
            color: glass ? palette.subtitleText : preset === "warm" ? "#ffda74" : "#ffffff",
            WebkitTextStroke: outline ? `${Math.max(0.6, 1.5 * scaleFactor)}px rgba(0,0,0,0.92)` : undefined,
            paintOrder: outline ? "stroke fill" : undefined,
            fontSize,
            fontFamily: style?.fontFamily ? MOTION_FONT_STACKS[style.fontFamily] : undefined,
            fontWeight: style?.fontWeight ?? 620,
            lineHeight: 1.4,
            textAlign: "center",
            overflowWrap: "anywhere",
            boxShadow: glass ? `0 ${10 * scaleFactor}px ${28 * scaleFactor}px rgba(0,0,0,0.45)` : undefined,
          }}
        >
          {wordSpans.length > 0 ? (
            activeWord ? (
              <>
                {activeSub.text.slice(0, activeWord.from)}
                <span data-caption-word="active" style={{ color: "#64d2ff" }}>
                  {activeSub.text.slice(activeWord.from, activeWord.to)}
                </span>
                {activeSub.text.slice(activeWord.to)}
              </>
            ) : activeSub.text
          ) : subtitleTokens.map((token, idx) =>
            token.highlighted ? (
              <span
                key={idx}
                style={{
                  color: "#ffd60a",
                  fontWeight: 760,
                }}
              >
                {token.text}
              </span>
            ) : (
              <span key={idx}>{token.text}</span>
            ),
          )}
          {translation && (
            <div
              style={{
                marginTop: 4 * scaleFactor,
                fontSize: fontSize * 22 / 32,
                fontWeight: 500,
                opacity: 0.84,
              }}
            >
              {translation}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={stageRef}
      data-motion-stage="true"
      onPointerMove={(event) => {
        const drag = dragOverlayRef.current;
        if (!drag || drag.pointerId !== event.pointerId || !stageRef.current || !onUpdateOverlay) return;
        const dx = event.clientX - drag.clientX;
        const dy = event.clientY - drag.clientY;
        if (!drag.draft && Math.hypot(dx, dy) < 3) return;
        if (drag.mode === "scale") {
          const projection = (dx * drag.radiusX + dy * drag.radiusY) /
            (drag.radiusX ** 2 + drag.radiusY ** 2);
          drag.draft = { scale: overlayScale(drag.scale * (1 + projection)) };
        } else {
          const rect = stageRef.current.getBoundingClientRect();
          const limit = (value: number) => Number(Math.max(0, Math.min(100, value)).toFixed(1));
          drag.draft = { x: limit(drag.x + dx / rect.width * 100),
            y: limit(drag.y + dy / rect.height * 100) };
        }
        setOverlayDrag({ id: drag.id, patch: drag.draft });
      }}
      onPointerUp={(event) => {
        const drag = dragOverlayRef.current;
        if (drag?.pointerId !== event.pointerId) return;
        clearOverlayDrag();
        if (drag.draft) onUpdateOverlay?.(drag.id, drag.draft);
      }}
      onPointerCancel={clearOverlayDrag}
      onLostPointerCapture={clearOverlayDrag}
      style={{
        position: "relative",
        width: displayWidth,
        height: displayHeight,
        overflow: "hidden",
        background: palette.bg,
        fontFamily:
          '"SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
        userSelect: "none",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(circle at 50% 35%, ${palette.glow} 0%, transparent 65%)`,
          pointerEvents: "none",
        }}
      />

      {gallery && activeMedia ? (
        <PhotoGalleryStage timeline={timeline} current={activeMedia} frame={gallery} width={displayWidth} />
      ) : activeMedia && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            opacity: (activeMedia.opacity ?? 1) * (activeMedia.fadeInSec
              ? Math.max(0, Math.min(1, (currentTimeSec - activeMedia.start) / activeMedia.fadeInSec))
              : 1),
            background: "#000000",
          }}
        >
          {aspectFit === "blur" && (activeMedia.type === "image" ? (
            <img src={activeMedia.src} alt="" style={backdropStyle} aria-hidden="true" />
          ) : captureFrames ? (
            <MotionVideoFrame key={activeMedia.src} src={activeMedia.src} time={targetVideoTime} style={backdropStyle} />
          ) : (
            <video ref={backdropVideoRef} key={`blur-${activeMedia.src}`} src={activeMedia.src}
              muted playsInline preload="auto" style={backdropStyle} aria-hidden="true" />
          ))}
          {activeMedia.type === "image" ? (
            <img
              data-clipforge-media=""
              src={activeMedia.src}
              alt={activeMedia.label || ""}
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                objectFit: foregroundFit,
              }}
            />
          ) : captureFrames ? (
            <MotionVideoFrame key={activeMedia.src} src={activeMedia.src} time={targetVideoTime}
              style={{ position: "relative", width: "100%", height: "100%", objectFit: foregroundFit }} />
          ) : (
            <video
              data-clipforge-media=""
              ref={videoRef}
              key={activeMedia.src}
              src={activeMedia.src}
              muted
              playsInline
              preload="auto"
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                objectFit: foregroundFit,
              }}
            />
          )}
        </div>
      )}

      <MotionTextSelection.Provider value={activeMotion && onSelectMotionText && !timeline.lockedTracks?.motion && !playing
        ? (field) => onSelectMotionText(activeMotion.id, field) : undefined}>
        {activeMotion?.props.fontFamily && activeMotion.component !== "TechFlowDiagram" ? (
          <div style={{ position: "absolute", inset: 0, fontFamily: MOTION_FONT_STACKS[activeMotion.props.fontFamily] }}>
            {renderMotionComponent()}
          </div>
        ) : renderMotionComponent()}
      </MotionTextSelection.Provider>
      {activeOverlays.map((overlay) => {
          const ov = overlayDrag?.id === overlay.id
            ? { ...overlay, ...overlayDrag.patch } : overlay;
          let x = ov.x;
          let y = ov.y;
          let scale = ov.scale;
          let opacity = 1;
          let rotateDeg = 0;
          let text = ov.text;

          const customFrame = evaluateCustomMotionLayer(ov, currentTimeSec);
          if (customFrame) {
            if (customFrame.ok) {
              ({ x, y, scale, opacity, rotateDeg } = customFrame.value);
              text = customFrame.value.text ?? ov.text;
            } else {
              text = "动效代码需要修正";
            }
          } else {
            ({ y, scale, opacity } = canvasOverlayFrame(ov, currentTimeSec));
          }

          const selected = selectedOverlayId === ov.id;
          const editing = editingOverlayId === ov.id;
          return (
            <div
              key={ov.id}
              className={selected ? "motion-canvas-layer-selected" : undefined}
              data-overlay-id={ov.id}
              onPointerDown={(event) => {
                if (event.button !== 0 || editing) return;
                onSelectOverlay?.(ov.id);
                if (!onUpdateOverlay || customFrame || dragOverlayRef.current) return;
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                dragOverlayRef.current = {
                  mode: "move", id: ov.id, pointerId: event.pointerId,
                  clientX: event.clientX, clientY: event.clientY,
                  x: ov.x, y: ov.y,
                };
              }}
              onDoubleClick={(e) => {
                if (!onUpdateOverlay) return;
                e.stopPropagation();
                setEditingOverlayId(ov.id);
              }}
              style={{
                position: "absolute",
                left: `${x}%`,
                top: `${y}%`,
                transform: `translate(-50%, -50%) scale(${scale}) rotate(${rotateDeg}deg)`,
                zIndex: 6,
                cursor: onUpdateOverlay && !customFrame ? "grab" : "default",
                borderRadius: (ov.type === "sticker" ? 999 : 14) * scaleFactor,
                pointerEvents: onSelectOverlay || onUpdateOverlay ? "auto" : "none",
                touchAction: onUpdateOverlay ? "none" : undefined,
              }}
            >
              <div style={{
                opacity,
                padding: `${10 * scaleFactor}px ${18 * scaleFactor}px`,
                borderRadius: "inherit",
                background: ov.bgColor || "rgba(10, 132, 255, 0.28)",
                border: "1px solid rgba(255,255,255,0.22)",
                backdropFilter: "blur(14px)",
                WebkitBackdropFilter: "blur(14px)",
                color: ov.color || "#ffffff",
                fontSize: (ov.type === "sticker" ? 36 : 30) * scaleFactor,
                fontWeight: 680,
                boxShadow: `0 ${8 * scaleFactor}px ${22 * scaleFactor}px rgba(0,0,0,0.36)`,
                whiteSpace: "nowrap",
              }}>
                {ov.type === "image" && ov.imageSrc ? (
                  <img
                    src={ov.imageSrc}
                    alt={ov.label || ov.text || "Overlay"}
                    draggable={false}
                    style={{
                      display: "block",
                      width: (ov.widthPx ?? 240) * scaleFactor,
                      maxWidth: displayWidth * 0.72,
                      borderRadius: 12 * scaleFactor,
                      objectFit: "contain",
                    }}
                  />
                ) : editingOverlayId === ov.id && onUpdateOverlay ? (
                  <input
                    type="text"
                    autoFocus
                    value={ov.text}
                    onChange={(e) =>
                      onUpdateOverlay(ov.id, { text: e.target.value })
                    }
                    onBlur={() => setEditingOverlayId(null)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "Escape") {
                        setEditingOverlayId(null);
                      }
                    }}
                    style={{
                      background: "transparent",
                      border: "none",
                      outline: "none",
                      color: "inherit",
                      fontSize: "inherit",
                      fontWeight: "inherit",
                      textAlign: "center",
                      width: `${Math.max(6, ov.text.length + 2)}ch`,
                    }}
                  />
                ) : (
                  text
                )}
              </div>
              {selected && !editing && !customFrame && onUpdateOverlay && (
                <button
                  type="button"
                  role="slider"
                  className="motion-canvas-scale-handle"
                  aria-label={`缩放${ov.label || ov.text || "画布图层"}`}
                  aria-valuemin={30}
                  aria-valuemax={300}
                  aria-valuenow={Math.round(100 * ov.scale)}
                  aria-valuetext={`${Math.round(100 * ov.scale)}%`}
                  title="拖动缩放图层"
                  style={{ transform: `translate(50%, 50%) scale(${1 / scale})` }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button !== 0 || dragOverlayRef.current) return;
                    const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
                    if (!bounds) return;
                    const radiusX = event.clientX - (bounds.left + bounds.width / 2);
                    const radiusY = event.clientY - (bounds.top + bounds.height / 2);
                    if (Math.hypot(radiusX, radiusY) < 1) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    dragOverlayRef.current = {
                      mode: "scale", id: ov.id, pointerId: event.pointerId,
                      clientX: event.clientX, clientY: event.clientY, radiusX, radiusY, scale: ov.scale,
                    };
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    const key = event.key;
                    if (event.metaKey || event.ctrlKey || event.altKey ||
                        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Delete", "Backspace"].includes(key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (key === "Delete" || key === "Backspace") return;
                    const step = key === "ArrowRight" || key === "ArrowUp" ? 0.05 : -0.05;
                    const next = key === "Home" ? 0.3 : key === "End" ? 3 : overlayScale(ov.scale + step);
                    onUpdateOverlay(ov.id, { scale: next });
                  }}
                />
              )}
            </div>
          );
        })}
      {renderSubtitle()}

      {showSafeArea && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: "8% 7%",
            border: "1px dashed rgba(255, 214, 10, 0.55)",
            borderRadius: 10 * scaleFactor,
            pointerEvents: "none",
            zIndex: 8,
          }}
        >
          <span
            style={{
              position: "absolute",
              top: 4,
              left: 6,
              fontSize: Math.max(10, 18 * scaleFactor),
              color: "rgba(255, 214, 10, 0.8)",
              fontWeight: 600,
              letterSpacing: "0.04em",
            }}
          >
            SAFE AREA
          </span>
        </div>
      )}
    </div>
  );
});
