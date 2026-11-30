#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Read or save local handoff state and retrieve bounded excerpts from local Claude sessions."""

from __future__ import annotations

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
HANDOFF_FILES = ("handoff.md", "HANDOFF.md", "tmp/handoff.md", ".context/handoff.md")
MAX_DISCOVER_SCAN = 80
PREVIEW_LIMIT = 240


def git(*args: str, cwd: Path | None = None, optional: bool = False) -> str | None:
    result = subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=True, errors="replace"
    )
    if result.returncode:
        if optional:
            return None
        raise ValueError(result.stderr.strip() or "Git could not read the worktree.")
    return result.stdout


def worktree() -> Path | None:
    top = git("rev-parse", "--show-toplevel", optional=True)
    if top is None:
        return None
    return Path(top.removesuffix("\n")).resolve()


def snapshot(root: Path) -> dict[str, object]:
    status_out = git("status", "--porcelain=v1", "-z", "--untracked-files=all", cwd=root) or ""
    return {
        "worktree": str(root),
        "head": (git("rev-parse", "--verify", "HEAD", cwd=root, optional=True) or "").strip() or None,
        "branch": (git("symbolic-ref", "--short", "HEAD", cwd=root, optional=True) or "").strip() or None,
        "status": status_out.split("\0")[:-1],
    }


def checkpoint_path(root: Path) -> Path:
    git_dir = (git("rev-parse", "--absolute-git-dir", cwd=root) or "").removesuffix("\n")
    return Path(git_dir) / "handoff" / "current.md"


def saved_metadata(path: Path) -> dict[str, object] | None:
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


def save_checkpoint(path: Path, metadata: dict[str, object], note: str) -> None:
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


def discover_handoff_files(base: Path) -> list[str]:
    found: list[str] = []
    seen_inodes: set[tuple[int, int]] = set()
    for rel in HANDOFF_FILES:
        candidate = base / rel
        try:
            st = candidate.stat()
        except OSError:
            continue
        if not candidate.is_file() or st.st_size == 0 or not os.access(candidate, os.R_OK):
            continue
        key = (st.st_dev, st.st_ino)
        if key in seen_inodes:
            continue
        seen_inodes.add(key)
        found.append(rel)
    return found


