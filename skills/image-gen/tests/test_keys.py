#!/usr/bin/env python3
"""Where image-gen finds a key, and in what order."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import common  # noqa: E402

NAMES = ("GOOGLE_API_KEY", "GEMINI_API_KEY")


class KeyOrder(unittest.TestCase):
    def find(self, env: dict[str, str] = {}, saved: dict[str, str] = {}, dotenv: str = "") -> str:
        with tempfile.TemporaryDirectory() as home:
            (Path(home) / ".env").write_text(dotenv)
            with (
                patch.dict(os.environ, {"HOME": home, **env}, clear=True),
                patch.object(common, "keychain_key", saved.get),
                patch.object(Path, "cwd", return_value=Path(home)),
            ):
                return common.get_env_var(NAMES, "https://example.com")

    def test_exported_key_wins(self) -> None:
        self.assertEqual(self.find({"GEMINI_API_KEY": "env"}, {"GOOGLE_API_KEY": "saved"}), "env")

    def test_keychain_comes_before_dotenv(self) -> None:
        self.assertEqual(self.find(saved={"GEMINI_API_KEY": "saved"}, dotenv="GOOGLE_API_KEY=file"), "saved")

    def test_dotenv_still_works(self) -> None:
        self.assertEqual(self.find(dotenv="GOOGLE_API_KEY=file"), "file")

    def test_cloud_session_gets_the_placeholder(self) -> None:
        self.assertEqual(self.find({"CLAUDE_CODE_REMOTE": "true"}), "proxy-managed")

    def test_no_key_anywhere_stops(self) -> None:
        with self.assertRaises(SystemExit), patch("sys.stderr"):
            self.find()


if __name__ == "__main__":
    unittest.main()
