export type SurfaceMode = "admin" | "motion" | "workbench";

export function resolveSurfaceMode(
  pathname: string,
  search: string,
): SurfaceMode {
  const path = pathname.replace(/\/$/, "") || "/";
  if (path === "/admin") return "admin";

  const params = new URLSearchParams(search);
  if (["motion", "render", "headless"].some((key) => params.get(key) === "1")) {
    return "motion";
  }
  return "workbench";
}
