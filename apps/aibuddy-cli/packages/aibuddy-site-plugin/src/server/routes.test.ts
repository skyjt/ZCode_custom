import { describe, expect, it } from "vitest";
import { resourcePath } from "./routes.ts";

const SITE = "1978123456789012480";
const DEP = "1978123456789012481";

describe("resourcePath", () => {
  it.each([
    ["aibuddy-site://usage", "/api/v1/sites/usage"],
    ["aibuddy-site://plans", "/api/v1/sites/plans"],
    ["aibuddy-site://sites", "/api/v1/sites"],
    ["aibuddy-site://sites?cursor=", "/api/v1/sites"],
    [
      "aibuddy-site://sites?cursor=a%2Fb&limit=20",
      "/api/v1/sites?cursor=a%2Fb&limit=20",
    ],
    [`aibuddy-site://sites/${SITE}`, `/api/v1/sites/${SITE}`],
    [
      `aibuddy-site://sites/${SITE}/deployments?cursor=x`,
      `/api/v1/sites/${SITE}/deployments?cursor=x`,
    ],
    [
      `aibuddy-site://sites/${SITE}/deployments/${DEP}`,
      `/api/v1/sites/${SITE}/deployments/${DEP}`,
    ],
    [`aibuddy-site://sites/${SITE}/cover`, `/api/v1/sites/${SITE}/cover`],
    [`aibuddy-site://sites/${SITE}/analytics`, `/api/v1/sites/${SITE}/analytics`],
    [
      `aibuddy-site://sites/${SITE}/analytics?range=30d`,
      `/api/v1/sites/${SITE}/analytics?range=30d`,
    ],
    [
      `aibuddy-site://sites/analytics/pv24h?siteIds=${SITE},${DEP}`,
      `/api/v1/sites/analytics/pv24h?siteIds=${SITE}%2C${DEP}`,
    ],
    [
      `aibuddy-site://sites/${SITE}/deployments/${DEP}/logs?offset=12`,
      `/api/v1/sites/${SITE}/deployments/${DEP}/logs?offset=12`,
    ],
  ])("maps %s", (uri, path) => {
    expect(resourcePath(uri)).toBe(path);
  });

  it.each([
    "aibuddy-site://other",
    "https://sites/1",
    "aibuddy-site://usage?cursor=1",
    "aibuddy-site://plans?limit=1",
    "aibuddy-site://plans/free",
    "aibuddy-site://sites/abc",
    "aibuddy-site://sites/0123",
    "aibuddy-site://sites/1/deployments/2/logs/extra",
    "aibuddy-site://sites/1/cover/2",
    "aibuddy-site://sites/1/cover?offset=1",
    "aibuddy-site://sites/1/settings",
    "aibuddy-site://sites/1/deployments/2/logs?offset=-1",
    "aibuddy-site://sites?limit=1e3",
    "aibuddy-site://sites?cursor=a&cursor=b",
    "aibuddy-site://sites/1/deployments/2?offset=1",
    "aibuddy-site://user@sites",
    "aibuddy-site://sites/..%2Fusage",
    "aibuddy-site://sites/1/analytics?range=1y",
    "aibuddy-site://sites/1/analytics?offset=1",
    "aibuddy-site://sites/1/analytics/pages",
    "aibuddy-site://sites/analytics",
    "aibuddy-site://sites/analytics/pv24h?siteIds=1,abc",
    `aibuddy-site://sites/analytics/pv24h?siteIds=${Array(21).fill("1").join(",")}`,
    "aibuddy-site://sites/analytics/pv24h?range=24h",
    "not a uri",
  ])("rejects %s", (uri) => {
    expect(resourcePath(uri)).toBeUndefined();
  });
});
