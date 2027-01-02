---
name: skills-manager
description: Use when the user wants to list, search, install, remove, inspect, validate, audit,
  or update skills. Use when asking "what skills do I have", "is there a skill for X",
  "check my skills for issues", or "install a skill". Also use when checking skill health
  across agents (Claude Code, Codex, Agents CLI).
license: Apache-2.0
---

# Skills Manager

Unified skill lifecycle management across agents. Commands below run
`scripts/manage.ts` relative to this skill's base directory.

## Usage

```
/skills-manager                    # Quick status overview
/skills-manager list               # All skills with origin, description, agent
/skills-manager search <query>     # Search skills.sh ecosystem
/skills-manager install <source>   # Pin an external skill in the dotfiles lock
/skills-manager remove <name>      # Remove a skill
/skills-manager inspect <name>     # Deep-read: frontmatter, scripts, structure
/skills-manager validate [path]    # Validate structure and frontmatter
/skills-manager audit              # System-wide health check
/skills-manager update             # Move pins to newer upstream commits
/skills-manager create             # Guided creation (delegates to skill-creator)
```

## Status (/skills-manager)

Quick overview of all installed skills.

```bash
bun scripts/manage.ts status
```

Shows: total count, breakdown by origin (local/ecosystem/symlink) and agent, lock file stats, validation issue count.

---

## List (/skills-manager list)

All installed skills across agents with metadata.

**Local skills:**
```bash
bun scripts/manage.ts list
```

**Ecosystem skills (via npx):**
```bash
npx skills list -g
```

Present both outputs together — local list shows origin/agent/description, ecosystem list shows remote registry state.

---

## Search (/skills-manager search <query>)

Search the skills.sh ecosystem for installable skills.

```bash
npx skills find <query>
```

Present results with name, source, and install command. If no results, suggest `npx skills find` (interactive mode) or creating a custom skill.

---

## Install (/skills-manager install <source>)

External skills are pinned, not installed ad hoc. When `~/.config/dotfiles`
exists, its `agents/shared/third-party-skills.lock.json` is the inventory: each
entry names an upstream repo, a commit and the skill directory's Git tree, and
`scripts/restore-shared-skills.sh` materializes exactly that into
`~/.agents/skills/`. A skill added any other way has no recorded commit and is
replaced or backed up on the next restore.

1. Find the upstream repo, the skill's path in it, and the commit to pin:
   ```bash
   git clone --filter=blob:none <repo-url> "$TMPDIR/src"
   git -C "$TMPDIR/src" log -1 --format=%H -- <skill-dir>
   git -C "$TMPDIR/src" rev-parse <commit>:<skill-dir>   # gitTree
   ```
2. In a worktree of fairchild/dotfiles, add an entry to the lock, keyed by the
   name the skill should install as (`installName` when it differs from the key):
   ```json
   "<name>": {
     "gitTree": "<tree>",
     "ref": "<commit>",
     "skillPath": "<skill-dir>/SKILL.md",
     "source": "<owner>/<repo>",
     "sourceUrl": "https://github.com/<owner>/<repo>.git"
   }
   ```
   A local change to the upstream text goes in `third-party-patches/<name>.patch`
   and the entry's `patch` field.
3. Restore from the worktree and check:
   ```bash
   DOTFILES_DIR=<worktree> bash <worktree>/scripts/restore-shared-skills.sh
   DOTFILES_DIR=<worktree> bash <worktree>/scripts/restore-shared-skills.sh --check
   ```
4. For Claude Code, add `<name> = true` under `[link-to-claude]` in dotclaude's
   `dotagents.toml`, then `uv run --script scripts/sync-dotagents.py sync`, which
   links the skill into Claude Code's skills directory and regenerates the `.gitignore` block.
5. Validate, then open one PR in each repo:
   ```bash
   bun scripts/manage.ts validate ~/.agents/skills/<name>
   ```

Without dotfiles, `npx skills add <source> -g -y` installs into
`~/.agents/skills/` unpinned; link it for Claude with step 4.

---

## Remove (/skills-manager remove <name>)

