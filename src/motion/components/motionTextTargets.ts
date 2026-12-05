import { createContext, useContext, type KeyboardEvent, type MouseEvent } from "react";

export const MotionTextSelection = createContext<((field: string) => void) | undefined>(undefined);

export function useMotionTextTargets() {
  const select = useContext(MotionTextSelection);
  return (field: string) => select ? {
    "data-motion-text": field,
    className: "pointer-events-auto cursor-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400",
    role: "button" as const,
    tabIndex: 0,
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      select(field);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      select(field);
    },
  } : {};
}
