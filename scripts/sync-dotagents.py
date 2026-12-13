#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Reconcile ~/.agents and ~/.claude skill dirs against dotagents.toml.

Skills can live in two locations. ~/.agents/skills/ is the conventional
spot the `skills` CLI uses, and the location other agent harnesses
(Codex, Cursor, Gemini CLI, etc.) honor. ~/.claude/skills/ is where
Claude Code itself looks. To avoid duplication, the two directories are
wired together with symlinks — and dotagents.toml declares which
symlinks should exist in each direction.

The manifest has three sections:

  [ecosystem]       skill-name = "github-org/repo"
                    Skills installed by `skills add` into
                    ~/.agents/skills/. These start as real directories
                    there and are tracked by ~/.agents/.skill-lock.json
                    (which the `skills` CLI owns — this script does not
                    edit the lockfile).

  [link-to-claude]  skill-name = true
                    Skills in ~/.agents/skills/ that should also appear
                    in ~/.claude/skills/ as symlinks pointing back. The
                    source is an [ecosystem] install or an optional
                    skill supplied by any shared directory provider.

  [share-to-agents] skill-name = true
                    Of the dotclaude-authored skills (real dirs under
                    ~/.claude/skills/, tracked in this git repo), which
                    should also appear in ~/.agents/skills/ as symlinks
                    pointing back into ~/.claude/skills/. Symlinks in
                    this direction make dotclaude skills available to
                    other agent harnesses.

Nothing enforces this manifest at install time — the `skills` CLI
doesn't know about it, and manual symlinks can be added by anyone. So
this script doesn't act as a gate; it catches drift after the fact and
offers a one-pass reconciler.

Commands:
    audit                Print a markdown drift report. Default.
    audit --strict       Same, but exit 1 if any issues exist. For hooks.
    sync                 Install missing ecosystem skills via the CLI,
                         create missing symlinks in both directions,
                         and refresh the .gitignore block.
    --links-only         Limit audit, status or sync to links. Skip package
                         checks and installs. Linked ecosystem targets
                         remain required.
    gitignore            Write the auto-managed .gitignore block from
                         [link-to-claude]. Called automatically by sync.
    status               One-line health summary for status bars / hooks.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from skill_links import Manifest


# ── Paths and markers ──────────────────────────────────────────────
#
# The two skill directories live in fixed, known locations on the
# user's machine. They aren't configurable here because the whole point
# of the convention is that other tools (the `skills` CLI, Claude Code,
# Cursor, Codex) can find skills at the standard path without
# coordination.
#
# MANIFEST and GITIGNORE are resolved relative to this script's
# location, not $HOME, so the script works correctly from either the
# dev clone (~/code/dotclaude/) or the runtime (~/.claude/). It always
# touches the manifest and .gitignore that sit next to it.

HOME = Path.home()
CLAUDE_SKILLS = HOME / ".claude" / "skills"
AGENTS_SKILLS = HOME / ".agents" / "skills"

MANIFEST = Path(__file__).resolve().parent.parent / "dotagents.toml"
GITIGNORE = MANIFEST.parent / ".gitignore"

# The .gitignore block this script manages is bounded by these
# markers so it can rewrite its own slice without disturbing entries
# the user maintains by hand elsewhere in the file.
GITIGNORE_BEGIN = "# BEGIN sync-dotagents (generated from dotagents.toml — do not edit)"
GITIGNORE_END = "# END sync-dotagents"


def tilde(path: Path) -> str:
    """Render a path with $HOME collapsed to ~ for friendlier output."""
    return str(path).replace(str(HOME), "~")


def installed(name: str) -> bool:
    return (AGENTS_SKILLS / name / "SKILL.md").is_file()


def audit(manifest: Manifest, *, links_only: bool) -> int:
    """Report missing installs, link drift and unmanaged skills."""
    ok = issues = unavailable = 0
    print("# Dotagents Audit\n")
    if not links_only:
        print("## Ecosystem Skills\n")
        print("| Skill | Source | Installed |")
        print("|-------|--------|-----------|")
        for name, source in manifest.ecosystem.items():
            present = installed(name)
            ok += present
            issues += not present
            print(f"| {name} | {source} | {'yes' if present else '**NO**'} |")

    print("\n## Skill links\n")
    print("| Link | Status | Expected target |")
    print("|------|--------|-----------------|")
    for item in manifest.links(CLAUDE_SKILLS, AGENTS_SKILLS):
        state = item.state
        if state == "unavailable":
            unavailable += 1
        elif state == "ok":
            ok += 1
        else:
            issues += 1
        print(f"| {tilde(item.link)} | {state} | {tilde(item.target)} |")

    if not links_only:
        report_unmanaged(manifest)
    print(f"\n## Summary\n\n- OK: {ok}\n- Optional unavailable: {unavailable}\n- Issues: {issues}")
    return issues


def report_unmanaged(manifest: Manifest) -> None:
    """Other tools may install skills outside the manifest."""
    print("\n## Unmanaged Skills in ~/.agents/skills/\n")
    if AGENTS_SKILLS.exists():
        managed = set(manifest.ecosystem) | set(manifest.link_to_claude) | set(manifest.share_to_agents)
        unmanaged = sorted(p for p in AGENTS_SKILLS.iterdir()
                           if not p.name.startswith(".") and p.name not in managed)
        if unmanaged:
            for p in unmanaged:
                print(f"- {p.name}{' (symlink)' if p.is_symlink() else ''}")
        else:
            print("None — all skills are tracked in manifest.")
    else:
        print("~/.agents/skills/ not found")


