#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# ///
"""Audit and optionally archive finished Cursor Cloud Agent sessions.

Safe by default: runs in dry-run mode unless --apply is passed. Protects ACTIVE
agents, sessions pinned in Cursor (read from local state.vscdb), Cursor Project
coordinators (GET /v1/projects), sessions with open PRs (verified live via gh),
and recent non-PR sessions under --min-age-days (default: 14).
"""

from __future__ import annotations

import argparse
import base64
import getpass
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

API_BASE = "https://api.cursor.com"
PR_URL_RE = re.compile(r"https://github\.com/([^/]+/[^/]+)/pull/(\d+)")
TITLE_PR_RE = re.compile(r"(?:#|PR\s*)(\d+)")
GITHUB_REPO_RE = re.compile(r"(?:https?://)?github\.com/([^/]+/[^/]+?)(?:\.git)?/?$")


@dataclass(frozen=True)
class LocalState:
    db_path: Path | None
    db_available: bool
    pinned_ids: frozenset[str] = field(default_factory=frozenset)
    cached_agents: dict[str, dict[str, Any]] = field(default_factory=dict)
    local_active_chats: int = 0
    local_archived_chats: int = 0
    disk_kv_composers: int = 0
    workspace_dbs_with_chats: int = 0
    workspace_chats: int = 0


@dataclass(frozen=True)
class Decision:
    action: str  # KEEP | ARCHIVE
    tier: str
    reason: str


@dataclass(frozen=True)
class AuditRecord:
    id: str
    name: str
    repo: str | None
    status: str
    updated_at: str
    action: str
    tier: str
    reason: str
    pr_refs: list[str]


def default_state_db() -> Path:
    home = Path.home()
    mac = home / "Library/Application Support/Cursor/User/globalStorage/state.vscdb"
    if mac.exists() or sys.platform == "darwin":
        return mac
    return home / ".config/Cursor/User/globalStorage/state.vscdb"


def default_api_key_file() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg) if xdg else Path.home() / ".config"
    return base / "cursor/api-key"


def load_api_key(cli_value: str, key_file: Path | None = None) -> str:
    if cli_value.strip():
        return cli_value.strip()
    env_val = os.environ.get("CURSOR_API_KEY", "").strip()
    if env_val:
        return env_val
    path = key_file or default_api_key_file()
    if path.is_file():
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("CURSOR_API_KEY="):
                return line.split("=", 1)[1].strip().strip("\"'")
            return line
    return ""


def fmt_ts(val: int | str | None) -> str:
    if not val:
        return "-"
    if isinstance(val, int):
        ts = val / 1000 if val > 1e12 else val
        return datetime.fromtimestamp(ts, tz=UTC).strftime("%Y-%m-%d")
    return str(val)[:10]


def age_days(val: int | str | None, now: datetime | None = None) -> float:
    ref = now or datetime.now(tz=UTC)
    if not val:
        return 0.0
    if isinstance(val, int):
        ts = val / 1000 if val > 1e12 else val
        dt = datetime.fromtimestamp(ts, tz=UTC)
    else:
        dt = datetime.fromisoformat(str(val))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
    return (ref - dt).total_seconds() / 86400.0


