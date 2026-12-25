import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// 根 Vitest 只收录工程测试，这里单独运行桌面业务用例。
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  test: {
    include: [
      "packages/ui/test/buddy-navigation.test.tsx",
      "packages/ui/test/buddy-settings.test.tsx",
      "packages/ui/test/intranet-plugins.test.tsx",
      "packages/ui/test/settings-on-demand.test.tsx",
      "packages/ui/test/settings-snapshot.test.tsx",
    ],
  },
});
