"""Unit tests for skills/tidyup/scripts/cursor_sessions.py."""

from __future__ import annotations

import importlib.util
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent.parent / "scripts/cursor_sessions.py"
SPEC = importlib.util.spec_from_file_location("cursor_sessions", SCRIPT)
assert SPEC and SPEC.loader
cs = importlib.util.module_from_spec(SPEC)
sys.modules["cursor_sessions"] = cs
SPEC.loader.exec_module(cs)


def make_state_db(
    root: Path,
    *,
    pinned: list[str] | None = None,
    cached_agents: list[dict] | None = None,
    composers: list[tuple[str, int, int]] | None = None,
    disk_kv_keys: list[str] | None = None,
    workspace_chats: dict[str, int] | None = None,
) -> Path:
    db_path = root / "globalStorage" / "state.vscdb"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.execute("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)")
    conn.execute(
        "CREATE TABLE composerHeaders ("
        "composerId TEXT PRIMARY KEY, isArchived INTEGER, isSubagent INTEGER)"
    )
    conn.execute("CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT)")

    if pinned is not None:
        conn.execute(
            "INSERT INTO ItemTable VALUES (?, ?)",
            ("cloudAgentRepository.serverPinnedBcIds.user_1", json.dumps(pinned)),
        )
    if cached_agents is not None:
        conn.execute(
            "INSERT INTO ItemTable VALUES (?, ?)",
            ("cloudAgentRepository.agents.user_1", json.dumps(cached_agents)),
        )
    for cid, is_archived, is_subagent in composers or []:
        conn.execute(
            "INSERT INTO composerHeaders VALUES (?, ?, ?)",
            (cid, is_archived, is_subagent),
        )
    for key in disk_kv_keys or []:
        conn.execute("INSERT INTO cursorDiskKV VALUES (?, ?)", (key, "{}"))
    conn.commit()
    conn.close()

    for ws_id, count in (workspace_chats or {}).items():
        ws_db = root / "workspaceStorage" / ws_id / "state.vscdb"
        ws_db.parent.mkdir(parents=True, exist_ok=True)
        wconn = sqlite3.connect(ws_db)
        wconn.execute("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)")
        wconn.execute(
            "INSERT INTO ItemTable VALUES (?, ?)",
            (
                "composer.composerData",
                json.dumps({"allComposers": [{"id": f"c{i}"} for i in range(count)]}),
            ),
        )
        wconn.commit()
        wconn.close()

    return db_path


