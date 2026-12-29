# cloudcompute-inbox

An add-on to [`cloudcompute`](../cloudcompute/README.md) for someone who runs their own inbox: a
server that keeps GitHub events, email and webhooks in order, for agents to read. With it, "what
came in on pull request 42?" works in any session. There is no public release of that server yet, so
this is only useful if you already have one.

```
/plugin install cloudcompute-inbox --marketplace fairchild/dotclaude
```

It installs `cloudcompute` too, then asks for two things:

| Asked for | What to enter |
|---|---|
| Inbox address | One subscription's MCP address: `https://<your inbox>/v1/subscriptions/<name>/mcp` |
| Inbox token | That subscription's token. Claude Code hides all but its last characters and keeps it in its credential store. |

From a terminal, `claude plugin install` doesn't ask. Install there, then run
`/plugin configure cloudcompute-inbox@dotclaude` in a session. Until both are set, the inbox
doesn't show in `/mcp`, and the rest works.

If `/mcp` shows **config issue**, the address isn't a web address. If it shows ✘, Claude Code can't
reach it. Change either with the same `/plugin configure`. Pressing Esc at the questions still leaves
the plugin installed; `/plugin uninstall cloudcompute-inbox@dotclaude` removes it.

Give Claude a subscription of its own, with only the repositories it needs. Every session with the
plugin on can read everything in that subscription, and what arrives quotes people outside it.

This add-on is for Claude Code. In claude.ai, add the inbox as a custom connector instead: plugins
there can't ask for an address.
