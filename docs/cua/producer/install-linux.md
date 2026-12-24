# Installing aibuddy-cua on Linux

> DEPRECATED. The Python MCP server that lived in this repo is **removed**. The
> canonical CUA MCP tool is now the TypeScript package **@aibuddy/aibuddy-cua**
> (npm). This document described the old
> `uvx --from aibuddy-cua[linux]@<wheel> aibuddy-cua` install path plus the
> `scripts/aibuddy-cua-linux` distro-`pyatspi`
> launcher — all of which targeted the removed Python server and no longer apply.

Install the canonical tool from npm:

```bash
npm install @aibuddy/aibuddy-cua
# or, without installing:
npx @aibuddy/aibuddy-cua
```

Source and the Linux/AT-SPI backend live in the z-code repo:
[git.example.invalid/codegeex/z-code](https://git.example.invalid/codegeex/z-code)
→ package [@aibuddy/aibuddy-cua](https://www.npmjs.com/package/@aibuddy/aibuddy-cua).

What this repo still hosts (the real-model act-verify harness, the canonical
skill, screenshot-pipeline parity fixtures) is described in the top-level
`README.md`. The earlier Python-server Linux install guide is preserved in the
git history of this repo (see the commit prior to `refactor/deprecate-python`).

Current producer integration is documented in the
[monorepo migration guide](../aibuddy-cua-monorepo-migration.md).
