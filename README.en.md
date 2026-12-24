# AIbuddy

AIbuddy is a customized fork of [ZCode](https://github.com/zai-org/ZCode). Commands use `aibuddy`, environment variables use `AIBUDDY_`, and data lives separately in `~/.aibuddy`. Existing ZCode data is not migrated automatically. See the [naming and compatibility specification](specs/aibuddy-branding.md).

AIbuddy requires no product account. Open **Settings → Model settings → Add provider**, choose a template or a custom provider, and configure the Base URL, API format, API key and model ID. Test the model, then start chatting. Self-hosted and third-party APIs are supported; product account login and subscription purchase screens have been removed. See [API access mode](specs/api-only.md).

This branch is based on [ZCode 4.2.0](https://github.com/zai-org/ZCode/commit/82a618d43999f50b22115cfba5d602ec2c6b9e8b). The macOS app requires macOS 13 or later. Quit AIbuddy and back up `~/.aibuddy` or your configured data directory before upgrading. The first launch migrates the database. Restore the backup if you roll back. See the [migration notes](specs/zcode-4.2-upgrade.md).

<div align="center">
  <img src="public/logo/icons/1024x1024.png" alt="AIbuddy" width="128" height="128" />
</div>
<p align="center">
  <a href="https://applink.feishu.cn/client/chat/chatter/add_by_link?link_token=47ag983c-8fcb-4d6d-814b-5395193a712c&amp;qr_code=true">Feishu community</a> ·
  <a href="https://discord.gg/z9aBcQXZQ3">Discord</a>
</p>
<p align="center">
  <a href="README.md">简体中文</a> | English
</p>

AIbuddy is an AI coding workspace with desktop, browser, and terminal interfaces. This repository contains the clients, backend services, shared UI, and Agent CLI and runtime source code.

| Interface                      | Purpose                                                                                     | Development command              |
| ------------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------- |
| Desktop                        | Electron desktop application                                                                | `pnpm dev:desktop`               |
| Web / AIbuddy CLI distribution | Terminal and browser workspace; packages the TUI, Web client, backend, and Agent together   | `pnpm dev:web`                   |
| Agent CLI                      | The `aibuddy` terminal interface, which also provides the Agent runtime for Desktop and Web | `pnpm --filter @aibuddy/cli dev` |

## Downloads and releases

Download desktop installers from [GitHub Releases](https://github.com/skyjt/ZCode_custom/releases/latest): `.deb` for Debian 10 x64/arm64, `.exe` for Windows x64, and `.dmg` for macOS Intel/Apple Silicon. Each release includes `SHA256SUMS`. Windows/macOS packages currently have no developer signing certificate or Apple notarization.

Maintainers can build through **Actions → Build AIbuddy releases → Run workflow**. Enable `publish` to create the version tag and release after all five packaged applications pass validation. Linux also checks every packaged ELF dependency and tests startup and terminal support inside Debian 10 containers. See the [release specification](specs/desktop-release.md).

## Setup

Install Git, Node.js **24.14.0**, and pnpm **10.33.2**. [mise.toml](mise.toml) is the source of truth for tool versions. Run all development and packaging commands below from the repository root.

```bash
pnpm bootstrap
```

`pnpm bootstrap` installs workspace dependencies, prepares local desktop runtime assets, and runs `build:bootstrap`.

The Agent CLI and runtime source code lives in [apps/aibuddy-cli/](apps/aibuddy-cli/) as a regular directory included when you clone this repository. No separate checkout or Git submodule initialization is required.

Additional setup and build commands:

| Command                        | Purpose                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                 | Install dependencies                                                                                                                |
| `pnpm prepare:desktop-runtime` | Prepare local desktop runtime assets. Stage remote assets separately                                                                  |
| `pnpm prepare:remote-assets`   | Prepare remote runtime assets separately                                                                                            |
| `pnpm bootstrap:with-remote`   | Set up dependencies and local and remote assets, then build the relevant packages sequentially; skip the desktop application bundle |
| `pnpm build`                   | Recursively run each workspace package's build script, including its asset preparation steps                                        |

The default `bootstrap` skips remote asset preparation and is suitable for local desktop development. Run the corresponding preparation command when working with remote workspaces or validating remote distribution assets.

## Development and Usage

### Desktop

```bash
pnpm dev:desktop

# Use the test environment
pnpm dev:desktop:test
```

`pnpm dev:desktop` defaults to `pnpm dev:desktop:prod` and uses production service configuration. The startup script prepares local runtime assets, builds the desktop Agent, then starts Electron and source watchers.

Set `AIBUDDY_DATA_BASE_DIR` to use a separate development data directory. For example, on macOS / Linux:

```bash
AIBUDDY_DATA_BASE_DIR="$HOME/.aibuddy-dev-home" pnpm dev:desktop:test
```

### Web Development

Use development mode when editing Web or backend source code:

```bash
pnpm dev:web

# Set the backend workspace (macOS / Linux)
AIBUDDY_SERVER_WORKSPACE=/path/to/project pnpm dev:web
```

This starts both the Web development server (default: `http://localhost:5173`) and the backend (default: `http://localhost:3030`). Open the Web development server in your browser. `/ws` and general `/api` requests are proxied to the local backend; `/api/v1/oauth/token` is proxied separately to the configured product service.

After changing Agent source code, run `pnpm --filter @aibuddy/cli... build` and restart the service. To validate the complete distribution, extract and run it as described under Packaging → AIbuddy CLI distribution below.

### AIbuddy CLI distribution

The command-line distribution includes the TUI, Web client, and Agent behind one `aibuddy` command. With no arguments it starts the TUI; a leading `--web` starts Web mode; all other arguments go to the existing Agent CLI. Both modes run locally without Electron.

```bash
# Start the terminal UI by default
aibuddy

# Start the Web interface
aibuddy --web

# Set the project and port without opening a browser automatically
aibuddy --web --workspace /path/to/project --port 3030 --no-open

# Show CLI or Web options
aibuddy --help
aibuddy --web --help
```

In Web mode, it uses the current directory as the workspace, listens on `127.0.0.1` without token authentication by default, selects an available port, and opens a browser. Use the URL printed in the terminal and press `Ctrl+C` to stop the service. For LAN access, use `--host 0.0.0.0`; listening on a non-local address generates an access token by default. Use the token-bearing URL printed in the terminal. Set a token with `--token`, or disable token authentication with `--no-token`.

When starting the general Web service's HTTP entry directly, configure API/WebSocket authentication with `AIBUDDY_SERVER_AUTH_TOKEN`. When creating the service programmatically, use the `authToken` option.

See Packaging below for build instructions. `pnpm build:aibuddy` only creates the distribution; it does not replace an existing `aibuddy` on `PATH`. If the command still points to an older installation or another checkout, check it with `command -v aibuddy` on macOS / Linux or `where.exe aibuddy` on Windows.

### CLI Source Development

Use the source entry when developing the TUI or Agent:

```bash
pnpm --filter @aibuddy/cli dev --help
pnpm --filter @aibuddy/cli dev

# Build the CLI and its workspace dependencies
pnpm --filter @aibuddy/cli... build
node apps/aibuddy-cli/packages/cli/dist/aibuddy.cjs --help
```

This entry runs the Agent CLI directly and does not handle the distribution's `--web` switch. Use `pnpm dev:web` for Web development, or the extracted `bin/aibuddy.mjs` shown below to test the unified command.

## Configuration

The root [.env.example](.env.example) provides sample service URLs and build configuration. Copy it to `.env` as needed and place local overrides in `.env.local`. Select the Desktop development environment with `dev:desktop:test` or `dev:desktop:prod`.

| Setting                                | Purpose                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| `AIBUDDY_DATA_BASE_DIR`                | Base directory for application data, stored under its `.aibuddy/` subdirectory          |
| `AIBUDDY_SERVER_WORKSPACE`             | Workspace path for the Web backend                                                      |
| `AIBUDDY_BUILTIN_PROVIDER_CONFIG_FILE` | Path to a local provider configuration file; uses the built-in configuration when unset |
| `AIBUDDY_DIST_BASE_URL`                | Download base URL used by the CLI distribution installer                                |

Runtime variables can be set explicitly in the environment of the startup command. See [config/README.md](config/README.md) for the default configuration shipped with the client.

## Packaging

See [third-party/README.md](third-party/README.md) for notice generation, distribution checks, and where the notices are included in each distribution.

### Desktop

```bash
pnpm bundle:desktop

# Set the target platform and CPU architecture
pnpm bundle:desktop -- --os win --arch x64

pnpm bundle:desktop -- --help
```

The default target is macOS arm64, and the default output directory is `packages/desktop/dist/`. `--os` accepts `mac`, `win`, or `linux`; `--arch` accepts `x64` or `arm64`. Packaging and signing require the tools and configuration for the target platform.

### AIbuddy CLI distribution

Run `pnpm build:aibuddy` to build the CLI/TUI, backend, and Web client, collect the TUI native libraries, workers, and runtime dependencies, then assemble the distribution. Running the distribution still requires Node.js; use the version specified in `mise.toml`.

Before packaging, set the download base URL with `AIBUDDY_DIST_BASE_URL` in `.env`, `.env.local`, or the process environment, or pass it through `--base-url`. The URL below is a placeholder; replace it with your hosting URL when publishing:

```bash
pnpm build:aibuddy --base-url https://downloads.example.com/aibuddy/

# When AIBUDDY_DIST_BASE_URL is already configured
pnpm build:aibuddy

# Repackage existing Agent, backend, and Web build outputs
pnpm build:aibuddy --skip-build

# Show options for the version, output directory, and more
pnpm build:aibuddy --help
```

The version defaults to the root `package.json` version. Output is written to `dist/aibuddy/`:

- `releases/<version>/aibuddy-<version>.tar.gz`: runtime package.
- `releases/<version>/sha256.txt`: checksum file.
- `latest.json` and `install.sh`: version index and installer.

Upload the entire directory to the configured download base URL. The installer downloads the runtime package from that URL, installs it to `~/.aibuddy/runtime` by default, and creates the `aibuddy` command in `~/.local/bin`. Override these directories with `AIBUDDY_DIST_HOME` and `AIBUDDY_DIST_BIN_DIR`, respectively.

Existing Lite users should switch to the new build command, environment variables, and installer. Installation does not remove old Lite directories or migrate/delete session data.

To test a packaged build locally, extract and run it directly without uploading or installing it:

```bash
aibuddy_version=$(node -p "require('./dist/aibuddy/latest.json').version")
mkdir -p dist/aibuddy/debug
tar -xzf "dist/aibuddy/releases/$aibuddy_version/aibuddy-$aibuddy_version.tar.gz" \
  -C dist/aibuddy/debug
# Start the TUI by default
node dist/aibuddy/debug/aibuddy/bin/aibuddy.mjs

# Start Web mode
node dist/aibuddy/debug/aibuddy/bin/aibuddy.mjs --web \
  --workspace "$PWD" --port 3030 --no-open
```

Open `http://127.0.0.1:3030` to validate the complete flow, with one backend serving the Web pages and running the Agent. The port must be available; if `pnpm dev:web` is already running, choose another `--port`.

## Repository Structure

| Directory                                            | Responsibility                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `packages/desktop`                                   | Electron Main, Host, Renderer, and desktop packaging                                    |
| `packages/web`                                       | Web client                                                                              |
| `packages/server`                                    | HTTP / WebSocket services and remote connections                                        |
| `packages/aibuddy-server-cli`                        | Standalone server startup and process management                                        |
| `packages/ui`                                        | Shared React components, hooks, and Zustand state                                       |
| `packages/services`                                  | Business services and persistence                                                       |
| `packages/shared`, `packages/rpc`, `packages/client` | Shared protocols and types, RPC framework, and Agent client SDK                         |
| `packages/provider`, `packages/provider-node`        | Common provider capabilities and Node implementations                                   |
| `apps/aibuddy-cli`                                   | Agent CLI, TUI, runtime, and tools                                                      |
| `scripts`, `config`, `third-party`                   | Build and maintenance scripts, built-in configuration, and third-party notice materials |

## Project Notice

See [NOTICE.md](NOTICE.md) for feature and promotion scope, maintenance policy, execution and data risks, licensing, and third-party copyright information.
