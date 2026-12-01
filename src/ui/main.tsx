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
const Surface = React.lazy(() =>
  window.location.pathname.replace(/\/$/, "") === "/admin"
    ? import("./AdminPage")
    : import("./App"),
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
