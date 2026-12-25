---
name: plugin-creator
description: Create, validate or update an AIbuddy plugin in a local project, then explain how to review and try it in a new session.
---

# Plugin Creator

Deliver working plugin source with an offline smoke test. Keep the user's manual trust decision separate from authoring. Never update a trust record or change global plugin permissions. Use existing file tools if Node or the AIbuddy CLI is unavailable.

## 1. Define the outcome and source

Read the target workspace's instructions. Reuse the user's choices for purpose, name, components and destination. Define a representative input and observable expected result for the capability; use it for the smoke test and final trial prompt.

Default source location: `<workspace>/plugins/<slug>/`. An explicit directory wins. Work on the target host for remote work. For an existing plugin, inspect its manifest and edit the original source while retaining its identity.

Read [the AIbuddy manifest reference](references/plugin-json-spec.md) before choosing components. This step is complete when the source location and acceptance example are concrete.

## 2. Create and implement

Create `.aibuddy-plugin/plugin.json` and only the components the plugin needs. The directory name and manifest name must match. Use the available file tools, or the optional bundled `scripts/create-basic-plugin.mjs` helper when Node is already runnable. Helper options and examples are in the manifest reference.

Implement the requested capability and replace generic scaffold descriptions with its purpose. The generated MCP server only implements a handshake and an empty tool list; implement real tools before reporting a working integration. Keep secrets in user-config/environment/credential mechanisms.

Preserve existing source. Ordinary iteration edits implemented files and increments the manifest's semantic version; it does not re-scaffold with `--force`. This step is complete when the requested files and behavior have been implemented, or a specific blocker is recorded.

## 3. Check what the environment can verify

Check manifest JSON, declared resource existence, directory/name consistency, path containment and unresolved placeholders. Run the representative capability smoke test with available tools. Report unavailable runtime or credential-dependent checks explicitly.

In an existing developer environment, `scripts/validate-plugin.mjs` can additionally invoke `aibuddy plugins validate`; use its `--cli` override only when an actual working entry is already known. This is optional developer verification, not a prerequisite or a command to give ordinary Desktop users. File inspection alone does not prove AIbuddy schema validation or runtime execution.

## 4. Make the plugin available to the project

Read [project setup and trial](references/installing-and-updating.md). For a requested project integration, append the plugin root to the project's `plugins.dirs` without replacing other configuration. For source-only work, leave configuration alone. Use no remote installer.

## 5. Hand off

List the source location, version, what changed, the test result and any unverified behavior. Explain which hooks, servers and commands the user is about to trust. Tell the user how to review it under **Settings → Plugins** in the correct project and try the representative prompt in a new session.
