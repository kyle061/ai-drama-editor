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
const Surface = React.lazy(() =>
  path === "/admin"
    ? import("./AdminPage")
    : params.get("legacy") === "1"
      ? import("./App")
      : import("../motion/MotionStudio").then((m) => ({
          default: m.MotionStudio,
        })),
);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <React.Suspense fallback={<p role="status">正在打开工作区…</p>}>
        <Surface />
      </React.Suspense>
    </QueryClientProvider>
  </React.StrictMode>,
);
