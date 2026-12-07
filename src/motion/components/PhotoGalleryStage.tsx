import { mediaAspectFit, type photoGalleryFrame } from "../renderFrames";
import type { MediaClip, MotionTimeline } from "../schema";

export function PhotoGalleryStage({ timeline, current, frame, width }: {
  timeline: MotionTimeline;
  current: MediaClip;
  frame: NonNullable<ReturnType<typeof photoGalleryFrame>>;
  width: number;
}) {
  const travel = frame.phase * 2 - 1;
  const renderSide = (photo: MediaClip | undefined, side: -1 | 1) => {
    if (!photo) return null;
    const fit = mediaAspectFit(timeline, photo);
    return (
      <div
        data-photo-gallery-side={side}
        aria-hidden="true"
        className="absolute left-1/2 top-1/2 h-[48%] w-[42%] overflow-hidden rounded-sm border border-white/25 bg-black"
        style={{
          transform: `translate(-50%, -50%) translateX(${side * 107 - travel * 10}%) translateZ(-${width * 0.23}px) rotateY(${side * -32}deg)`,
          opacity: photo.opacity * 0.68,
        }}
      >
        <img src={photo.src} alt="" className="h-full w-full" style={{ objectFit: fit === "cover" ? "cover" : "contain" }} />
      </div>
    );
  };
  const fit = mediaAspectFit(timeline, current);
  return (
    <div
      data-photo-gallery=""
      className="absolute inset-0 overflow-hidden bg-[#090d15]"
      style={{
        perspective: width * 1.1,
        backgroundImage: "radial-gradient(ellipse at 50% 46%, #203448 0%, #0c1421 46%, #090d15 75%)",
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-[-40%] top-[65%] h-[75%] w-[180%] origin-top opacity-30"
        style={{
          transform: "rotateX(64deg)",
          backgroundImage: "linear-gradient(#619ec04d 1px, transparent 1px), linear-gradient(90deg, #619ec04d 1px, transparent 1px)",
          backgroundSize: "5% 18%",
          maskImage: "linear-gradient(transparent, black 35%)",
        }}
      />
      {renderSide(frame.previous, -1)}
      {renderSide(frame.next, 1)}
      <div
        className="absolute left-1/2 top-1/2 h-[74%] w-[72%] overflow-hidden rounded-sm border border-white/35 bg-black shadow-2xl"
        style={{
          opacity: current.opacity,
          transform: `translate(-50%, -50%) translateX(${travel * 6}%) rotateY(${travel * -11}deg) scale(${1.04 + frame.phase * 0.05})`,
        }}
      >
        {fit === "blur" && (
          <img src={current.src} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover blur-md brightness-50" />
        )}
        <img data-clipforge-media="" src={current.src} alt={current.label || ""}
          className="relative h-full w-full" style={{ objectFit: fit === "cover" ? "cover" : "contain" }} />
      </div>
    </div>
  );
}
