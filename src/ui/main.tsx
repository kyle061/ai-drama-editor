import React from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./workspace.css";
import "./tailwind.css";
import "./studio-workspace.css";
import "./workbench-tools.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const path = window.location.pathname.replace(/\/$/, "");
const params = new URLSearchParams(window.location.search);
const useMotionStudio =
  params.get("render") === "1" ||
  params.get("headless") === "1" ||
  params.get("motion") === "1";
const motionStyles = useMotionStudio
  ? import("../motion/motion-studio.css")
  : undefined;
document.documentElement.dataset.workbenchTheme =
  path === "/admin" || !useMotionStudio ? "apple" : "motion";
const Surface = React.lazy(async () => {
  if (motionStyles) await motionStyles;
  return path === "/admin"
    ? import("./AdminPage")
    : useMotionStudio
      ? import("../motion/MotionStudio").then((m) => ({
          default: m.MotionStudio,
        }))
      : import("./App");
});
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <React.Suspense fallback={<p role="status">正在打开工作区…</p>}>
        <Surface />
      </React.Suspense>
    </QueryClientProvider>
  </React.StrictMode>,
);
