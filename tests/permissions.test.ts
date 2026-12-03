import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/server/store.js";
import {
  mergePermissionUpdate,
  providerPermissions,
  withProviderPermissions,
} from "../src/core/permissions.js";

const denied = { text: false, audio: false, frames: false, video: false };

describe("按服务的数据发送授权", () => {
  it("旧工程保留原有授权范围，未授权服务不会继承全局开关", () => {
    const scope = defaultSettings().dataScope;
    scope.authorizedProviderIds = ["openai"];
    scope.allowAudio = true;
    expect(providerPermissions(scope, "openai")).toEqual({
      ...denied,
      text: true,
      audio: true,
    });
    expect(providerPermissions(scope, "compatible")).toEqual(denied);
  });

  it("文字和音频分配给不同服务时互不授权；未列入新授权表的服务默认拒绝", () => {
    const scope = withProviderPermissions(defaultSettings().dataScope, {
      openai: { ...denied, text: true },
      compatible: { ...denied, audio: true },
    });
    expect(scope.allowAudio && scope.allowText).toBe(true);
    expect(providerPermissions(scope, "openai").audio).toBe(false);
    expect(providerPermissions(scope, "compatible").text).toBe(false);
    scope.authorizedProviderIds.push("gemini");
    expect(providerPermissions(scope, "gemini")).toEqual(denied);
  });

  it("旧客户端发送聚合开关或漏传新字段不能扩大权限，仍然可以撤销授权", () => {
    const current = withProviderPermissions(defaultSettings().dataScope, {
      openai: { ...denied, text: true },
      compatible: { ...denied, audio: true },
    });
    const legacy = { ...current };
    delete legacy.providerPermissions;
    const preserved = mergePermissionUpdate(current, legacy, [
      "openai",
      "compatible",
    ]);
    expect(providerPermissions(preserved, "openai").audio).toBe(false);
    expect(providerPermissions(preserved, "compatible").text).toBe(false);
    legacy.authorizedProviderIds = [];
    const revoked = mergePermissionUpdate(current, legacy, [
      "openai",
      "compatible",
    ]);
    expect(providerPermissions(revoked, "openai")).toEqual(denied);
    expect(providerPermissions(revoked, "compatible")).toEqual(denied);
  });

  it("新客户端可单独撤销权限，空授权表不会回退成旧版全局授权", () => {
    const previous = defaultSettings().dataScope;
    previous.authorizedProviderIds = ["openai"];
    const next = mergePermissionUpdate(
      previous,
      { ...previous, providerPermissions: {} },
      ["openai"],
    );
    expect(providerPermissions(next, "openai")).toEqual(denied);
    expect(next.authorizedProviderIds).toEqual([]);
  });
});
