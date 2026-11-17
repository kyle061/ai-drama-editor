const SECRET_FIELDS = new Set([
  "apikey",
  "api_key",
  "authorization",
  "secret",
  "token",
  "password",
  "credentials",
]);

export function stripSecrets<T>(value: T): T {
  return walk(structuredClone(value)) as T;
}

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => walk(item));
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_FIELDS.has(key.toLowerCase())) continue;
    output[key] = walk(item);
  }
  return output;
}

export function redactText(input: string, secrets: string[]): string {
  let output = input;
  for (const secret of secrets) {
    if (secret && secret.length >= 6)
      output = output.split(secret).join("[REDACTED]");
  }
  output = output.replace(/\bsk-[A-Za-z0-9_\-]{8,}\b/g, "[REDACTED]");
  output = output.replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");
  output = output.replace(
    /("(?:apiKey|api_key|authorization|secret|token|password)"\s*:\s*")[^"]+/gi,
    "$1[REDACTED]",
  );
  return output;
}
