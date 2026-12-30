# Status line

`statusLine.command` points at the WorkSpaces forwarder, which chooses a
renderer based on whether a host socket is live. `env` in `settings.json`
redirects its fallback to `scripts/statusline.sh`:

```
statusLine.command → ~/.local/share/workspaces/hook-forwarders/statusline.sh
                       ├── socket live  → POST to the host; the app draws the footer
                       └── socket unset → $WORKSPACES_STATUSLINE_FALLBACK
                                            → ~/.claude/scripts/statusline.sh
```

```
statline (2) Opus 5 $7.24 18%
│        │   │      │     └── context window used — yellow at 60, red at 80
│        │   │      └── session cost
│        │   └── model
│        └── uncommitted files
└── worktree — plus the branch, when the worktree name doesn't imply it
```

Everything but the branch and the dirty count arrives in the stdin payload, so
it costs one `jq` call and at most two `git` calls.

The branch stays hidden while it agrees with the worktree name, so a surprising
checkout is the thing that shows up:

```
statline (2) Opus 5 $7.24 18%                 on fairchild/statline
dotclaude fairchild/statline (2) Opus 5 ...   same branch, different worktree
```

The payload carries more than this line uses — `rate_limits.five_hour` and
`.seven_day` percentages, `session_name`, `effort.level`, `exceeds_200k_tokens`.
Capture one with a probe at the fallback path to see the current shape.
