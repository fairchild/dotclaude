# Claude Config Visualizer

A terminal-inspired web dashboard for visualizing your `~/.claude` configuration.

![Hero Screenshot](screenshots/hero.png)

## Features

- Commands — custom slash commands with descriptions and content preview
- Agents — agent definitions with model, color, and tool configurations
- Skills — skills with script/reference/asset indicators
- Marketplaces — known plugin marketplaces
- Plugins — installed plugins with scope and version info
- MCP Servers — Model Context Protocol server configurations

## Prerequisites

- [Bun](https://bun.sh) runtime

## Usage

### 1. Scan your configuration

```bash
bun scan.ts
```

This reads the parent directory of `webui/` and generates `data.json`.
Use `CLAUDE_DIR="$HOME/.claude" bun scan.ts` to inspect your runtime from a
development checkout. Keep that data local.

[CI](../docs/github-actions.md#candidate-and-deployment-ownership) publishes
the dashboard from a clean checkout on main. Its `--public` scan leaves out
local marketplaces, installed plugins and MCP server configurations. CI tests
the packaged assets and checks the public revision and catalog. Use a manual CI run on main for
recovery. It rebuilds both sites.

### 2. Start the server

```bash
bun serve.ts
```

Open http://localhost:7433 in your browser.

## Testing

Run the E2E tests (also regenerates screenshots):

```bash
bun install --frozen-lockfile
./node_modules/.bin/playwright test
```

## Architecture

```
webui/
├── index.html      # Single-page app (inline CSS/JS)
├── scan.ts         # Config scanner → data.json
├── serve.ts        # Static file server
├── e2e.test.ts     # Playwright tests
└── screenshots/    # Documentation images
```

The UI uses vanilla JavaScript with a terminal-inspired aesthetic featuring:
- JetBrains Mono typography
- Dark/light mode (follows system preference)
- Scanline overlay effect
- Staggered card animations

## Data Sources

In a runtime scan, the scanner reads from:
- `~/.claude/commands/*.md` - Command definitions
- `~/.claude/agents/*.md` - Agent configurations
- `~/.claude/skills/` - Skill directories and `.skill` files
- `~/.claude/plugins/known_marketplaces.json` - Marketplace registry
- `~/.claude/plugins/installed_plugins.json` - Plugin installations
- `~/.claude/.mcp.json` - MCP server configurations