def parse_optional_uuid(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        return str(UUID(raw.strip()))
    except ValueError:
        return None


def project_dirs() -> list[Path]:
    default_config = Path.home() / ".claude"  # portability: allow
    configs = [Path(os.environ.get("CLAUDE_CONFIG_DIR") or default_config), default_config]
    dirs: list[Path] = []
    seen: set[Path] = set()
    for config in configs:
        projects = (config / "projects").resolve()
        if projects not in seen and projects.is_dir():
            seen.add(projects)
            dirs.append(projects)
    return dirs


def transcript_for(session_id: UUID) -> Path:
    filename = f"{session_id}.jsonl"
    matches: set[Path] = set()
    for projects in project_dirs():
        for entry in projects.glob(f"*/{filename}"):
            candidate = entry.resolve()
            if candidate.is_relative_to(projects) and candidate.is_file():
                matches.add(candidate)
    if len(matches) == 1:
        return matches.pop()
    if matches:
        raise ValueError("More than one transcript matches this session ID.")
    raise ValueError("No local transcript matches this session ID.")


def cwd_matches_target(cwd: str, target: Path, is_git: bool, cache: dict[str, bool]) -> bool:
    cached = cache.get(cwd)
    if cached is not None:
        return cached
    candidate = Path(cwd).resolve()
    matched = False
    if candidate.is_dir():
        if is_git:
            if candidate.is_relative_to(target):
                recorded_root = git("rev-parse", "--show-toplevel", cwd=candidate, optional=True)
                matched = (
                    recorded_root is not None
                    and Path(recorded_root.removesuffix("\n")).resolve() == target
                )
        else:
            matched = candidate == target
    cache[cwd] = matched
    return matched


def scan_transcript(
    path: Path,
    session_id: str,
    target: Path,
    is_git: bool,
    query: str = "",
    limit: int = 8,
    cwd_cache: dict[str, bool] | None = None,
) -> dict[str, object] | None:
    excerpts: deque[dict[str, object]] = deque(maxlen=limit)
    match_target = False
    ended_with_api_error = False
    cache = cwd_cache if cwd_cache is not None else {}
    query_cf = query.casefold()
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
            if not match_target and isinstance(cwd, str):
                match_target = cwd_matches_target(cwd, target, is_git, cache)
            role = entry.get("type")
            message = entry.get("message")
            if entry.get("isApiErrorMessage"):
                ended_with_api_error = True
                continue
            if (
                role not in ("user", "assistant")
                or not isinstance(message, dict)
                or role != message.get("role")
                or entry.get("isMeta")
                or entry.get("isSidechain")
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
            ended_with_api_error = False
            match_at = content.casefold().find(query_cf) if query_cf else 0
            if match_at >= 0:
                start = max(0, match_at - 200)
                excerpt = content[start:start + 1200]
                if start:
                    excerpt = "…" + excerpt
                if start + 1200 < len(content):
                    excerpt += "…"
                excerpts.append({"line": number, "role": role, "text": excerpt})
    if not match_target:
        return None
    return {
        "excerpts": list(excerpts),
        "ended_with_api_error": ended_with_api_error,
    }


def discover_sessions(
    target: Path,
    is_git: bool,
    exclude_session: str | None = None,
    limit: int = 5,
) -> list[dict[str, object]]:
    candidates: list[tuple[float, Path, str]] = []
    seen_paths: set[Path] = set()
    for projects in project_dirs():
        for entry in projects.glob("*/*.jsonl"):
            candidate = entry.resolve()
            if candidate in seen_paths or not candidate.is_relative_to(projects) or not candidate.is_file():
                continue
            session_id = parse_optional_uuid(entry.stem)
            if session_id is None or session_id == exclude_session:
                continue
            try:
                mtime = candidate.stat().st_mtime
            except OSError:
                continue
            seen_paths.add(candidate)
            candidates.append((mtime, candidate, session_id))

    encoded_target = "".join(ch if ch.isalnum() or ch == "-" else "-" for ch in str(target))
    candidates.sort(
        key=lambda item: (item[1].parent.name == encoded_target, item[0]),
        reverse=True,
    )
    cwd_cache: dict[str, bool] = {}
    found: list[dict[str, object]] = []
    for mtime, candidate, session_id in candidates[:MAX_DISCOVER_SCAN]:
        try:
            scanned = scan_transcript(
                candidate, session_id, target, is_git, limit=1, cwd_cache=cwd_cache
            )
        except OSError:
            continue
        if scanned is None:
            continue
        excerpts = scanned["excerpts"]
        if not excerpts:
            continue
        last = excerpts[-1]
        preview = " ".join(str(last["text"]).split())
        if len(preview) > PREVIEW_LIMIT:
            preview = preview[:PREVIEW_LIMIT - 1] + "…"
        found.append({
            "session_id": session_id,
            "path": str(candidate),
            "updated_at": datetime.fromtimestamp(mtime, tz=timezone.utc).isoformat(timespec="seconds"),
            "ended_with_api_error": scanned["ended_with_api_error"],
            "last_role": last["role"],
            "last_preview": preview,
        })
        if len(found) >= limit:
            break
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)

    status_cmd = commands.add_parser(
        "status", help="Show live state, checkpoint, worktree handoff files, and recent sessions"
    )
    status_cmd.add_argument("--exclude-session", default="")
    status_cmd.add_argument("--limit", type=int, choices=range(1, 11), default=5, metavar="1-10")

    save_cmd = commands.add_parser("save", help="Save a Markdown checkpoint from standard input")
    save_cmd.add_argument("--session", type=UUID, required=True)

    history_cmd = commands.add_parser("history", help="Read limited excerpts from a local session")
    history_cmd.add_argument("session", nargs="?", type=UUID)
    history_cmd.add_argument("--latest", action="store_true", help="Use the newest prior session for this directory")
    history_cmd.add_argument("--exclude-session", default="")
    history_cmd.add_argument("--query", default="")
    history_cmd.add_argument("--limit", type=int, choices=range(1, 21), default=8, metavar="1-20")

    args = parser.parse_args()

    try:
        root = worktree()
        target = root if root is not None else Path.cwd().resolve()
        is_git = root is not None

        if args.action == "history":
            if bool(args.session) == bool(args.latest):
                raise ValueError("Supply either a session UUID or --latest.")
            if args.latest:
                exclude = parse_optional_uuid(args.exclude_session)
                sessions = discover_sessions(target, is_git, exclude_session=exclude, limit=1)
                if not sessions:
                    raise ValueError("No prior local transcript matches the current directory.")
                session_id = str(sessions[0]["session_id"])
                path = Path(str(sessions[0]["path"]))
            else:
                session_id = str(args.session)
                path = transcript_for(args.session)
            scanned = scan_transcript(path, session_id, target, is_git, args.query, args.limit)
            if scanned is None:
                label = "current Git worktree" if is_git else "current directory"
                raise ValueError(f"The transcript does not identify the {label}.")
            print(json.dumps({
                "session": session_id,
                "ended_with_api_error": scanned["ended_with_api_error"],
                "excerpts": scanned["excerpts"],
            }, indent=2))
            return 0

        if args.action == "save":
            if root is None:
                raise ValueError("Saving a private worktree checkpoint requires a Git worktree.")
            path = checkpoint_path(root)
            current = snapshot(root)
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
            return 0

        exclude = parse_optional_uuid(args.exclude_session)
        recent = [
            {k: v for k, v in item.items() if k != "path"}
            for item in discover_sessions(target, is_git, exclude_session=exclude, limit=args.limit)
        ]
        if root is not None:
            path = checkpoint_path(root)
            current = snapshot(root)
            metadata = saved_metadata(path)
            changed = None if not metadata else [
                field for field, value in current.items() if metadata.get(field) != value
            ]
        else:
            path = None
            current = None
            metadata = None
            changed = None

        print(json.dumps({
            "directory": str(target),
            "live": current,
            "checkpoint_path": str(path) if path is not None and metadata is not None else None,
            "checkpoint": metadata,
            "changed_fields": changed,
            "handoff_files": discover_handoff_files(target),
            "recent_sessions": recent,
        }, indent=2))
    except (OSError, ValueError) as error:
        print(f"handoff: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
