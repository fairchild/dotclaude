# Miser

Sets up, tunes or audits a project's [mise](https://mise.jdx.dev) config: pinned and locked tools, described tasks
that call scripts, layered `.env` loading with redaction, worktree-safe trust and task locks, and a locked, cached CI
job. It also covers machine-wide config kept in a dotfiles repo. It pairs with `project-scripts`, which owns the `scripts/` lifecycle contract the tasks call.

Ask for it as "miser this repo", "move this Makefile to mise", or "audit our mise setup".

## Credits

Inspired by the `mise-fy` skill in **[sherifabdlnaby/skills](https://github.com/sherifabdlnaby/skills/tree/main/skills/mise-fy)**
(sherifabdlnaby, MIT). The lockfile, supply-chain, task-lock, confirm, redaction, trust and CI cache rules follow its
guidance; the layered env model, the setup contract and the text are local.
