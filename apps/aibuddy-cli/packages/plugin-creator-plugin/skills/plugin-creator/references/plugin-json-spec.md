# AIbuddy plugin manifest

A plugin uses `.aibuddy-plugin/plugin.json`. Its `name` is its stable identifier; this scaffold uses lower-case hyphenated names, at most 64 characters, and initial version `0.1.0`.

```json
{
  "name": "my-plugin",
  "version": "0.1.0",
  "description": "The implemented workflow",
  "author": { "name": "Your team" },
  "skills": "./skills"
}
```

Optional components: `skills` and `commands` point to directories; `hooks` points to `hooks/hooks.json`; `mcpServers` can point to `.mcp.json` or contain the server configuration. Only declare real resources. Paths stay within the plugin root. Use `${CLAUDE_PLUGIN_ROOT}` in MCP arguments and hook commands for the runtime plugin location. The loader handles the token; shell scripts must not guess the install cache path.

Skills contain `<name>/SKILL.md` with `name` and `description` YAML frontmatter. Commands are Markdown documents. The generator provides minimal examples for skills, commands, MCP and SessionStart hooks. Implement the actual requested behavior before reporting success.

## Project layout

```text
<workspace>/plugins/my-plugin/
  .aibuddy-plugin/plugin.json
  skills/my-plugin/SKILL.md
```

See [project setup](installing-and-updating.md) for the project configuration and trust step.

## Optional authoring helpers

Use only an already available Node runtime, with actual absolute script paths:

```bash
node "<skill-root>/scripts/create-basic-plugin.mjs" my-plugin --with-skills
```

Scaffold components are selected with `--with-skills`, `--with-mcp`, `--with-hooks`, `--with-commands`, `--with-scripts`, `--with-assets`. `--path <parent-directory>` changes the plugin's parent directory. The helper refuses existing files by default. `--marketplace-path <existing-file>` on the listing helper explicitly selects a previously chosen market and preserves its name. Ordinary updates edit source instead of using scaffold `--force`.

These helpers prepare files only. Their use does not authorize registration or installation. If Node is unavailable, use file tools and the manifest examples above; asking the user to install Node is not part of this handoff.

Fields and conventions from other plugin formats, such as `interface`, availability/authentication `policy`, `.app.json`, implicit `~/.agents/plugins/marketplace.json` discovery and custom-scheme handoff links, are not this workflow's contract. Use AIbuddy's format, and distinguish source inspection from any schema/runtime validation actually performed.
