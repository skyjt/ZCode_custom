import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { valid } from "semver";
import { collectBuildMetadata } from "../scripts/build-metadata.mjs";

import {
  desktopProductIdentities,
  resolveDesktopArtifactSuffix,
  resolveDesktopProductFlavor,
  resolveWindowsAppUserModelId,
  resolveWindowsAppUserModelIdForFlavor,
  resolveDesktopProductIdentity,
} from "../scripts/desktop-product-identity.mjs";

describe("desktop product identity", () => {
  it("桌面构建的发布版本与根 package.json 一致，开发壳使用独立有效版本", () => {
    // pnpm 锁文件不记录应用版本。构建由根清单生成元数据，Electron 开发壳另有启动版本。
    const root = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../../../package.json"), "utf8"),
    );
    const desktop = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"),
    );
    expect(valid(root.version)).toBe(root.version);
    expect(collectBuildMetadata().appVersion).toBe(root.version);
    expect(valid(desktop.version)).toBe("0.0.0-dev");
  });

  it("AIBUDDY_ENV=test 使用可与生产版并排安装的 Preview 身份", () => {
    expect(resolveDesktopProductIdentity({ AIBUDDY_ENV: "test" })).toEqual({
      flavor: "preview",
      appId: "dev.aibuddy.app.preview",
      productName: "AIbuddy Preview",
      linuxExecutableName: "aibuddy-preview",
      linuxPackageName: "aibuddy-preview",
      cuaHelperInstallVariant: "preview",
    });
  });

  it("AIBUDDY_PREVIEW_IDENTITY=1 让生产后端的构建改用 Preview 身份", () => {
    // 身份与后端环境分轴：同一份 Preview 身份既可以连测试后端，也可以连生产后端。
    for (const flag of ["1", " 1 "]) {
      const env = { AIBUDDY_ENV: "production", AIBUDDY_PREVIEW_IDENTITY: flag };
      expect(resolveDesktopProductFlavor(env)).toBe("preview");
      expect(resolveDesktopProductIdentity(env)).toBe(desktopProductIdentities.preview);
    }
    for (const flag of ["", "0"]) {
      const env = { AIBUDDY_ENV: "production", AIBUDDY_PREVIEW_IDENTITY: flag };
      expect(resolveDesktopProductFlavor(env)).toBe("production");
    }
  });

  it("开关只认 1/0：其它拼写在构建期直接失败，不能在路由层漏匹配却在脚本层开启", () => {
    // CI workflow 规则与 release 门做 == "1" 精确比较；若脚本层再接受 true/yes/on，
    // `AIBUDDY_PREVIEW_IDENTITY=true` 会落入 @electron/dev 生产验收目录却打出 Preview 身份包。
    for (const flag of ["true", "yes", "on", "false", "no", "off", "2"]) {
      expect(() =>
        resolveDesktopProductFlavor({ AIBUDDY_ENV: "production", AIBUDDY_PREVIEW_IDENTITY: flag }),
      ).toThrow(/expected 1 or 0/);
    }
  });

  it("测试后端永远是 Preview 身份，开关无法把它变成正式 AIbuddy", () => {
    expect(
      resolveDesktopProductFlavor({ AIBUDDY_ENV: "test", AIBUDDY_PREVIEW_IDENTITY: "0" }),
    ).toBe("preview");
    expect(
      resolveDesktopProductFlavor({ AIBUDDY_ENV: "test", AIBUDDY_PREVIEW_IDENTITY: "1" }),
    ).toBe("preview");
  });

  it("产物后缀只标记后端环境，生产后端的 Preview 包靠 productName 区分", () => {
    expect(resolveDesktopArtifactSuffix({ AIBUDDY_ENV: "test" })).toBe("_TEST");
    expect(resolveDesktopArtifactSuffix({ AIBUDDY_ENV: "production" })).toBe("");
    expect(
      resolveDesktopArtifactSuffix({ AIBUDDY_ENV: "production", AIBUDDY_PREVIEW_IDENTITY: "1" }),
    ).toBe("");
    expect(resolveDesktopArtifactSuffix({})).toBe("_TEST");
  });

  it("AIBUDDY_ENV=production 完整保留正式包身份", () => {
    expect(resolveDesktopProductIdentity({ AIBUDDY_ENV: "production" })).toBe(
      desktopProductIdentities.production,
    );
    expect(desktopProductIdentities.production).toEqual({
      flavor: "production",
      appId: "dev.aibuddy.app",
      productName: "AIbuddy",
      linuxExecutableName: "aibuddy",
      linuxPackageName: "aibuddy",
      cuaHelperInstallVariant: null,
    });
  });

  it("未注入或未知环境时不应误生成正式安装身份", () => {
    expect(resolveDesktopProductIdentity({}).flavor).toBe("preview");
    expect(resolveDesktopProductIdentity({ AIBUDDY_ENV: "staging" }).flavor).toBe("preview");
  });

  it("打包态 Windows AUMID 必须和 NSIS appId 保持一致", () => {
    expect(resolveWindowsAppUserModelId({ AIBUDDY_ENV: "production" })).toBe(
      desktopProductIdentities.production.appId,
    );
    expect(resolveWindowsAppUserModelId({ AIBUDDY_ENV: "test" })).toBe(
      desktopProductIdentities.preview.appId,
    );
    expect(
      resolveWindowsAppUserModelId({ AIBUDDY_ENV: "production", AIBUDDY_PREVIEW_IDENTITY: "1" }),
    ).toBe(desktopProductIdentities.preview.appId);
    // 主进程按编译期 flavor 取 AUMID，不依赖安装后机器上的环境变量。
    expect(resolveWindowsAppUserModelIdForFlavor("preview")).toBe(
      desktopProductIdentities.preview.appId,
    );
    expect(resolveWindowsAppUserModelIdForFlavor("production")).toBe(
      desktopProductIdentities.production.appId,
    );
  });

  it("开发态继续使用独立 AUMID，避免污染打包版 Shell 身份", () => {
    for (const env of [{}, { AIBUDDY_ENV: "production" }, { AIBUDDY_ENV: "test" }]) {
      expect(resolveWindowsAppUserModelId(env, { isPackaged: false })).toBe("dev.aibuddy.app.dev");
    }
  });
});
