"""Shared rules for dotclaude's doctor and the dotagents commands."""

from __future__ import annotations

import os
import subprocess
import tomllib
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class SkillLink:
    link: Path
    target: Path
    optional: bool

    @property
    def expected(self) -> str:
        return os.path.relpath(self.target, self.link.parent)

    @property
    def state(self) -> str:
        """An optional link is unavailable only when neither entry exists."""
        linked = self.link.is_symlink()
        if not linked and self.link.exists():
            return "conflict"
        if self.target.is_symlink():
            destination = self.target.parent / self.target.readlink()
            if os.path.abspath(destination) == os.path.abspath(self.link):
                return "cycle"
        if not self.target.exists():
            if self.target.is_symlink() or linked:
                return "dangling"
            return "unavailable" if self.optional else "missing target"
        if not (self.target / "SKILL.md").is_file():
            return "invalid target"
        if not linked:
            return "missing"
        if not self.link.exists() or not self.link.samefile(self.target):
            return "wrong"
        return "ok"


def private_source(source: Path) -> bool:
    """Only excuse a missing outbound source when Git confirms it is ignored."""
    if source.exists():
        return False
    try:
        result = subprocess.run(
            ["git", "-C", str(source.parent.parent), "check-ignore", "-q", f"skills/{source.name}"],
            capture_output=True,
        )
    except OSError:
        return False
    return result.returncode == 0


@dataclass
class Manifest:
    ecosystem: dict[str, str]
    link_to_claude: dict[str, bool]
    share_to_agents: dict[str, bool]

    @classmethod
    def load(cls, path: Path) -> Manifest:
        raw = tomllib.loads(path.read_text(encoding="utf-8"))
        manifest = cls(
            ecosystem={k: v for k, v in raw.get("ecosystem", {}).items() if isinstance(v, str)},
            link_to_claude={k: v for k, v in raw.get("link-to-claude", {}).items() if v is True},
            share_to_agents={k: v for k, v in raw.get("share-to-agents", {}).items() if v is True},
        )
        # One name cannot be linked in both directions.
        overlap = (set(manifest.ecosystem) | set(manifest.link_to_claude)) & set(manifest.share_to_agents)
        if overlap:
            raise ValueError(f"Skills in both directions: {', '.join(sorted(overlap))}")
        return manifest

    def links(self, claude: Path, agents: Path) -> list[SkillLink]:
        links = [
            SkillLink(claude / name, agents / name, optional=name not in self.ecosystem)
            for name in self.link_to_claude
        ]
        for name in self.share_to_agents:
            source = claude / name
            links.append(SkillLink(agents / name, source, optional=private_source(source)))
        return links
