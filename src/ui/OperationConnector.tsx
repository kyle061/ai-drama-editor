import { useLayoutEffect, useState, type RefObject } from "react";
import "./operation-connector.css";

type Point = { x: number; y: number };
type Connector = { path: string; start: Point; end: Point };

function visiblePoint(
  element: HTMLElement,
  workbench: HTMLElement,
  edge: "center" | "bottom" = "center",
) {
  const bounds = element.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const x = bounds.left + bounds.width / 2;
  const y =
    edge === "bottom" ? bounds.bottom - 1 : bounds.top + bounds.height / 2;
  if (x < 0 || x > window.innerWidth || y < 0 || y > window.innerHeight) return;

  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(parent);
    if (overflowX !== "visible" || overflowY !== "visible") {
      const clip = parent.getBoundingClientRect();
      if (overflowX !== "visible" && (x < clip.left || x > clip.right)) return;
      if (overflowY !== "visible" && (y < clip.top || y > clip.bottom)) return;
    }
    if (parent === workbench) break;
  }
  return { x, y };
}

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
    const marker = `[data-action-marker="${id}"] .timeline-action-port`;
    const card = applied ? "data-execution-result" : "data-execution-target";
    const anchor = `[${card}="${id}"]`;
    let frame = 0;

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
      const target = workbench.querySelector<HTMLElement>(marker);
      const preferredStart = preferred && visiblePoint(preferred, workbench);
      const start =
        preferredStart ||
        (fallback && visiblePoint(fallback, workbench, "bottom"));
      const end = target && visiblePoint(target, workbench);
      if (!start || !end || end.y - start.y < 10) {
        setConnector(null);
        return;
      }

      const panel =
        preferredStart &&
        preferred?.closest(".inspector-panel")?.getBoundingClientRect();
      const preview = workbench
        .querySelector(".preview-column")
        ?.getBoundingClientRect();
      const grid = workbench
        .querySelector(".editor-grid")
        ?.getBoundingClientRect();
      const bend = start.y + (end.y - start.y) * 0.55;
      let path = `M ${start.x} ${start.y} C ${start.x} ${bend}, ${end.x} ${bend}, ${end.x} ${end.y}`;
      if (panel && preview && grid && grid.bottom < end.y - 30) {
        const nextToPlayer = panel.right <= preview.left + 2;
        const overPlayer = panel.bottom <= preview.top + 2;
        const gutter =
          nextToPlayer || overPlayer
            ? (nextToPlayer
                ? panel.right
                : Math.min(panel.right, preview.right)) - (secondary ? 8 : 15)
            : undefined;
        if (gutter !== undefined) {
          // Leave the player unobstructed. Bend through the gap above the tracks.
          const approach = Math.min(grid.bottom + 20, end.y - 23);
          const exit = Math.min(start.y + 28, approach);
          const radius = Math.min(8, (approach - exit) / 2);
          const dx = end.x - gutter;
          const elbow = Math.min(radius, Math.abs(dx)) * Math.sign(dx);
          path = [
            `M ${start.x} ${start.y}`,
            `C ${gutter} ${start.y}, ${gutter} ${start.y + 9}, ${gutter} ${exit}`,
            `L ${gutter} ${approach - radius}`,
            `Q ${gutter} ${approach}, ${gutter + elbow} ${approach}`,
            `C ${gutter + dx * 0.65} ${approach}, ${end.x} ${approach}, ${end.x} ${end.y}`,
          ].join(" ");
        }
      }
      setConnector((current) =>
        current?.path === path ? current : { path, start, end },
      );
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }

    const resize = new ResizeObserver(schedule);
    for (const element of workbench.querySelectorAll(
      ".editor-grid, .preview-column, .inspector-panel, .canvas-details-host, .timeline-scroll",
    ))
      resize.observe(element);
    const changes = new MutationObserver((changes) => {
      if (
        changes.some(
          ({ type, attributeName, target }) =>
            type === "childList" ||
            attributeName !== "style" ||
            (target instanceof HTMLElement &&
              target.matches(".timeline-canvas, [data-action-marker]")),
        )
      )
        schedule();
    });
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
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      changes.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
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
      <circle
        className="operation-connector-start"
        cx={connector.start.x}
        cy={connector.start.y}
        r="2.5"
      />
      <circle
        className="operation-connector-end"
        cx={connector.end.x}
        cy={connector.end.y}
        r="4.5"
      />
    </svg>
  );
}
