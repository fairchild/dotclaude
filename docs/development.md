# Development

`~/.claude` and `~/code/dotclaude` are two independent clones of the same repo, both on `main`. Development happens in one; Claude Code reads the other, which only ever fast-forwards to `origin/main`. No worktrees, no branch syncing, no cherry-picks.

| Path | Branch | Role |
|------|--------|------|
| `~/code/dotclaude` | `main` + feature branches | Development — branches, PRs |
| `~/.claude` | `main` | Deploy target — Claude Code reads this |

## Setup

From a clone at `~/code/dotclaude`:

```bash
bash setup.sh --tools-only   # install the locked development tools
export PATH="$HOME/.local/bin:$PATH"
mise run bootstrap   # create or reconcile the ~/.claude clone
mise run doctor      # read-only check of the result
```

The tools-only setup trusts the project configuration and installs Node,
Python, Bun and uv from `mise.lock`. It leaves shell profiles and the Claude
runtime alone. If mise is missing, setup downloads a checksum-verified binary.
Use the mise version recommended in `.mise.toml` or newer.

For a tool update, edit `.mise.toml`, match the Python version in
`.python-version` and the Bun version in CI, then run `mise lock` and
`mise lock --check`. Review the lock diff for Linux and macOS on x64 and arm64.
Run `mise exec -- uv sync --locked --extra config` for the Python checks.

