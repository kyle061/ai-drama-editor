let motionToken = "";
let sessionRequest: Promise<void> | undefined;

async function ensureMotionSession() {
  if (motionToken) return;
  if (!sessionRequest) {
    sessionRequest = (async () => {
      const response = await nativeFetch("/api/session", {
        headers: { "X-Jingxu-Client": "desktop-v1" },
        credentials: "include",
      });
      if (!response.ok) throw new Error("无法连接本地服务，请确认服务已启动");
      const value = (await response.json()) as { token?: string };
      if (!value.token) throw new Error("服务没有返回有效会话，请重新连接");
      motionToken = value.token;
    })();
  }
  try {
    await sessionRequest;
  } finally {
    sessionRequest = undefined;
  }
}

const nativeFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = input instanceof Request ? input.url : String(input);
  const pathname = new URL(raw, window.location.href).pathname;
  if (!pathname.startsWith("/__motion/")) return nativeFetch(input, init);
  await ensureMotionSession();
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  }
  headers.set("Authorization", "Bearer " + motionToken);
  const response = await nativeFetch(input, { ...init, headers, credentials: "include" });
  if (response.status === 401) motionToken = "";
  return response;
};