def load_local_state(
    db_path: Path | None,
    *,
    include_workspaces: bool = False,
) -> LocalState:
    if not db_path or not db_path.is_file():
        return LocalState(db_path=db_path, db_available=False)

    pinned: set[str] = set()
    cached_agents: dict[str, dict[str, Any]] = {}
    local_active = 0
    local_archived = 0
    disk_kv_composers = 0

    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    except sqlite3.Error:
        return LocalState(db_path=db_path, db_available=False)

    try:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        if "ItemTable" in tables:
            for (raw,) in conn.execute(
                "SELECT value FROM ItemTable "
                "WHERE key LIKE 'cloudAgentRepository.serverPinnedBcIds.%'"
            ):
                try:
                    ids = json.loads(raw)
                    if isinstance(ids, list):
                        pinned.update(str(i) for i in ids if i)
                except json.JSONDecodeError:
                    pass

            for (raw,) in conn.execute(
                "SELECT value FROM ItemTable "
                "WHERE key LIKE 'cloudAgentRepository.agents.%'"
            ):
                try:
                    items = json.loads(raw)
                    if isinstance(items, list):
                        for item in items:
                            if isinstance(item, dict) and item.get("bcId"):
                                cached_agents[str(item["bcId"])] = item
                except json.JSONDecodeError:
                    pass

        if "composerHeaders" in tables:
            row = conn.execute(
                "SELECT "
                "SUM(CASE WHEN COALESCE(isArchived, 0) = 0 THEN 1 ELSE 0 END), "
                "SUM(CASE WHEN COALESCE(isArchived, 0) != 0 THEN 1 ELSE 0 END) "
                "FROM composerHeaders WHERE COALESCE(isSubagent, 0) = 0"
            ).fetchone()
            if row:
                local_active = int(row[0] or 0)
                local_archived = int(row[1] or 0)

        if "cursorDiskKV" in tables:
            row = conn.execute(
                "SELECT COUNT(*) FROM cursorDiskKV WHERE key LIKE 'composerData:%'"
            ).fetchone()
            if row:
                disk_kv_composers = int(row[0] or 0)
    except sqlite3.Error:
        return LocalState(db_path=db_path, db_available=False)
    finally:
        conn.close()

    ws_dbs = 0
    ws_chats = 0
    if include_workspaces:
        ws_root = db_path.parent.parent / "workspaceStorage"
        if ws_root.is_dir():
            for ws_db in ws_root.glob("*/state.vscdb"):
                try:
                    wconn = sqlite3.connect(f"file:{ws_db}?mode=ro", uri=True)
                    try:
                        wrow = wconn.execute(
                            "SELECT value FROM ItemTable "
                            "WHERE key = 'composer.composerData'"
                        ).fetchone()
                    finally:
                        wconn.close()
                    if wrow and wrow[0]:
                        data = json.loads(wrow[0])
                        composers = data.get("allComposers") or []
                        if composers:
                            ws_dbs += 1
                            ws_chats += len(composers)
                except (sqlite3.Error, json.JSONDecodeError, OSError):
                    continue

    return LocalState(
        db_path=db_path,
        db_available=True,
        pinned_ids=frozenset(pinned),
        cached_agents=cached_agents,
        local_active_chats=local_active,
        local_archived_chats=local_archived,
        disk_kv_composers=disk_kv_composers,
        workspace_dbs_with_chats=ws_dbs,
        workspace_chats=ws_chats,
    )


