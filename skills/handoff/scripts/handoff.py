#!/usr/bin/env python3
"""Read or save a local checkpoint and retrieve excerpts from one Claude session."""

import argparse
import json
import os
import subprocess
import sys
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import UUID


HEADER = "<!-- handoff-v1 "
NOTE_LIMIT = 32_768


def git(*args, cwd=None, optional=False):
    result = subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=True, errors="surrogateescape"
    )
    if result.returncode:
        if optional:
            return None
        raise ValueError(result.stderr.strip() or "Git could not read the worktree.")
    return result.stdout


def worktree():
    return Path(git("rev-parse", "--show-toplevel").removesuffix("\n")).resolve()


def snapshot(root):
    return {
        "worktree": str(root),
        "head": (git("rev-parse", "--verify", "HEAD", cwd=root, optional=True) or "").strip() or None,
        "branch": (git("symbolic-ref", "--short", "HEAD", cwd=root, optional=True) or "").strip() or None,
        "status": git("status", "--porcelain=v1", "-z", "--untracked-files=all", cwd=root).split("\0")[:-1],
    }


def checkpoint_path(root):
    git_dir = git("rev-parse", "--absolute-git-dir", cwd=root).removesuffix("\n")
    return Path(git_dir) / "handoff" / "current.md"


def saved_metadata(path):
    try:
        with path.open(encoding="utf-8") as checkpoint:
            header = checkpoint.readline()
    except FileNotFoundError:
        return None
    header = header.rstrip("\n")
    if header.startswith(HEADER) and header.endswith(" -->"):
        try:
            metadata = json.loads(header[len(HEADER):].removesuffix(" -->"))
        except ValueError:
            return {}
        if isinstance(metadata, dict):
            return metadata
    return {}


def save_checkpoint(path, metadata, note):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary_path = None
    try:
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as temporary:
            temporary_path = Path(temporary.name)
            temporary.write(HEADER + json.dumps(metadata) + " -->\n\n" + note + "\n")
        temporary_path.replace(path)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def transcript_for(session_id):
    filename = f"{session_id}.jsonl"
    default_config = Path.home() / ".claude"  # portability: allow
    configs = {Path(os.environ.get("CLAUDE_CONFIG_DIR") or default_config), default_config}
    matches = set()
    for config in configs:
        projects = (config / "projects").resolve()
        for entry in projects.glob(f"*/{filename}"):
            candidate = entry.resolve()
            if candidate.is_relative_to(projects) and candidate.is_file():
                matches.add(candidate)
    if len(matches) == 1:
        return matches.pop()
    if matches:
        raise ValueError("More than one transcript matches this session ID.")
    raise ValueError("No local transcript matches this session ID.")


def transcript_history(path, session_id, root, query, limit):
    excerpts = deque(maxlen=limit)
    match_worktree = False
    checked_directories = set()
    session_id = str(session_id)
    query = query.casefold()
    with path.open(encoding="utf-8", errors="replace") as transcript:
        for number, line in enumerate(transcript, start=1):
            try:
                entry = json.loads(line)
            except ValueError:
                # Claude may still be writing the final line.
                continue
            if not isinstance(entry, dict) or entry.get("sessionId", session_id) != session_id:
                continue
            cwd = entry.get("cwd")
            if not match_worktree and isinstance(cwd, str) and cwd not in checked_directories:
                checked_directories.add(cwd)
                candidate = Path(cwd).resolve()
                if candidate.is_relative_to(root) and candidate.is_dir():
                    recorded_root = git("rev-parse", "--show-toplevel", cwd=candidate, optional=True)
                    match_worktree = (
                        recorded_root is not None
                        and Path(recorded_root.removesuffix("\n")).resolve() == root
                    )
            role = entry.get("type")
            message = entry.get("message")
            if (
                role not in ("user", "assistant")
                or not isinstance(message, dict)
                or role != message.get("role")
                or entry.get("isMeta")
                or entry.get("isSidechain")
                or entry.get("isApiErrorMessage")
            ):
                continue
            content = message.get("content")
            if isinstance(content, list):
                content = "\n".join(
                    part["text"] for part in content
                    if isinstance(part, dict) and part.get("type") == "text"
                    and isinstance(part.get("text"), str)
                )
            if not isinstance(content, str) or not content.strip():
                continue
            match_at = content.casefold().find(query) if query else 0
            if match_at >= 0:
                start = max(0, match_at - 200)
                excerpt = content[start:start + 1200]
                if start:
                    excerpt = "…" + excerpt
                if start + 1200 < len(content):
                    excerpt += "…"
                excerpts.append({"line": number, "role": role, "text": excerpt})
    if not match_worktree:
        raise ValueError("The transcript does not identify the current Git worktree.")
    return list(excerpts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("status", help="Show the live worktree and its checkpoint metadata")
    save = commands.add_parser("save", help="Save a Markdown checkpoint from standard input")
    save.add_argument("--session", type=UUID, required=True)
    history = commands.add_parser("history", help="Read a limited excerpt from a local session")
    history.add_argument("session", type=UUID)
    history.add_argument("--query", default="")
    history.add_argument("--limit", type=int, choices=range(1, 21), default=8, metavar="1-20")
    args = parser.parse_args()

    try:
        root = worktree()
        if args.action == "history":
            path = transcript_for(args.session)
            excerpts = transcript_history(path, args.session, root, args.query, args.limit)
            print(json.dumps({"session": str(args.session), "excerpts": excerpts}, indent=2))
            return 0

        path = checkpoint_path(root)
        current = snapshot(root)
        if args.action == "save":
            note = sys.stdin.read(NOTE_LIMIT + 1).strip()
            if not note or len(note) > NOTE_LIMIT:
                raise ValueError(f"Supply a Markdown checkpoint between 1 and {NOTE_LIMIT} characters.")
            metadata = {
                **current,
                "source_session": str(args.session),
                "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
            save_checkpoint(path, metadata, note)
            print(path)
        else:
            metadata = saved_metadata(path)
            changed = None if not metadata else [
                field for field, value in current.items() if metadata.get(field) != value
            ]
            print(json.dumps({
                "live": current,
                "checkpoint_path": str(path) if metadata is not None else None,
                "checkpoint": metadata,
                "changed_fields": changed,
            }, indent=2))
    except (OSError, ValueError) as error:
        print(f"handoff: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