class LoadLocalStateTests(unittest.TestCase):
    def test_reads_pins_cache_and_local_counts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = make_state_db(
                Path(tmp),
                pinned=["bc-pin-1"],
                cached_agents=[{"bcId": "bc-1", "name": "Cached", "prStatus": "OPEN"}],
                composers=[
                    ("c1", 0, 0),
                    ("c2", 1, 0),
                    ("sub1", 0, 1),
                ],
                disk_kv_keys=["composerData:c1", "composerData:c2", "other:x"],
                workspace_chats={"wsA": 3, "wsB": 2},
            )
            state = cs.load_local_state(db, include_workspaces=True)
            self.assertTrue(state.db_available)
            self.assertEqual(state.pinned_ids, frozenset({"bc-pin-1"}))
            self.assertIn("bc-1", state.cached_agents)
            self.assertEqual(state.local_active_chats, 1)
            self.assertEqual(state.local_archived_chats, 1)
            self.assertEqual(state.disk_kv_composers, 2)
            self.assertEqual(state.workspace_dbs_with_chats, 2)
            self.assertEqual(state.workspace_chats, 5)

    def test_missing_db_marks_unavailable(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state = cs.load_local_state(Path(tmp) / "missing.vscdb")
            self.assertFalse(state.db_available)
            self.assertEqual(state.pinned_ids, frozenset())


class ClassifyAgentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.now = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)

    def iso_days_ago(self, days: float) -> str:
        return (self.now - timedelta(days=days)).isoformat().replace("+00:00", "Z")

    def test_protects_active_pinned_and_project(self) -> None:
        noop_pr = lambda _s, _n: "MERGED"

        d_active, _ = cs.classify_agent(
            {"id": "bc-a", "status": "ACTIVE", "updatedAt": self.iso_days_ago(30)},
            None,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=noop_pr,
            now=self.now,
        )
        self.assertEqual((d_active.action, d_active.tier), ("KEEP", "active"))

        d_pin, _ = cs.classify_agent(
            {"id": "bc-p", "status": "IDLE", "updatedAt": self.iso_days_ago(90)},
            None,
            pinned_ids=frozenset({"bc-p"}),
            project_ids=frozenset(),
            pr_state_fn=noop_pr,
            now=self.now,
        )
        self.assertEqual((d_pin.action, d_pin.tier), ("KEEP", "pinned"))

        d_proj, _ = cs.classify_agent(
            {"id": "bc-proj", "status": "IDLE", "updatedAt": self.iso_days_ago(90)},
            None,
            pinned_ids=frozenset(),
            project_ids=frozenset({"bc-proj"}),
            pr_state_fn=noop_pr,
            now=self.now,
        )
        self.assertEqual((d_proj.action, d_proj.tier), ("KEEP", "project"))

        d_proj_override, _ = cs.classify_agent(
            {"id": "bc-proj", "status": "IDLE", "updatedAt": self.iso_days_ago(90)},
            None,
            pinned_ids=frozenset(),
            project_ids=frozenset({"bc-proj"}),
            pr_state_fn=noop_pr,
            include_projects=True,
            now=self.now,
        )
        self.assertEqual((d_proj_override.action, d_proj_override.tier), ("ARCHIVE", "idle"))

    def test_live_pr_beats_stale_cache_and_unknown_keeps(self) -> None:
        agent = {
            "id": "bc-pr",
            "status": "IDLE",
            "updatedAt": self.iso_days_ago(1),
            "prUrl": "https://github.com/acme/app/pull/42",
        }
        stale_cache = {"bcId": "bc-pr", "prStatus": "OPEN"}

        d_merged, refs = cs.classify_agent(
            agent,
            stale_cache,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=lambda _s, _n: "MERGED",
            now=self.now,
        )
        self.assertEqual((d_merged.action, d_merged.tier), ("ARCHIVE", "pr-done"))
        self.assertEqual(refs, [("acme/app", 42)])

        d_open, _ = cs.classify_agent(
            agent,
            stale_cache,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=lambda _s, _n: "OPEN",
            now=self.now,
        )
        self.assertEqual((d_open.action, d_open.tier), ("KEEP", "open-pr"))

        d_err, _ = cs.classify_agent(
            agent,
            stale_cache,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=lambda _s, _n: "UNKNOWN",
            now=self.now,
        )
        self.assertEqual((d_err.action, d_err.tier), ("KEEP", "pr-unverified"))

    def test_idle_cutoff_defaults_to_fourteen_days(self) -> None:
        d_recent, _ = cs.classify_agent(
            {"id": "bc-r", "status": "IDLE", "updatedAt": self.iso_days_ago(13.5)},
            None,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=lambda _s, _n: "NOT_PR",
            now=self.now,
        )
        self.assertEqual((d_recent.action, d_recent.tier), ("KEEP", "recent"))

        d_idle, _ = cs.classify_agent(
            {"id": "bc-i", "status": "IDLE", "updatedAt": self.iso_days_ago(14.1)},
            None,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=lambda _s, _n: "NOT_PR",
            now=self.now,
        )
        self.assertEqual((d_idle.action, d_idle.tier), ("ARCHIVE", "idle"))


    def test_run_fetch_failure_keeps_agent_as_pr_unverified(self) -> None:
        d, _ = cs.classify_agent(
            {
                "id": "bc-run-fail",
                "status": "IDLE",
                "updatedAt": self.iso_days_ago(45),
                "latestRunId": "run-1",
            },
            None,
            pinned_ids=frozenset(),
            project_ids=frozenset(),
            pr_state_fn=lambda _s, _n: "NOT_PR",
            run_pr_fetcher=lambda _ag: None,
            now=self.now,
        )
        self.assertEqual((d.action, d.tier), ("KEEP", "pr-unverified"))

    def test_missing_gh_binary_returns_unknown(self) -> None:
        cache: dict[tuple[str, int], str] = {}
        with mock.patch.object(cs.subprocess, "run", side_effect=FileNotFoundError):
            self.assertEqual(cs.gh_pr_state("acme/app", 7, cache), "UNKNOWN")
        self.assertEqual(cache[("acme/app", 7)], "UNKNOWN")