def api_request(
    method: str,
    path: str,
    api_key: str,
    query: dict[str, str] | None = None,
) -> dict[str, Any]:
    url = f"{API_BASE}{path}"
    if query:
        url = f"{url}?{urllib.parse.urlencode(query)}"
    token = base64.b64encode(f"{api_key}:".encode()).decode()
    req = urllib.request.Request(
        url,
        method=method,
        headers={
            "Authorization": f"Basic {token}",
            "Accept": "application/json",
            "User-Agent": "tidyup-cursor-sessions/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read().decode()
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as err:
        detail = err.read().decode(errors="replace")
        raise RuntimeError(f"{method} {path} -> HTTP {err.code}: {detail}") from err


def list_live_agents(api_key: str) -> list[dict[str, Any]]:
    agents: list[dict[str, Any]] = []
    cursor: str | None = None
    while True:
        params = {"includeArchived": "false", "limit": "100"}
        if cursor:
            params["cursor"] = cursor
        page = api_request("GET", "/v1/agents", api_key, params)
        batch = page.get("items") or page.get("agents") or page.get("data") or []
        agents.extend(batch)
        cursor = page.get("nextCursor")
        if not cursor:
            break
    return agents


def list_project_coordinator_ids(api_key: str) -> tuple[frozenset[str], bool]:
    ids: set[str] = set()
    cursor: str | None = None
    try:
        while True:
            params = {"limit": "100"}
            if cursor:
                params["cursor"] = cursor
            page = api_request("GET", "/v1/projects", api_key, params)
            batch = page.get("items") or page.get("projects") or page.get("data") or []
            for item in batch:
                if isinstance(item, dict) and item.get("coordinatorAgentId"):
                    ids.add(str(item["coordinatorAgentId"]))
            cursor = page.get("nextCursor")
            if not cursor:
                break
        return frozenset(ids), True
    except (RuntimeError, OSError):
        return frozenset(), False


def fetch_run_pr_urls(agent: dict[str, Any], api_key: str) -> list[str] | None:
    """Return PR URLs from the latest run, or None when the lookup fails."""
    aid = agent.get("id")
    run_id = agent.get("latestRunId")
    if not aid or not run_id or not api_key:
        return []
    try:
        run = api_request("GET", f"/v1/agents/{aid}/runs/{run_id}", api_key)
    except (RuntimeError, OSError):
        return None
    urls: list[str] = []
    for br in (run.get("git") or {}).get("branches") or []:
        if isinstance(br, dict) and br.get("prUrl"):
            urls.append(str(br["prUrl"]))
    return urls


def gh_pr_state(repo_slug: str, number: int, cache: dict[tuple[str, int], str]) -> str:
    key = (repo_slug, number)
    if key in cache:
        return cache[key]
    env = {**os.environ, "GH_NO_PROMPT": "1", "CI": "true"}
    try:
        proc = subprocess.run(
            ["gh", "pr", "view", str(number), "-R", repo_slug, "--json", "state"],
            capture_output=True,
            check=False,
            text=True,
            env=env,
        )
    except OSError:
        cache[key] = "UNKNOWN"
        return "UNKNOWN"
    if proc.returncode == 0:
        try:
            state = str(json.loads(proc.stdout).get("state") or "UNKNOWN").upper()
        except json.JSONDecodeError:
            state = "UNKNOWN"
    else:
        err = (proc.stderr or "").lower()
        if "could not resolve to a pullrequest" in err or "no pull requests found" in err:
            state = "NOT_PR"
        else:
            state = "UNKNOWN"
    cache[key] = state
    return state


def extract_repo_slug(agent: dict[str, Any], cached: dict[str, Any] | None) -> str | None:
    candidates: list[str] = []
    repos = agent.get("repos") or []
    for repo in repos:
        if isinstance(repo, dict) and repo.get("url"):
            candidates.append(str(repo["url"]))
        elif isinstance(repo, str):
            candidates.append(repo)
    if cached and cached.get("repoUrl"):
        candidates.append(str(cached["repoUrl"]))
    for raw in candidates:
        m = GITHUB_REPO_RE.match(raw.strip())
        if m:
            return m.group(1)
    return None


def extract_pr_refs(
    agent: dict[str, Any],
    cached: dict[str, Any] | None,
    *,
    run_pr_fetcher: Callable[[dict[str, Any]], list[str] | None] | None = None,
) -> tuple[list[tuple[str, int]], bool]:
    """Return (pr_refs, run_lookup_failed)."""
    refs: list[tuple[str, int]] = []
    seen: set[tuple[str, int]] = set()
    run_lookup_failed = False

    candidates: list[Any] = [agent.get("prUrl"), (cached or {}).get("prUrl")]
    if not any(candidates) and run_pr_fetcher is not None:
        fetched = run_pr_fetcher(agent)
        if fetched is None:
            run_lookup_failed = True
        else:
            candidates.extend(fetched)

    for candidate in candidates:
        if candidate:
            m = PR_URL_RE.match(str(candidate))
            if m:
                ref = (m.group(1), int(m.group(2)))
                if ref not in seen:
                    seen.add(ref)
                    refs.append(ref)

    if refs:
        return refs, run_lookup_failed

    slug = extract_repo_slug(agent, cached)
    if slug:
        title = str(agent.get("name") or (cached or {}).get("name") or "")
        for num_str in TITLE_PR_RE.findall(title):
            ref = (slug, int(num_str))
            if ref not in seen:
                seen.add(ref)
                refs.append(ref)
    return refs, run_lookup_failed


def classify_agent(
    agent: dict[str, Any],
    cached: dict[str, Any] | None,
    *,
    pinned_ids: frozenset[str],
    project_ids: frozenset[str],
    pr_state_fn: Callable[[str, int], str],
    min_age_days: float = 14.0,
    include_projects: bool = False,
    keep_ids: frozenset[str] = frozenset(),
    archive_ids: frozenset[str] = frozenset(),
    run_pr_fetcher: Callable[[dict[str, Any]], list[str] | None] | None = None,
    now: datetime | None = None,
) -> tuple[Decision, list[tuple[str, int]]]:
    aid = str(agent.get("id") or agent.get("bcId") or "")
    status = str(agent.get("status") or "").upper()
    refs, run_lookup_failed = extract_pr_refs(
        agent, cached, run_pr_fetcher=run_pr_fetcher
    )

    if aid and aid in archive_ids:
        return Decision("ARCHIVE", "explicit", "explicit --archive-id"), refs
    if aid and aid in keep_ids:
        return Decision("KEEP", "keep-flag", "--keep"), refs
    if status == "ACTIVE":
        return Decision("KEEP", "active", "agent is ACTIVE"), refs
    if aid and aid in pinned_ids:
        return Decision("KEEP", "pinned", "pinned in Cursor"), refs
    if aid and aid in project_ids and not include_projects:
        return Decision("KEEP", "project", "Cursor Project coordinator"), refs

    if refs:
        states = [(slug, num, pr_state_fn(slug, num)) for slug, num in refs]
        open_refs = [f"{s}#{n}" for s, n, st in states if st == "OPEN"]
        if open_refs:
            return Decision("KEEP", "open-pr", f"open PR: {', '.join(open_refs)}"), refs
        unknown_refs = [f"{s}#{n}" for s, n, st in states if st == "UNKNOWN"]
        if unknown_refs:
            return (
                Decision(
                    "KEEP",
                    "pr-unverified",
                    f"could not verify PR state: {', '.join(unknown_refs)}",
                ),
                refs,
            )
        done_refs = [
            f"{s}#{n} ({st})" for s, n, st in states if st in ("MERGED", "CLOSED")
        ]
        if done_refs:
            return Decision("ARCHIVE", "pr-done", f"PR done: {', '.join(done_refs)}"), refs

    if run_lookup_failed:
        return (
            Decision(
                "KEEP",
                "pr-unverified",
                "could not fetch latest run metadata to check linked PRs",
            ),
            refs,
        )

    updated = agent.get("updatedAt") or (cached or {}).get("updatedAt")
    days = age_days(updated, now=now)
    if days >= min_age_days:
        return Decision("ARCHIVE", "idle", f"no open PR, idle {int(days)}d"), refs
    return Decision("KEEP", "recent", f"recent non-PR session ({days:.1f}d old)"), refs


def print_local_summary(local: LocalState) -> None:
    if not local.db_available:
        print("Local Cursor state: unavailable (state.vscdb not found or unreadable)")
        return
    print(
        "Local Cursor state: "
        f"pinned={len(local.pinned_ids)}  "
        f"cached_cloud={len(local.cached_agents)}  "
        f"desktop_chats={local.local_active_chats} active / {local.local_archived_chats} archived  "
        f"disk_kv={local.disk_kv_composers}"
    )
    if local.workspace_dbs_with_chats:
        print(
            f"Workspace storage:  {local.workspace_chats} legacy local chats "
            f"across {local.workspace_dbs_with_chats} workspaces"
        )
    if local.local_active_chats or local.workspace_chats:
        print(
            "Local cleanup hint: Cursor Command Palette -> "
            "'Developer: Delete Old Chats' then 'Developer: Rewrite Now'"
        )


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--apply",
        action="store_true",
        help="Archive sessions classified as ARCHIVE (default: dry-run).",
    )
    ap.add_argument(
        "--from-cache",
        action="store_true",
        help="Audit from local Cursor state.vscdb cache instead of live GET /v1/agents.",
    )
    ap.add_argument(
        "--repo",
        default=None,
        help="Only include cloud agents linked to this GitHub repo (owner/name).",
    )
    ap.add_argument(
        "--min-age-days",
        type=float,
        default=14.0,
        help="Archive unpinned non-PR idle sessions older than N days (default: 14).",
    )
    ap.add_argument(
        "--include-projects",
        action="store_true",
        help="Allow archiving Cursor Project coordinator threads.",
    )
    ap.add_argument(
        "--keep",
        action="append",
        default=[],
        metavar="ID",
        help="Protect an agent ID from archiving (repeatable).",
    )
    ap.add_argument(
        "--archive-id",
        action="append",
        default=[],
        metavar="ID",
        help="Explicitly archive an agent ID even if recent (repeatable).",
    )
    ap.add_argument(
        "--unarchive-id",
        action="append",
        default=[],
        metavar="ID",
        help="Unarchive one or more agent IDs and exit (repeatable).",
    )
    ap.add_argument(
        "--allow-unverified-pins",
        action="store_true",
        help="Allow --apply even when local state.vscdb is unavailable to check pins.",
    )
    ap.add_argument(
        "--local-summary",
        action="store_true",
        help="Include workspaceStorage local chat counts (or print only local counts with --local-only).",
    )
    ap.add_argument(
        "--local-only",
        action="store_true",
        help="Only print read-only local Cursor state counts and exit.",
    )
    ap.add_argument(
        "--state-db",
        type=Path,
        default=None,
        help="Override path to Cursor globalStorage/state.vscdb.",
    )
    ap.add_argument(
        "--json",
        type=Path,
        default=None,
        help="Write full classification output as JSON.",
    )
    ap.add_argument(
        "--api-key",
        default="",
        help="Cursor User API key (else CURSOR_API_KEY env or ~/.config/cursor/api-key).",
    )
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    db_path = args.state_db or default_state_db()
    local = load_local_state(
        db_path,
        include_workspaces=args.local_summary or args.local_only,
    )

    if args.local_only:
        print_local_summary(local)
        return 0

    needs_api = bool(args.unarchive_id or args.apply or not args.from_cache)
    api_key = load_api_key(args.api_key)
    if needs_api and not api_key:
        if sys.stdin.isatty():
            api_key = getpass.getpass("Cursor User API key (hidden): ").strip()
        if not api_key:
            print(
                "Error: Cursor User API key required (set CURSOR_API_KEY, "
                "store in ~/.config/cursor/api-key, or pass --from-cache).",
                file=sys.stderr,
            )
            return 2

    if args.unarchive_id:
        failed = 0
        for aid in args.unarchive_id:
            try:
                api_request("POST", f"/v1/agents/{aid}/unarchive", api_key)
                print(f"unarchived {aid}")
            except RuntimeError as err:
                failed += 1
                print(f"FAILED {aid}: {err}", file=sys.stderr)
        return 1 if failed else 0

    if args.from_cache:
        if not local.db_available:
            print(f"Error: Cursor state.vscdb not found at {db_path}", file=sys.stderr)
            return 2
        agents = [
            {
                "id": bc_id,
                "name": item.get("name"),
                "updatedAt": item.get("updatedAt"),
                "prUrl": item.get("prUrl"),
                "status": "IDLE",
            }
            for bc_id, item in local.cached_agents.items()
            if not item.get("isArchived")
        ]
        project_ids: frozenset[str] = frozenset()
        projects_checked = False
        source_label = f"local Cursor cache ({db_path.name})"
    else:
        agents = list_live_agents(api_key)
        project_ids, projects_checked = list_project_coordinator_ids(api_key)
        source_label = "live Cursor Cloud Agents API (/v1/agents)"

    repo_filter = args.repo.lower() if args.repo else None
    pr_cache: dict[tuple[str, int], str] = {}
    run_fetcher = (
        None
        if args.from_cache
        else (lambda ag: fetch_run_pr_urls(ag, api_key))
    )

    records: list[AuditRecord] = []
    for agent in agents:
        aid = str(agent.get("id") or agent.get("bcId") or "")
        cached = local.cached_agents.get(aid)
        repo_slug = extract_repo_slug(agent, cached)
        if repo_filter and (not repo_slug or repo_slug.lower() != repo_filter):
            continue
        decision, refs = classify_agent(
            agent,
            cached,
            pinned_ids=local.pinned_ids,
            project_ids=project_ids,
            pr_state_fn=lambda slug, num: gh_pr_state(slug, num, pr_cache),
            min_age_days=args.min_age_days,
            include_projects=args.include_projects,
            keep_ids=frozenset(args.keep),
            archive_ids=frozenset(args.archive_id),
            run_pr_fetcher=run_fetcher,
        )
        records.append(
            AuditRecord(
                id=aid,
                name=str(agent.get("name") or (cached or {}).get("name") or "(untitled)"),
                repo=repo_slug,
                status=str(agent.get("status") or "").upper() or "UNKNOWN",
                updated_at=fmt_ts(agent.get("updatedAt") or (cached or {}).get("updatedAt")),
                action=decision.action,
                tier=decision.tier,
                reason=decision.reason,
                pr_refs=[f"{s}#{n}" for s, n in refs],
            )
        )

    records.sort(key=lambda r: (r.updated_at, r.id), reverse=True)
    to_keep = [r for r in records if r.action == "KEEP"]
    to_archive = [r for r in records if r.action == "ARCHIVE"]

    print(f"Source: {source_label}")
    if repo_filter:
        print(f"Repo filter: {args.repo}")
    print(
        f"Cloud agents ({len(records)}): "
        f"KEEP={len(to_keep)}  ARCHIVE={len(to_archive)}  "
        f"projects_checked={projects_checked}  pins_checked={local.db_available}"
    )
    if not local.db_available:
        print(
            "Warning: local state.vscdb unavailable; pinned sessions cannot be verified.",
            file=sys.stderr,
        )
    print()

    print(f"=== KEEP ({len(to_keep)}) ===")
    for r in to_keep:
        print(f"  {r.updated_at} | {r.id} | {r.name}  [{r.tier}: {r.reason}]")

    print(f"\n=== ARCHIVE ({len(to_archive)}) ===")
    for r in to_archive:
        print(f"  {r.updated_at} | {r.id} | {r.name}  [{r.tier}: {r.reason}]")

    print()
    print_local_summary(local)

    if args.json:
        args.json.write_text(
            json.dumps(
                {
                    "source": source_label,
                    "repo_filter": args.repo,
                    "pins_checked": local.db_available,
                    "projects_checked": projects_checked,
                    "keep": [asdict(r) for r in to_keep],
                    "archive": [asdict(r) for r in to_archive],
                    "local": {
                        "db_available": local.db_available,
                        "pinned_count": len(local.pinned_ids),
                        "desktop_active_chats": local.local_active_chats,
                        "desktop_archived_chats": local.local_archived_chats,
                        "disk_kv_composers": local.disk_kv_composers,
                        "workspace_dbs_with_chats": local.workspace_dbs_with_chats,
                        "workspace_chats": local.workspace_chats,
                    },
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )

    if not args.apply:
        print("\nDry run only. Re-run with --apply to archive the ARCHIVE set.")
        return 0

    if not local.db_available and not args.allow_unverified_pins:
        print(
            "\nRefusing --apply: local state.vscdb was unavailable so pinned sessions "
            "could not be verified. Pass --allow-unverified-pins to override.",
            file=sys.stderr,
        )
        return 2

    if not projects_checked and not args.include_projects:
        print(
            "\nRefusing --apply: GET /v1/projects failed so Cursor Project coordinators "
            "could not be verified. Pass --include-projects to override.",
            file=sys.stderr,
        )
        return 2

    if not to_archive:
        print("\nNothing to archive.")
        return 0

    print(f"\nArchiving {len(to_archive)} cloud agents...")
    ok = 0
    failed = 0
    for idx, r in enumerate(to_archive, 1):
        try:
            api_request("POST", f"/v1/agents/{r.id}/archive", api_key)
            ok += 1
            print(f"  [{idx}/{len(to_archive)}] archived {r.id} ({r.name})")
        except RuntimeError as err:
            failed += 1
            print(f"  [{idx}/{len(to_archive)}] FAILED {r.id}: {err}", file=sys.stderr)
        if idx % 20 == 0:
            time.sleep(1.0)

    print(f"\nDone: archived={ok}, failed={failed}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
