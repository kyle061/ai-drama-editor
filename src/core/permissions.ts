import type { AppSettings, ProviderDataPermissions } from "./types.js";

type DataScope = AppSettings["dataScope"];

export function providerPermissions(
  scope: DataScope,
  providerId: string,
): ProviderDataPermissions {
  if (scope.providerPermissions !== undefined) {
    const grant = Object.hasOwn(scope.providerPermissions, providerId)
      ? scope.providerPermissions[providerId]
      : undefined;
    return {
      text: grant?.text === true,
      audio: grant?.audio === true,
      frames: grant?.frames === true,
      video: grant?.video === true,
    };
  }
  const authorized = scope.authorizedProviderIds.includes(providerId);
  return {
    text: authorized && scope.allowText,
    audio: authorized && scope.allowAudio,
    frames: authorized && scope.allowFrames,
    video: authorized && scope.allowVideo,
  };
}

export function withProviderPermissions(
  scope: DataScope,
  grants: Record<string, ProviderDataPermissions>,
): DataScope {
  const values = Object.values(grants);
  return {
    ...scope,
    providerPermissions: grants,
    // Compatibility summaries only. Gateway always checks the individual grant.
    authorizedProviderIds: Object.keys(grants).filter((id) =>
      Object.values(grants[id]).some(Boolean),
    ),
    allowText: values.some((grant) => grant.text),
    allowAudio: values.some((grant) => grant.audio),
    allowFrames: values.some((grant) => grant.frames),
    allowVideo: values.some((grant) => grant.video),
  };
}

export function mergePermissionUpdate(
  current: DataScope,
  incoming: DataScope,
  providerIds: string[],
): DataScope {
  if (incoming.providerPermissions !== undefined)
    return withProviderPermissions(incoming, incoming.providerPermissions);
  if (current.providerPermissions === undefined) return incoming;
  // Legacy clients can revoke permissions, but cannot widen a granular grant
  // by sending the former global flags or dropping the new field.
  return withProviderPermissions(
    incoming,
    Object.fromEntries(
      providerIds.map((id) => {
        const previous = providerPermissions(current, id);
        const legacy = providerPermissions(incoming, id);
        return [
          id,
          {
            text: previous.text && legacy.text,
            audio: previous.audio && legacy.audio,
            frames: previous.frames && legacy.frames,
            video: previous.video && legacy.video,
          },
        ];
      }),
    ),
  );
}
