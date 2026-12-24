import assert from "node:assert/strict";
import test from "node:test";
import { createCommandCenter, parseSlashCommand } from "../src/command-center.js";
import {
  formatSlashCommandHelp,
  listSlashCommandSuggestions,
} from "../src/command-center/slash-commands.js";

for (const locale of ["en-US", "zh-CN"] as const) {
  test(`TUI does not offer product authorization or poll for login in ${locale}`, async () => {
    const unexpected = async (): Promise<never> =>
      assert.fail("Unexpected login or provider request");
    const submit = createCommandCenter({
      getLocale: () => locale,
      getApp: unexpected,
      resumeApp: unexpected,
      loadCustomCommand: unexpected,
      login: unexpected,
      loginBigmodel: unexpected,
      logout: unexpected,
      configureApiKey: unexpected,
      recordInputHistory: unexpected,
      hasSelectableModels: async () => false,
    });
    const custom = {
      commands: ["Login", "logout"].map((name) => ({
        name,
        description: "Workspace command",
        disableNonInteractive: false,
        path: name + ".md",
        scope: "project",
        source: "aibuddy",
      })),
      diagnostics: [],
      totalDiscovered: 2,
    };
    const help = formatSlashCommandHelp("", custom);
    assert.match(help, /\/model/);
    assert.doesNotMatch(help, /\/(login|logout)\b/);
    assert.doesNotMatch(JSON.stringify(listSlashCommandSuggestions(custom)), /\b(login|logout)\b/i);
    for (const command of [
      "/login",
      "/logout",
      "/login zai-coding-plan",
      "/login bigmodel-coding-plan-api-key test-only",
    ]) {
      assert.equal(parseSlashCommand(command)?.type, "unknown");
      const result = await submit(command, {});
      assert.equal(result.selection, undefined);
      assert.match(result.response, /Unknown command/);
      assert.doesNotMatch(result.response, /test-only/);
    }
    const unconfigured = await submit("hello", {});
    assert.match(unconfigured.response, /API/);
    assert.doesNotMatch(unconfigured.response, /login|登录|Coding Plan/);
  });
}
