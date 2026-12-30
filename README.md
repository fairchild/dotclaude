# dotclaude

My working `~/.claude/` configuration for Claude Code: skills, slash commands, agents, hooks, and mods (plugins that run inside the engine). Install the pieces you want. The whole repository is my personal setup and isn't meant to be cloned as yours.

## Install

One skill, or all of them:

```bash
npx skills add fairchild/dotclaude --skill tight-docs
npx skills add fairchild/dotclaude
```

One plugin, typed in a Claude Code session (2.1.275 or later):

```
/plugin install usage-meter --marketplace fairchild/dotclaude
```

Then ask Claude "how much usage is left?" and it reads your five-hour and seven-day windows.

The [skills](#skills-commands-and-agents) and [plugins](#install-as-a-plugin-marketplace) are listed below. To update installed skills, run `npx skills check && npx skills update`.

## Where to start

- [Chronicle](skills/chronicle/) journals each session and brings the relevant context back at the next one.
- [`usage-meter`](mods/README.md) tells a session how much of the account's usage is left.
- [`compaction`](mods/README.md) lets a session choose when to compact and say what the summary must keep.

## Install as a plugin marketplace

This repository is a plugin marketplace named `dotclaude`. Each plugin installs with the line above, with its own name in place of `usage-meter`. From a terminal, start the line with `claude plugin install`.

| Plugin | What it is |
|--------|------------|
| `usage-meter` | Mod: one tool that reads the five-hour and seven-day usage windows ([mods](mods/README.md)) |
| `compaction` | Mod: lets the main thread ask for `/compact` with instructions ([mods](mods/README.md)) |
| `whoami` | Mod: one line at session start naming the account, the claude-as profile and the week's usage ([mods](mods/README.md)) |
| `brainstorm-to-brief`, `image-gen`, `dotclaude-config`, `release`, `skill-building` | The skills of the same name, from `skills/` |
| `shipyard` | The multi-seat development pattern: lead, reviewer and setup seats, plus a compaction hook ([plugins](.claude-plugin/plugins/shipyard/README.md)) |

- The first install adds the marketplace to your user settings, and `/plugin` then lists everything it offers.
- `claude plugin marketplace update dotclaude` pulls the latest `main`; `claude plugin marketplace add fairchild/dotclaude@<branch>` tries a branch instead.
- Mods load from user settings only. Declared in a repository's `.claude/settings.json` (`--scope project`), they don't load.
- On a machine whose `~/.claude` is this repository, the skills are already there; the mods and `shipyard` still need installing.

## Cloud sessions

Cloud sessions don't see your machine's `~/.claude`. To carry this configuration into them, add this line to the setup script of a personal cloud environment at [claude.ai/code](https://claude.ai/code):

```bash
curl -fsSL https://raw.githubusercontent.com/fairchild/dotclaude/main/scripts/cloud-bootstrap.sh | bash
```

It installs my `CLAUDE.md` along with the skills, agents, commands, mods and plugins, so fork it if you want your own preferences there. [docs/cloud-sessions.md](docs/cloud-sessions.md) has the variables that narrow what it installs.

## Copy the configuration

Two files to copy from, both of which need editing first:

- [`CLAUDE.md`](CLAUDE.md) holds my identity, tool choices and writing style.
- [`settings.example.json`](settings.example.json) holds permissions, hooks and the status line. The hooks call scripts from this setup, so remove or replace them.

| Category | Scope | Behavior |
|----------|-------|----------|
| **allow** | Read-only shell, git and GitHub CLI commands | Auto-approved |
| **deny** | `.env*`, `*.pem`, `*.key`, `secrets/`, `~/.ssh/`, `~/.aws/`, credential files | Blocked |

Everything else follows `defaultMode`, which is `auto`.

The hooks and scripts need `bun`, `jq` and `git`; some also use `uv` and `mise`.

## Skills, commands and agents

Each skill sits in one of four tiers:

| Tier | Declared by | Meaning |
|------|-------------|---------|
| stable | no `metadata.status` | Has an eval or sustained use; safe to auto-invoke |
| experimental | `metadata.status: experimental` + `experimental_reason` | Usable, with a stated reason it hasn't graduated |
| superseded | `metadata.status: superseded` + `superseded_reason` | Replaced by something else; kept and reachable as `/name` |
| local | listed in `skills/.gitignore` | Lives in `~/.claude` only; never published |

This list is generated from each file's frontmatter by `mise run catalog`. Skills installed from other repositories aren't in it.

<!-- catalog:start -->
### Skills — stable, auto-invoked

Claude loads these when the task matches the description.

| Skill | Domain |
|---|---|
| `agent-inbox` | File-based messaging between agents across tools. |
| `analyze-usage` | Analyze local AI coding-assistant activity across Claude Code, Codex, Cursor, and Pi. |
| `backlog` | Markdown task backlog and project roadmap (backlog/{todo,doing,done,failed}/, backlog/ROADMAP.md) for adding,… |
| `chronicle` | Session continuity for coding work. |
| `dotclaude-config` | Work with Claude Code configuration at global (~/.claude) or project (.claude/) level. |
| `dotfiles-checkup` | Check this machine's dotfiles against the public repo and bring them back to clean. |
| `fable-session` | Hand off long-arc work to a fable session — a Fable orchestrator at xhigh effort verifies while delegating the… |
| `gh-apps` | Create and manage GitHub Apps. |
| `git-worktree` | Start git worktrees the harness-native way and retire them once their work lands, with `wt clean`. |
| `image-gen` | Generate images from prompts using AI APIs (OpenAI GPT Image, Google Gemini/Nano Banana, Google Imagen, fal.ai Flux). |
| `project-scripts` | Standardize project lifecycle scripts (setup, run, stop, archive) in scripts/ so agents can manage workspaces through a… |
| `session-titles` | Session title generation, evaluation, and optimization. |
| `signoz-log` | Send structured logs to SigNoz observability platform. |
| `skills-manager` | Use when the user wants to list, search, install, remove, inspect, validate, audit, or update skills. |
| `swiftui-expert` | Write, review, or improve SwiftUI code. |
| `tight-docs` | Use this when a coding agent writes or revises a design doc, a security review, or an ADR (an architecture decision… |
| `update-dependencies` | Smart dependency updates across ecosystems (npm/bun/pnpm, uv/poetry, cargo). |
| `webapp-testing` | Interact with and test web applications using Playwright. |

### Skills — stable, invoked by slash command

`disable-model-invocation: true` — run as `/name`; Claude will not load them on its own.

| Skill | Domain |
|---|---|
| `/brainstorm-to-brief` | Wide→Narrow design workflow taking UI/UX concepts from exploration to polished design brief. |
| `/canon-printer` | Check status, ink levels, job queue, cancel stuck jobs, print files and rendered documents, track loaded paper, and… |
| `/codespaces` | Manage GitHub Codespaces lifecycle via gh CLI. |
| `/excalidraw-diagrams` | Create diagrams and visual artifacts using Excalidraw with real-time canvas preview. |
| `/fork` | Fork the current session with context carried over. |
| `/macos-agent-pressure` | Diagnose live macOS memory, swap, load, and concurrent AI-agent process pressure. |
| `/release` | Create semantic versioned releases with AI-generated changelogs, for repos that do not already have a release pipeline… |
| `/skill-building` | Guide for creating, editing, and evaluating skills. |
| `/team-memory` | Persistent AI teammate memory framework. |
| `/tidyup` | Proof-based sweep of accumulated worktrees, stale local branches, in-flight PRs, and Cursor sessions — reduces open… |
| `/web-artifacts-builder` | Suite of tools for creating elaborate, multi-component claude.ai HTML artifacts using modern frontend web technologies… |
| `/youtube-content` | Extract and analyze YouTube video content (transcripts + metadata). |

### Skills — experimental

`metadata.status: experimental` in frontmatter. Usable, and the reason each one hasn't graduated is stated in `metadata.experimental_reason`.

| Skill | Domain | Why experimental |
|---|---|---|
| `api-keys` | Give one command the API key it needs (OpenAI, Google Gemini, fal.ai, any provider) without reading a .env file or… | Tried on one Mac with a made-up key; no real use yet |
| `arc-handoff` | Hand off an arc of work on its tracking issue, or pick up an arc another session left. | Generalised from a handoff skill in the user's other repositories; no eval yet. |
| `budgeted-prototype` | Prototype a new idea inside a small token budget, then recommend stopping or continuing and lay out how a larger budget… | Written alongside one prototype run this way by hand; the skill itself has not been run and has no eval. |
| `claude-as` | Run Claude Code under a different account with claude-as profiles. | New in this form: the profile layering has run on one machine with two accounts; side-agent launches are tested headless only. |
| `cloudflare-workers-deploy` | Set up a new app's first Cloudflare Worker deployment. | The bootstrap workflow still needs validation across project types and Cloudflare accounts. |
| `codex-cli` | Run Codex CLI for code review or implementation, select the current model, and capture the model and session that… | Consolidates existing Codex CLI recipes and replaces the codex-review command; command syntax is checked locally, but the consolidated workflow has no skill eval yet. |
| `compaction-handoff` | Prepare a long-running session for compaction and pick the work up after it — write durable state before the cut, ask… | Generalised from a handoff practice in the user's other repositories, used across many cuts there; no eval in this repo. |
| `consequential-check` | Install a GitHub Actions check that fails, and labels the pull request `consequential`, when its owner should be the… | Not yet installed on a repository. The rubric, the per-question lines, and the 0.1 escalation margin are starting values with no tuning data behind them, and the lines were set for a Claude model before Jev decided. |
| `copy-review` | Review or rewrite a README, a docs page or a landing page so it informs a newcomer fast — what it is, how to install… | Written from one review of two repositories' READMEs and docs sites before their public release; no eval yet. |
| `gondolin-ci` | Run one GitHub Actions suite for a pull request inside a disposable gondolin micro-VM on a Mac, and watch the steps… | It has run real suites for one repository on one laptop. Run time still tracks the laptop's load, and tokens reach the guest and the host side is unconfined until the design's Phases 2 and 3 land. |
| `handoff` | Save or take over work in a fresh Claude Code session, including after another account hits its usage cap before saving… | The local recovery path has fixture coverage and needs a live trial across two signed-in profiles. |
| `ios-simulator` | Automate iOS Simulator tasks — capture screenshots, interact with apps, generate screen flow galleries. | Simulator automation remains sensitive to local device state, timing, window focus, and Xcode version differences. |
| `miser` | Set up, tune or audit a project's mise config so every tool is pinned and locked, every workflow is a described task,… | New; no skill eval or real use across repos yet. |
| `persona-memory` | Build and operate a persistent persona and memory framework for Claude Code. | Healthy framework, intentionally experimental until background memory agents and full interactive-session CI coverage exist. |
| `photo-edit` | Edit an existing photo with models that run on the machine — erase objects or people and fill in the background, cut… | New; tried on a few photos, no eval and no sustained use yet. |
| `picture` | Build "the picture" — every agent arc in flight, in ten lines or fewer — from arc chat channels, a GitHub sweep and the… | New; no eval and no sustained use yet. |
| `pr-closeout` | Own a pull request you opened from draft to ready to merge — CI green, every review finding given a disposition, fixed… | Replaces the respond-to-pr-review command with closeout practice from the user's other repositories; no eval yet. |
| `repo-steward` | The repo steward role — one long-running session that owns the work in a single repository. | Two real runs so far (two repositories, 2026-09-07 and 09-08) and no eval in this repo. The boot sequence and the loop are an experiment in keeping a long-running session's context in the repo rather than in its head. |
| `retrospective` | Run a retrospective on a session, PR or milestone — find the mistakes that repeated, fix each at the strongest layer… | Replaces the session-scoring retro command; no eval yet. |
| `review-pr` | Review a PR or branch with /review-pr, or run a standing review queue with /review-pr all. | Consolidates the old review-pr and code-review commands with practice from the user's other repositories; no eval yet. |
| `runner-optin` | Run one reviewed commit of one pull request on this laptop while hosted runners are blocked. | No eval and no invocations yet; the machinery it drives has never run against a real pull request. |
| `self-hosted` | Run a pull request's CI on this machine instead of GitHub-hosted runners. | The handoff from a repository's own CI instructions to the optional Gondolin runner needs an end-to-end evaluation. |
| `skill-seeker` | Generate Claude Code skills from docs sites, GitHub repos, or local codebases using Skill Seekers. | Generated skill quality varies by source corpus and still requires explicit human review before installation. |
| `vocal` | Speak text aloud (TTS) and transcribe speech (STT). | Voice workflows depend on local audio devices and optional ElevenLabs credentials, so reliability is environment-sensitive. |

### Skills — superseded

`metadata.status: superseded` in frontmatter. Something else does the job now; these stay on disk and reachable as `/name`, and `metadata.superseded_reason` says what replaced them.

| Skill | Domain | Superseded by |
|---|---|---|
| `/plain-writing` | Plain, direct writing voice — no undefined jargon, no throat-clearing, no showing off — for any prose a person reads… | A local voice skill that loads by default now carries its floor. |

### Commands

| Command | Purpose |
|---|---|
| `/bootstrap` | Bootstrap a new project with interactive brainstorming and structure generation |
| `/opensource-precheck` | Audit a private repo before making it public |
| `/project-health` | Review health of ~/code projects (git status, tests, remote sync) |
| `/reflect` | Pause to review work with fresh eyes for bugs, missed cases, or simplifications |

### Agents

| Agent | Use case |
|---|---|
| `ai-sdk-agent-architect` | Implement Vercel AI SDK 6 agents with streaming, tool orchestration, and reasoning visibility. |
| `chronicle-curator` | Curate and organize Chronicle memory blocks. |
| `chronicle-insights` | Deep exploration of Chronicle memory and worktrees to generate meaningful insights. |
| `devcontainer-setup` | Use this agent when you need to set up, configure, or verify a DevContainer environment for a project. |
| `github-notifications-triager` | Check GitHub notifications and provide a prioritized summary of important items. |
| `project-handoff-auditor` | Audit codebase quality, docs, tests, and deployment before client handoff. |
| `research` | Deep codebase exploration to understand a problem and create a research artifact |
| `team-memory-sleep` | Sleep-time compute orchestrator for team-memory skill. |
| `vocal-listener` | Background listener that records speech, transcribes it, and sends transcripts to the main session. |
<!-- catalog:end -->

## Documentation

| Doc | Topic |
|-----|-------|
| [docs/development.md](docs/development.md) | The two clones, directory structure, deploy, developing a skill |
| [docs/cloud-sessions.md](docs/cloud-sessions.md) | Carrying this config into cloud sessions, and the variables that narrow it |
| [docs/status-line.md](docs/status-line.md) | What the status line shows and how it's drawn |
| [mods/README.md](mods/README.md) | The mods: tools, permissions, updates, compaction points |
| [docs/github-actions.md](docs/github-actions.md) | CI, releases and site deploys |
| [docs/skill-portability.md](docs/skill-portability.md) | How skills stay portable when served over MCP |
| [docs/skill-server-architecture.md](docs/skill-server-architecture.md) | How the `mcp/` skill server is built |
| [docs/agents/](docs/agents/) | How the engineering skills read this repo: backlog, triage roles, domain docs |
| [skills/chronicle/docs/chronicle-design.md](skills/chronicle/docs/chronicle-design.md) | Chronicle memory system design |
| [docs/skill-server-release-plan.md](docs/skill-server-release-plan.md), [docs/skill-server-quality-review.md](docs/skill-server-quality-review.md) | History: snapshots from 2026-09-05 |

## License

Apache 2.0 — see [LICENSE](LICENSE).
