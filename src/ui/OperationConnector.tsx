import { useLayoutEffect, useState, type RefObject } from "react";
import "./operation-connector.css";

type Connector = { path: string; x: number; y: number };

export function OperationConnector({
  root,
  operationId,
  applied,
  secondary = false,
}: {
  root: RefObject<HTMLElement>;
  operationId: string;
  applied: boolean;
  secondary?: boolean;
}) {
  const [connector, setConnector] = useState<Connector | null>(null);

  useLayoutEffect(() => {
    const workbench = root.current;
    if (!workbench) return;
    const id = CSS.escape(operationId);
    const marker = `[data-action-marker="${id}"]`;
    const card = applied ? "data-execution-result" : "data-execution-target";
    const anchor = `[${card}="${id}"]`;
    let frame = 0;

    function point(
      element: HTMLElement,
      clip: HTMLElement,
      edge: "bottom" | "center",
    ) {
      const bounds = element.getBoundingClientRect();
      const visible = clip.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const y =
        edge === "bottom" ? bounds.bottom : bounds.top + bounds.height / 2;
      if (bounds.width === 0 || bounds.height === 0) return;
      if (
        x < Math.max(0, visible.left) ||
        x > Math.min(window.innerWidth, visible.right)
      )
        return;
      if (
        y < Math.max(0, visible.top) ||
        y > Math.min(window.innerHeight, visible.bottom)
      )
        return;
      return { x, y };
    }

    function measure() {
      frame = 0;
      if (!workbench) return;
      const preferred = workbench.querySelector<HTMLElement>(
        applied
          ? `.canvas-details-host ${anchor}`
          : `.canvas-details-host [data-action-step="${id}"]`,
      );
      const fallback = secondary
        ? null
        : workbench.querySelector<HTMLElement>(`.preview-column ${anchor}`);
      const end = workbench.querySelector<HTMLElement>(marker);
      const timeline = end?.closest<HTMLElement>(".timeline-scroll");
      const start =
        (preferred &&
          point(
            preferred,
            preferred.closest<HTMLElement>(".canvas-details-host") || workbench,
            "bottom",
          )) ||
        (fallback && point(fallback, workbench, "bottom"));
      const finish = end && timeline && point(end, timeline, "center");
      if (!start || !finish || finish.y - start.y < 12) {
        setConnector(null);
        return;
      }
      const bend = start.y + (finish.y - start.y) * 0.57;
      const path = `M ${start.x} ${start.y} C ${start.x} ${bend}, ${finish.x} ${bend}, ${finish.x} ${finish.y}`;
      setConnector((current) =>
        current?.path === path ? current : { path, ...finish },
      );
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }

    const resize = new ResizeObserver(schedule);
    for (const element of workbench.querySelectorAll(
      ".editor-grid, .preview-column, .inspector-panel, .timeline-scroll",
    ))
      resize.observe(element);
    const changes = new MutationObserver(schedule);
    changes.observe(workbench, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-action-marker",
        "data-action-step",
        "data-execution-target",
        "data-execution-result",
        "style",
      ],
    });
    workbench.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      changes.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      workbench.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [root, operationId, applied, secondary]);

  if (!connector) return null;
  return (
    <svg
      className="operation-connector"
      data-applied={applied}
      data-secondary={secondary}
      aria-hidden="true"
    >
      <path className="operation-connector-outline" d={connector.path} />
      <path
        className="operation-connector-line"
        d={connector.path}
        pathLength="1"
      />
      <circle cx={connector.x} cy={connector.y} r="4" />
    </svg>
  );
}