For a pinned skill, delete its lock entry (and patch) in dotfiles and its
`dotagents.toml` line in dotclaude, rerun `sync-dotagents.py gitignore`, then
remove the skill's link from Claude Code's skills directory and move `~/.agents/skills/<name>` to
`~/.local/share/dotfiles/migration-backups/skills/`. The restore script never
deletes third-party directories on its own.

A dotclaude-authored skill is removed from the dotclaude repo; the next
restore prunes its stale link in `~/.agents/skills/`.

Without dotfiles: `npx skills remove <name> -g -y`.

---

## Inspect (/skills-manager inspect <name>)

Deep-read a specific skill by name.

```bash
bun scripts/manage.ts inspect <name>
```

Shows: path, origin, agent, symlink target, frontmatter fields, scripts with size and executable status, references directory listing, SKILL.md heading structure.

---

## Validate (/skills-manager validate [path])

Validate skill structure and frontmatter against the spec.

```bash
bun scripts/manage.ts validate <path>
```

Path can be:
- A single skill directory (containing SKILL.md)
- A directory of skills (e.g., `~/.claude/skills`) <!-- portability: allow -->

### Checks performed

**Errors (blocking):**
- SKILL.md exists with valid frontmatter
- Required fields: name, description
- Name: hyphen-case, max 64 chars, no leading/trailing/consecutive hyphens
- Description: 50+ chars, max 1024 chars, no angle brackets
- No forbidden files (README.md, CHANGELOG.md, etc.)

**Warnings:**
- Non-spec frontmatter keys (origin, inspired-by, hooks, status) — suggest metadata: migration
- Unexpected keys beyond spec-allowed set
- SKILL.md over 500 lines
- Scripts not executable
- Broken internal file references

---

## Audit (/skills-manager audit)

System-wide health check across all agents.

```bash
bun scripts/manage.ts audit
```

Runs:
1. **Validation** — every skill checked against spec
2. **Symlink health** — dead symlinks flagged
3. **Lock file consistency** — lock entries with missing directories
4. **Name overlap** — same skill name across agents

Returns exit code 1 if any errors found.

---

## Update (/skills-manager update)

A pinned skill updates by moving its pin. For each lock entry, compare `ref`
with the newest upstream commit touching its `skillPath` directory:

```bash
git -C "$TMPDIR/src" log --oneline <ref>..origin/HEAD -- <skill-dir>
```

Read the upstream diff, then change `ref` and `gitTree` in the lock (regenerate
the entry's patch if it no longer applies), restore with `--check` as in
Install, and open a dotfiles PR. Update one source repo per PR so a bad
upstream change is easy to back out.

Without dotfiles: `npx skills check`, then `npx skills update`.

---

## Create (/skills-manager create)

Delegates to the skill-creator skill for guided 6-step creation.

When user runs `/skills-manager create`:
1. Invoke `/skill-creator` which provides the full guided workflow
2. After creation, run validate on the new skill:
   ```bash
   bun scripts/manage.ts validate <new-skill-path>
   ```

---

## Cross-Agent Reference

| Agent | Skills Dir | Source of truth |
|-------|-----------|-----------|
| Claude Code | `~/.claude/skills/` <!-- portability: allow --> | dotclaude, plus links selected in `dotagents.toml` |
| Codex, Pi, Agents CLI | `~/.agents/skills/` | dotfiles lock, plus links to every dotclaude skill |

`~/.agents/skills/` is generated: third-party copies from the dotfiles lock,
each with a `.dotfiles-managed.json` marker, and links to dotclaude skills.
`~/.agents/.skill-lock.json` exists only where `npx skills` was used.

## Skill Conventions

- **Frontmatter**: name (hyphen-case), description (50-1024 chars), license (Apache-2.0)
- **Structure**: SKILL.md + optional scripts/, references/, assets/
- **Forbidden**: README.md, CHANGELOG.md, INSTALLATION.md, QUICK_REFERENCE.md
- **Non-spec keys**: origin, inspired-by, status, hooks — should migrate to metadata:
- **Experimental skills**: `metadata.status: experimental` in frontmatter (no directory prefix)