class ApiKeyAndGuardrailTests(unittest.TestCase):
    def test_api_key_precedence_and_file_formats(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            key_file = Path(tmp) / "api-key"
            key_file.write_text("# comment\nCURSOR_API_KEY='from-file'\n", encoding="utf-8")
            with mock.patch.dict(os.environ, {}, clear=True):
                self.assertEqual(cs.load_api_key("", key_file=key_file), "from-file")
                self.assertEqual(cs.load_api_key("from-cli", key_file=key_file), "from-cli")
            with mock.patch.dict(os.environ, {"CURSOR_API_KEY": "from-env"}, clear=True):
                self.assertEqual(cs.load_api_key("", key_file=key_file), "from-env")

    def test_refuses_apply_when_pins_cannot_be_verified(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            missing_db = Path(tmp) / "nope.vscdb"
            with (
                mock.patch.object(
                    cs,
                    "list_live_agents",
                    return_value=[
                        {
                            "id": "bc-old",
                            "name": "Old run",
                            "status": "IDLE",
                            "updatedAt": "2025-01-01T00:00:00Z",
                        }
                    ],
                ),
                mock.patch.object(
                    cs, "list_project_coordinator_ids", return_value=(frozenset(), True)
                ),
                mock.patch.object(cs, "api_request") as mock_api,
            ):
                rc = cs.main(
                    ["--apply", "--api-key", "test-key", "--state-db", str(missing_db)]
                )
            self.assertEqual(rc, 2)
            mock_api.assert_not_called()

    def test_refuses_apply_when_projects_cannot_be_verified(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = make_state_db(Path(tmp), pinned=[])
            with (
                mock.patch.object(
                    cs,
                    "list_live_agents",
                    return_value=[
                        {
                            "id": "bc-old",
                            "name": "Project or old run",
                            "status": "IDLE",
                            "updatedAt": "2025-01-01T00:00:00Z",
                        }
                    ],
                ),
                mock.patch.object(
                    cs, "list_project_coordinator_ids", return_value=(frozenset(), False)
                ),
                mock.patch.object(cs, "api_request") as mock_api,
            ):
                rc = cs.main(
                    ["--apply", "--api-key", "test-key", "--state-db", str(db)]
                )
            self.assertEqual(rc, 2)
            mock_api.assert_not_called()

    def test_repo_filter_and_json_output(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = make_state_db(Path(tmp), pinned=["bc-keep"])
            out_json = Path(tmp) / "out.json"
            agents = [
                {
                    "id": "bc-keep",
                    "name": "Pinned in acme/app",
                    "status": "IDLE",
                    "updatedAt": "2025-01-01T00:00:00Z",
                    "repos": [{"url": "https://github.com/acme/app"}],
                },
                {
                    "id": "bc-other",
                    "name": "Other repo",
                    "status": "IDLE",
                    "updatedAt": "2025-01-01T00:00:00Z",
                    "repos": [{"url": "https://github.com/acme/other"}],
                },
            ]
            with (
                mock.patch.object(cs, "list_live_agents", return_value=agents),
                mock.patch.object(
                    cs, "list_project_coordinator_ids", return_value=(frozenset(), True)
                ),
            ):
                rc = cs.main(
                    [
                        "--api-key",
                        "test-key",
                        "--state-db",
                        str(db),
                        "--repo",
                        "acme/app",
                        "--json",
                        str(out_json),
                    ]
                )
            self.assertEqual(rc, 0)
            payload = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual([r["id"] for r in payload["keep"]], ["bc-keep"])
            self.assertEqual(payload["archive"], [])


if __name__ == "__main__":
    unittest.main()
