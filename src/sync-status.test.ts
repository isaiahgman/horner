import { describe, expect, it } from "vitest";
import { CloudOperationTimeoutError, describeCloudFailure } from "./sync-status.js";

describe("private sync diagnostics", () => {
  it.each([
    ["resource-exhausted", "Cloud quota reached or requests limited"],
    ["firestore/resource-exhausted", "Cloud quota reached or requests limited"],
    ["unavailable", "Cloud service unavailable"],
    ["firestore/unauthenticated", "Sign-in required"],
    ["unknown-private-code", "Cloud check or save failed"],
  ])("reduces %s to a fixed category", (code, text) => {
    const failure = { code, message: "private details", uid: "synthetic" };
    expect(describeCloudFailure(failure)).toBe(text);
  });

  it("distinguishes the app timeout without printing the raw exception", () => {
    expect(describeCloudFailure(new CloudOperationTimeoutError("private"))).toBe("Cloud request timed out");
    expect(describeCloudFailure(new Error("private"))).toBe("Cloud check or save failed");
    expect(describeCloudFailure(null)).toBe("Cloud check or save failed");
  });
});
