# Project setup and trial

Use the project's active configuration. The usual path is `<workspace>/.aibuddy/config.json`. If the project already uses `aibuddy.json` or an explicit configuration path, edit the active file only. Preserve existing keys and paths, including disabled plugins. Do not write to the user's global configuration.

For a plugin rooted at `<workspace>/plugins/my-plugin/`, merge this directory entry once. Resolve the path relative to the project root.

```json
{
  "plugins": {
    "dirs": ["./plugins/my-plugin"]
  }
}
```

The declaration only makes the local source available for review. Ask the user to open **Settings → Plugins**, choose the correct device and project, review the source, then choose **Trust** if the plugin is acceptable. In Chinese the path is **设置 → 插件 → 选择项目 → 信任**. Never grant trust on the user's behalf. If an explicit user or project preference disables the plugin, point that out.

Start a new session in this project to try the plugin. Use the real command, skill or tool name from the manifest and give an example with an observable expected result. Existing sessions keep their original tools.

For updates, edit the original plugin directory and increment the manifest version. A change to the manifest, hooks or MCP declarations may require another review. Never revert a user's uninstall or disabled state automatically.
