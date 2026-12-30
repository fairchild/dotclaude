# Cloud sessions

Cloud sessions never see the machine's `~/.claude`, but they do read the one on their VM, so an environment's setup script can carry preferences over. Add this line to the setup script of a personal cloud environment at [claude.ai/code](https://claude.ai/code):

```bash
curl -fsSL https://raw.githubusercontent.com/fairchild/dotclaude/main/scripts/cloud-bootstrap.sh | bash
```

[`scripts/cloud-bootstrap.sh`](../scripts/cloud-bootstrap.sh) installs the bundle that [`cloud-bundle.yml`](../.github/workflows/cloud-bundle.yml) publishes from `main`: `CLAUDE.md`, agents, commands, every skill not marked `machine-bound`, the [mods](../mods/README.md), the [plugins](../.claude-plugin/plugins/README.md), and the settings that mean the same on a VM. It leaves out hooks, the status line and `dotagents` links, which assume this machine. Each run records its result in `~/.claude/cloud-bootstrap.status`.

Variables before `bash`, each optional:

| Variable | Effect |
|----------|--------|
| `DOTCLAUDE_SKILLS` | Only these skills, separated by spaces or commas. A name it can't install, misspelled or `machine-bound`, is listed in the status line. |
| `DOTCLAUDE_MODS` | Only these mods; `none` installs none. Unset, `usage-meter` and `compaction` install and load from the first session; `whoami` installs only when named, since a cloud VM has no claude-as profiles to check ([mods](../mods/README.md#install)). |
| `DOTCLAUDE_PLUGINS` | Only these plugins from [`.claude-plugin/plugins/`](../.claude-plugin/plugins/README.md); `none` installs none. Unset, `shipyard` installs, so a cloud session can take a seat. A plugin declaring `dependencies` does not load without them, so narrowing a mod away takes a plugin that depends on it too — `DOTCLAUDE_MODS=none` leaves no `shipyard` either, and the status line names the dependency that was missing. |
| `DOTCLAUDE_COMPACT_WINDOW`, `DOTCLAUDE_COMPACT_PCT` | When sessions auto-compact (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`); `300000` and `100` compact at 267k, `700000` and `100` at 667k. Unset, the platform's default stands. |
| `DOTCLAUDE_COMPACT_GOAL` | The compaction mod's `goalTokens`, the default target a thread may run past on judgement up to the engine's point. Unset, the goal follows a window of 300,000 or less, and stays at 300,000 under a wider one, so the gap is room; with no window either, the mod keeps its own 300,000. The status line says when a wide window leaves the goal at 300,000, and when a goal or window that isn't a whole number from 1 to 999,999,999 is not read; leading zeros are dropped. |

```bash
curl -fsSL https://raw.githubusercontent.com/fairchild/dotclaude/main/scripts/cloud-bootstrap.sh | DOTCLAUDE_SKILLS="tight-docs fable-session" DOTCLAUDE_COMPACT_WINDOW=300000 DOTCLAUDE_COMPACT_PCT=100 bash
```

The variables belong in the setup script itself: an environment's variables aren't set yet while setup runs.

A cached environment doesn't rerun its setup script, so sessions get what `main` held when the cache was built, at most about seven days ago. Editing the script rebuilds the cache.