`bootstrap` clones `origin` into `~/.claude` on `main` and seeds `settings.json` from `settings.example.json`. When `~/.claude` is already an independent clone it fast-forwards it instead. Anything else at that path (a plain directory, a symlink) is moved to `~/.local/share/dotclaude/migration-backups/` first, and its runtime data (sessions, memory, `settings.json`) stays there until you copy it back. It refuses to touch a git worktree; see [Rollback and recovery](#rollback-and-recovery). `bash setup.sh` runs the same bootstrap after installing mise, the runtimes, and Claude Code.

`doctor` checks that `~/.claude` is an independent clone on `main` with no tracked drift, matches the last fetched `origin/main`, has a valid `settings.json`, and has the required skill links. `mise run sync` fast-forwards tracked source and refuses on tracked or unignored drift.

Close every Claude Code session before moving `~/.claude`. A running one may recreate it.

### Shared skills

Bootstrap and source updates work without a shared skill provider.
After installing or updating shared skills, run
`uv run --script ~/.claude/scripts/sync-dotagents.py sync --links-only`.
The runtime manifest controls both directions.

| Manifest section | What it controls |
| --- | --- |
| `[ecosystem]` | Full `sync` installs these skills via the skills CLI. Keep externally pinned names out of this section. |
| `[link-to-claude]` | Link a selected skill from `~/.agents/skills` into Claude. For external skills, both paths absent means unavailable. |
| `[share-to-agents]` | Link a local skill out to the shared directory. Private, ignored sources can be absent when there is no link. |

Use `uv run --script ~/.claude/scripts/sync-dotagents.py audit --links-only --strict`
for a detailed link report or `status --links-only` for a summary. Without
`--links-only`, both commands also count missing ecosystem installs.
`doctor` checks links independently of those extra installs. A target
needs a `SKILL.md`. Sync fixes missing or misdirected links when the target
is valid. Inspect conflicting local files or directories before moving them.

### Working with dotfiles

dotclaude works on its own. It owns the skills in this repository and
selects shared skills for Claude in [`dotagents.toml`](../dotagents.toml).
The cloud bundle contains tracked files and needs no links from your machine.

If you also use [dotfiles](https://github.com/fairchild/dotfiles), it links
authored skills into `~/.agents/skills` for Codex and Pi and restores
third-party skills from its [lock](https://github.com/fairchild/dotfiles/blob/master/agents/shared/third-party-skills.lock.json).
For example, dotfiles pins Cloudflare's five skills. The first-release
workflow `cloudflare-workers-deploy` lives here.

Any provider can populate `~/.agents/skills`. After either installation
order, run this from the runtime clone to link what's available without
installing packages.

```sh
uv run --script ~/.claude/scripts/sync-dotagents.py sync --links-only
uv run --script ~/.claude/scripts/dotclaude.py doctor
```

Entries in `[link-to-claude]` outside `[ecosystem]` are optional until a link
or shared skill exists. A removed target leaves a broken link. Restore the
target or remove the stale link to opt out. Sync preserves conflicting
files and directories. See [Shared skills](#shared-skills)
for the full audit and installation commands.

## Source/runtime contract

The development checkout is public source; `~/.claude` is the deployed runtime. The runtime remains a standalone clone on `main`—never a symlink or worktree—but it is not expected to be pristine in the ordinary sense. Tracked changes are source drift, ignored paths are allowed generated/private runtime, and unignored unknown paths require attention.

```bash
mise run bootstrap          # create or reconcile the independent runtime clone
mise run sync               # fetch and fast-forward clean tracked source
mise run doctor             # read-only drift, config, and skill-link validation
mise run test:participant   # isolated clone and migration fixtures
```

Bootstrap backs up an ambiguous non-Git runtime before cloning and refuses to move a registered worktree. Sync preserves ignored local state while refusing tracked or unknown drift. Doctor reports aggregate drift counts, parses structured configuration, and validates the links declared by `dotagents.toml` without printing private values.

This is dotclaude's implementation of the [fairchild/dotfiles source/runtime contract](https://github.com/fairchild/dotfiles/blob/master/docs/source-runtime-contract.md); it remains independently operable through the scripts above.

## Directory structure

```
~/.claude/
├── CLAUDE.md          # Personal context (name, preferences, tool choices)
├── settings.example.json  # Permissions, hooks, model selection (the live
│                          # settings.json is machine-local and gitignored)
├── skills/            # Skills — tiered stable / experimental / local (see README)
├── commands/          # Slash commands (/bootstrap, /reflect)
├── agents/            # Specialized autonomous agents
├── hooks/             # Session lifecycle scripts
├── scripts/           # Runtime contract (bootstrap, sync, doctor) and catalog
├── dotagents.toml     # Selects skills to share with ~/.agents in either direction
├── backlog/           # Markdown issue tracker (todo/doing/done) + ROADMAP.md
├── chronicle/         # Chronicle session memory
├── mods/              # Claude Code mods (usage-meter, compaction, whoami)
├── mcp/               # Skill server: serves these skills over MCP
├── .claude-plugin/    # Marketplace manifest + multi-component plugins (shipyard)
├── webui/             # Config Visualizer dashboard
├── docs/              # Agent-skill config and development notes
├── blog/              # Writing about this config
└── [session data]     # Gitignored: history, todos, plans, caches, etc.
```

## Auto-Deploy

A `SessionStart` hook, listed first in `settings.example.json` so later hooks see current code, runs `hooks/dotclaude-deploy.sh`, which delegates to `scripts/deploy.sh`. On every session start it:

1. Removes dev symlinks — those under `~/.claude/skills/` whose target is in `~/code/dotclaude`
2. Installs a `pre-commit` hook in `~/.claude` that refuses commits (skipped when `core.hooksPath` is set, since that directory may be shared), and warns about local commits or tracked files edited in place
3. Fetches and fast-forwards `~/.claude` to `origin/main`
4. Reports new commits, and lists skills present on disk but neither tracked nor ignored

It is silent when nothing changed. Offline, or when local changes block the fast-forward, it prints git's reason and exits 0, so session start never waits on it. Output is appended to `~/.claude/deploy.log`, rotated at 100 KB. Run `~/.claude/scripts/deploy.sh` by hand after merging if you don't want to wait for the next session.

## Developing a Skill

A skill is live only at `~/.claude/skills/<name>`, so during development a symlink there points at the checkout that holds the branch.

New skill:

```bash
git -C ~/code/dotclaude checkout -b feat/my-skill main
mkdir -p ~/code/dotclaude/skills/my-skill
ln -s ~/code/dotclaude/skills/my-skill ~/.claude/skills/my-skill

# develop, test, commit, push, PR, merge
~/.claude/scripts/deploy.sh   # removes the symlink, pulls the merged skill
```

Existing skill — the symlink replaces the tracked copy, so put it back afterwards:

```bash
git -C ~/code/dotclaude checkout -b feat/improve-my-skill main
rm -rf ~/.claude/skills/my-skill
ln -s ~/code/dotclaude/skills/my-skill ~/.claude/skills/my-skill

# develop, test, commit, push, PR, merge
~/.claude/scripts/deploy.sh
git -C ~/.claude restore skills/my-skill
```

The fast-forward rewrites only files the merge changed; `restore` brings back the rest. Until then a symlink at `~/.claude/skills/foo` shadows the tracked `skills/foo` in every session.

The symlink can point at any checkout of the branch — the dev clone, a worktree under `~/.worktrees/dotclaude/<branch>/`, or a Conductor/Orca session root. `deploy.sh` only removes links into `~/code/dotclaude`, so remove the others yourself with `rm ~/.claude/skills/<name>`.

Deleting a skill is an ordinary PR that deletes its directory; the next deploy pulls the deletion.

## Skill Sources

Three origins coexist in `~/.claude/skills/`:

| Source | Tracked | Example |
|--------|---------|---------|
| **Git-tracked** | Yes | `chronicle/`, `release/`, `dotclaude-config/` |
| **Ecosystem-installed** | No | Symlinks into `~/.agents/skills/` from `npx skills add` |
| **Dev symlinks** | No | Temporary, cleaned by deploy script |

Ecosystem-installed skills not listed in `skills/.gitignore` show up as untracked in `git status` and in `deploy.sh`'s untracked-skills line — this is expected.

## Runtime Config Changes

`settings.json` is **not tracked**. It is the live runtime file: Claude Code writes to it
(`/model`, `/config`), other apps rewrite their own hooks in it, and it is the only place an
`autoMode.environment` description of this machine's infrastructure can live — the classifier
reads `autoMode` from user or managed settings, never from a repository. Keeping that out of a
public repo is why the file is gitignored, and it also means app drift never dirties the tree,
so `deploy.sh` can fast-forward.

`settings.example.json` is the shareable shape: this repo's own hooks, permissions, plugins,
and defaults, with machine-specific forwarders and the environment block removed. Change it
when the shape changes, through a PR like any other file.

Never `cp ~/.claude/settings.json` into this repo. To seed a new machine by hand, copy the
example the other way and fill it in (`bootstrap` does this when `settings.json` is missing):

```bash
cp ~/code/dotclaude/settings.example.json ~/.claude/settings.json
```

Everything else (new skills, workflow changes, doc updates) goes through feature branches and
PRs in `~/code/dotclaude` the same way.

## Source Settings Boundaries

`settings.example.json` is the only settings file this repo tracks, and it is read
by people seeding a new machine rather than by Claude Code. It carries no machine-
or session-specific paths such as `.codex/worktrees/<id>/...`, no host-level detail,
and never a serialized `/Users/<name>` or `/home/<name>`. Commands in it stay stable
across machines — `~/.claude/skills/<skill>/scripts/<script>.sh`, or `$HOME` for
optional integrations such as Orca. Machine-local forwarders, such as the WorkSpaces
installer's hooks and status line, belong in the runtime file and are stripped from
the example.

Theme is a user preference. Keep the example's value conservative unless it is a
sensible default across machines.

## Hook Boundaries

Passive event forwarders may observe lifecycle events, but they must not own
active lifecycle hooks. In particular, `WorktreeCreate` and `WorktreeRemove`
replace Claude Code's built-in worktree behavior; handlers for those events must
perform the worktree action and emit the expected result. Do not register the
WorkSpaces `event-forwarder.sh` on those events.

## Pre-commit Hooks

`prek.toml` configures [prek](https://prek.j178.dev) for the dev clone: `no-commit-to-branch` blocks commits to `main`, `check-json`/`check-yaml`/`check-toml` validate syntax, and `backlog-dep-validation` rejects backlog tasks whose `dependencies:` don't resolve. Neither mise nor `setup.sh` installs it:

```bash
brew install prek    # or: cargo install prek, uv tool install prek
prek install         # in ~/code/dotclaude
prek run --all-files
```

A commit made on `main` before the hooks were installed moves to a branch with `git branch feat/my-work && git reset --hard origin/main && git checkout feat/my-work`.

## Gitignore

The runtime generates thousands of ephemeral files: session history, debug logs, Chronicle
blocks, caches, `deploy.log`, and the server-managed `remote-settings.json` cache. `.gitignore`
covers them; when a new runtime artifact appears, add a pattern so `git -C ~/.claude status`
stays clean.

## Rollback and Recovery

A bad merge rolls back like any other change: revert it with a PR, and the next session start deploys the revert.

A broken `~/.claude` clone gets replaced, keeping the gitignored runtime data (sessions, memory, `settings.json`) that a fresh clone lacks:

```bash
mv ~/.claude ~/.claude-backup
git clone https://github.com/fairchild/dotclaude.git ~/.claude
rsync -a --ignore-existing --exclude=.git ~/.claude-backup/ ~/.claude/
```

The same three steps convert an old install where `~/.claude` is a git worktree of the dev clone, followed by `git -C ~/code/dotclaude worktree prune` to drop the stale registration. Move the directory rather than running `git worktree remove`, which deletes it along with that data.
