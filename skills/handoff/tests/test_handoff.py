import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


HELPER = Path(__file__).resolve().parents[1] / "scripts" / "handoff.py"
SESSION = "11111111-2222-4333-8444-555555555555"


class HandoffTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.home = self.root / "home"
        self.home.mkdir()
        self.projects = self.home / ".claude" / "projects"
        self.projects.mkdir(parents=True)
        self.other_profile = self.home / ".claude-second"
        self.other_profile.mkdir()
        (self.other_profile / "projects").symlink_to(self.projects, target_is_directory=True)
        self.env = {
            **os.environ, "HOME": str(self.home), "CLAUDE_CONFIG_DIR": str(self.other_profile),
            "GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
            "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
        }
        for variable in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"):
            self.env.pop(variable, None)
        self.git("init", "-q")
        self.git("-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Fixture")

    def git(self, *args):
        return subprocess.run(
            ["git", *args], env=self.env, cwd=self.repo, capture_output=True, text=True, check=True
        ).stdout

    def run_helper(self, *args, note=None, cwd=None, check=True):
        return subprocess.run(
            [sys.executable, str(HELPER), *args], cwd=cwd or self.repo, env=self.env,
            input=note, capture_output=True, text=True, check=check
        )

    def write_transcript(self, cwd):
        project = self.projects / "fixture"
        project.mkdir()
        transcript = project / f"{SESSION}.jsonl"
        messages = [
            {"type": "user", "message": {"role": "user", "content": "Keep the original wire format."}},
            {"type": "system", "subtype": "compact_boundary"},
            {"type": "user", "message": {"role": "user", "content": "Finish the parser and run its tests."}},
            {"type": "assistant", "isApiErrorMessage": True,
             "message": {"role": "assistant", "content": "Usage limit reached"}},
        ]
        with transcript.open("w") as output:
            for entry in messages:
                output.write(json.dumps({**entry, "cwd": str(cwd), "sessionId": SESSION}) + "\n")
            output.write('{"type":')

    def test_receiver_recovers_open_session_without_checkpoint(self):
        self.write_transcript(self.repo)
        (self.repo / "unfinished.md").write_text("This change exists only in the source worktree.")
        status = json.loads(self.run_helper("status").stdout)
        self.assertIsNone(status["checkpoint_path"])
        self.assertEqual(status["live"]["status"], ["?? unfinished.md"])

        history = json.loads(self.run_helper("history", SESSION, "--limit", "1").stdout)
        self.assertEqual(history["excerpts"][0]["text"], "Finish the parser and run its tests.")
        earlier = json.loads(self.run_helper("history", SESSION, "--query", "wire format").stdout)
        self.assertEqual(earlier["excerpts"][0]["line"], 1)
        self.assertFalse((self.repo / ".git/handoff").exists())

    def test_save_replaces_note_and_reports_changed_status(self):
        result = self.run_helper("save", "--session", SESSION, note="Next step: run the tests.")
        checkpoint = Path(result.stdout.strip())
        after_save = json.loads(self.run_helper("status").stdout)
        self.assertEqual(after_save["checkpoint"]["source_session"], SESSION)
        self.assertEqual(after_save["changed_fields"], [])
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertEqual(checkpoint.stat().st_mode & 0o777, 0o600)

        self.run_helper("save", "--session", SESSION, note="Next step: review the diff.")
        self.assertNotIn("run the tests", checkpoint.read_text())
        self.assertIn("review the diff", checkpoint.read_text())
        (self.repo / "new-file").touch()
        changed = json.loads(self.run_helper("status").stdout)
        self.assertEqual(changed["changed_fields"], ["status"])
        self.git("-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Moved head")
        changed = json.loads(self.run_helper("status").stdout)
        self.assertEqual(changed["changed_fields"], ["head", "status"])

    def test_linked_worktree_has_its_own_checkpoint(self):
        secondary = self.root / "secondary"
        self.git("worktree", "add", "-qb", "topic", str(secondary))
        primary = self.run_helper("save", "--session", SESSION, note="Primary").stdout.strip()
        self.assertIsNone(json.loads(self.run_helper("status", cwd=secondary).stdout)["checkpoint_path"])
        other = self.run_helper("save", "--session", SESSION, cwd=secondary, note="Secondary").stdout.strip()
        self.assertNotEqual(primary, other)
        self.assertIn("Primary", Path(primary).read_text())

    def test_missing_or_unrelated_transcript_leaves_no_excerpt(self):
        missing = self.run_helper("history", SESSION, check=False)
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("No local transcript", missing.stderr)
        nested = self.repo / "other"
        self.git("init", "-q", str(nested))
        self.write_transcript(nested)
        mismatch = self.run_helper("history", SESSION, check=False)
        self.assertNotEqual(mismatch.returncode, 0)
        self.assertIn("current Git worktree", mismatch.stderr)
        self.assertEqual(mismatch.stdout, "")


if __name__ == "__main__":
    unittest.main()