def sync(manifest: Manifest, *, links_only: bool) -> int:
    """Repair missing and misdirected links, preserving conflicts and broken sources."""
    print("# Dotagents Sync\n")
    added = created = unavailable = issues = 0
    if not links_only:
        for name, source in manifest.ecosystem.items():
            if installed(name):
                continue
            destination = AGENTS_SKILLS / name
            if destination.exists() or destination.is_symlink():
                print(f"CONFLICT {name}: inspect {tilde(destination)} before installing")
                issues += 1
                continue
            print(f"Installing {name} from {source}...")
            result = subprocess.run(["skills", "add", source, "--skill", name, "--yes"])
            if result.returncode or not installed(name):
                print(f"  Failed to install {name} (exit {result.returncode})")
                issues += 1
            else:
                added += 1

    for item in manifest.links(CLAUDE_SKILLS, AGENTS_SKILLS):
        state = item.state
        if state == "ok":
            continue
        if state == "unavailable":
            unavailable += 1
            continue
        if state not in ("missing", "wrong"):
            print(f"{state.upper()} {tilde(item.link)} → {tilde(item.target)}")
            issues += 1
            continue
        item.link.parent.mkdir(parents=True, exist_ok=True)
        if state == "wrong":
            # Prepare on the same filesystem so a failed repair leaves the
            # original link intact. The relative path is for its final home.
            with TemporaryDirectory(dir=item.link.parent) as staging:
                replacement = Path(staging) / item.link.name
                replacement.symlink_to(item.expected)
                if item.state != "wrong":
                    print(f"Link changed while syncing {tilde(item.link)}, retry sync")
                    issues += 1
                    continue
                replacement.replace(item.link)
        else:
            item.link.symlink_to(item.expected)
        print(f"Linked {tilde(item.link)} → {item.expected}")
        created += 1

    print(f"\nDone: {added} installed, {created} linked, {unavailable} optional unavailable, issues: {issues}")
    gitignore(manifest)
    return int(issues > 0)


def gitignore(manifest: Manifest) -> None:
    """Write the auto-managed block into .gitignore from [link-to-claude].

    Symlinks in ~/.claude/skills/ that point into ~/.agents/ are
    filesystem plumbing, not source — they shouldn't appear in
    `git status`. Listing them here keeps the working tree clean.

    The block is bounded by GITIGNORE_BEGIN / GITIGNORE_END markers, so
    this rewrites its own slice without touching anything else in the
    file (hand-maintained entries like `skills/code-council` survive).
    If the block doesn't yet exist, it's appended; if it does, its body
    is replaced in place.
    """
    entries = sorted(manifest.link_to_claude)
    block_lines = [GITIGNORE_BEGIN, *(f"skills/{name}" for name in entries), GITIGNORE_END]
    block = "\n".join(block_lines)

    text = GITIGNORE.read_text() if GITIGNORE.exists() else ""
    lines = text.splitlines()

    try:
        # Block already present — replace its body in place.
        start = lines.index(GITIGNORE_BEGIN)
        end = lines.index(GITIGNORE_END, start)
        new_lines = lines[:start] + block_lines + lines[end + 1:]
        new_text = "\n".join(new_lines) + ("\n" if text.endswith("\n") else "")
        action = "Updated"
    except ValueError:
        # No block yet — append, separated from prior content by a
        # blank line for readability.
        sep = "" if text.endswith("\n\n") or not text else ("\n" if text.endswith("\n") else "\n\n")
        new_text = text + sep + block + "\n"
        action = "Appended"

    if new_text == text:
        print(f"gitignore: no change ({len(entries)} entries)")
        return
    GITIGNORE.write_text(new_text)
    print(f"gitignore: {action} block in {tilde(GITIGNORE)} ({len(entries)} entries)")


def status(manifest: Manifest, *, links_only: bool) -> None:
    """Keep the session hook quiet about absent optional skills."""
    states = [item.state for item in manifest.links(CLAUDE_SKILLS, AGENTS_SKILLS)]
    unavailable = states.count("unavailable")
    healthy = states.count("ok")
    total = len(states) - unavailable
    if not links_only:
        healthy += sum(installed(name) for name in manifest.ecosystem)
        total += len(manifest.ecosystem)
    issues = total - healthy
    icon = "!" if issues else "✓"
    tail = f" {issues} issue{'s' if issues != 1 else ''}" if issues else ""
    print(f"dotagents {icon} {healthy}/{total} ({unavailable} optional unavailable){tail}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Reconcile dotagents.toml with the local skill directories.")
    parser.add_argument("--strict", action="store_true", help="Fail on audit issues")
    parser.add_argument("--links-only", action="store_true", help="Skip ecosystem checks and installs")
    parser.add_argument("command", choices=("audit", "sync", "gitignore", "status"), nargs="?", default="audit")
    args = parser.parse_args()
    if args.strict and args.command != "audit":
        parser.error("--strict requires audit")
    if args.links_only and args.command == "gitignore":
        parser.error("--links-only applies to audit, status or sync")
    try:
        manifest = Manifest.load(MANIFEST)
    except (OSError, ValueError) as error:
        sys.exit(str(error))

    match args.command:
        case "audit":
            issues = audit(manifest, links_only=args.links_only)
            if issues and args.strict:
                sys.exit(1)
        case "sync":
            sys.exit(sync(manifest, links_only=args.links_only))
        case "gitignore":
            gitignore(manifest)
        case "status":
            status(manifest, links_only=args.links_only)
