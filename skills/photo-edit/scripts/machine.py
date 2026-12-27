#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""List the image tools and models on this machine. Reads only; installs, starts and downloads nothing.

  machine.py           # this machine, checked now
  machine.py --save    # and keep the list, so sessions here know what this machine had
  machine.py --all     # every saved list, with the date each was checked

Lists are kept in ~/.config/photo-edit/machines, outside any repository. To let another machine
know about this one, copy the file it saved into the same folder there.
"""

from __future__ import annotations

import argparse
import os
import platform
import re
import shutil
import socket
import subprocess
from datetime import date
from pathlib import Path

HOME = Path.home()
SAVED = HOME / ".config/photo-edit/machines"
COMMANDS = ("uv", "magick", "sips", "exiftool", "vips", "ffmpeg", "rembg", "realesrgan-ncnn-vulkan", "mflux-generate", "ollama", "lms")
APPS = ("ComfyUI", "Draw Things", "DiffusionBee", "Upscayl", "LM Studio", "Ollama", "Pixelmator Pro", "Affinity Photo 2", "Adobe Photoshop")
MODEL_FOLDERS = (
    Path(os.environ.get("PHOTO_EDIT_MODELS", "~/.cache/photo-edit")).expanduser(),
    HOME / ".rembg/models",
    HOME / ".u2net",
    Path(os.environ.get("HF_HOME", "~/.cache/huggingface")).expanduser() / "hub",
    HOME / ".cache/torch/hub/checkpoints",
    HOME / "Library/Caches/mflux",
    HOME / "Library/Containers/com.liuliu.draw-things/Data/Documents/Models",
    HOME / "ComfyUI/models",
    HOME / "Documents/ComfyUI/models",
    HOME / "code/ComfyUI/models",
    HOME / ".lmstudio/models",
    HOME / "models",
)
SERVERS = {"ComfyUI": 8188, "Ollama": 11434, "LM Studio": 1234}
SMALLEST_MODEL = 20_000_000


def output(*command: str) -> str:
    try:
        return subprocess.run(command, capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def machine_name() -> str:
    return socket.gethostname().split(".")[0].lower()


def installed(command: str) -> bool:
    """A mise shim exists for tools that were never installed, so ask mise about those."""
    path = shutil.which(command)
    if path and "/mise/shims/" in path:
        return bool(output("mise", "which", command))
    return bool(path)


def gpu_cores() -> str:
    found = re.search(r'"gpu-core-count" = (\d+)', output("ioreg", "-rc", "AGXAccelerator", "-d", "1"))
    return f", {found[1]} GPU cores" if found else ""


def hardware() -> str:
    if platform.system() == "Darwin":
        chip = (output("sysctl", "-n", "machdep.cpu.brand_string") or "chip unknown") + gpu_cores()
        memory = int(output("sysctl", "-n", "hw.memsize") or 0)
        system = f"macOS {platform.mac_ver()[0]}"
    else:
        chip = platform.machine()
        memory = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
        system = platform.system()
        if gpu := output("nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"):
            chip += f", {gpu}"
    free = shutil.disk_usage(HOME).free
    ram = f"{memory / 2**30:.0f} GB memory" if memory else "memory unknown"
    return f"{chip}, {ram}, {free / 1e9:.0f} GB disk free, {system}"


def size(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    seen = {file.resolve() for file in path.rglob("*") if file.is_file()}
    return sum(file.stat().st_size for file in seen)


def models(folder: Path) -> list[str]:
    try:
        found = [(entry.name, size(entry)) for entry in sorted(folder.iterdir()) if not entry.name.startswith(".") and entry.name != "blobs"]
    except OSError:
        return []
    return [f"{name.removeprefix('models--').replace('--', '/')} ({n / 1e9:.1f} GB)" for name, n in found if n > SMALLEST_MODEL]


def answers(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(0.3)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def report() -> str:
    lines = [f"# {machine_name()}", "", f"Checked {date.today()}. {hardware()}.", ""]
    tools = [name for name in COMMANDS if installed(name)]
    apps = [app for app in APPS if any((root / f"{app}.app").exists() for root in (Path("/Applications"), HOME / "Applications"))]
    running = [f"{name} on port {port}" for name, port in SERVERS.items() if answers(port)]
    lines += [f"- Commands: {', '.join(tools) or 'none found'}", f"- Apps: {', '.join(apps) or 'none found'}"]
    lines += [f"- Running now: {', '.join(running) or 'nothing on the usual ports'}"]
    for folder in dict.fromkeys(MODEL_FOLDERS):
        if found := models(folder):
            lines.append(f"- Models in {str(folder).replace(str(HOME), '~')}: {', '.join(found)}")
    if tags := [line.split()[0] for line in output("ollama", "list").splitlines()[1:] if line.split()]:
        lines.append(f"- Ollama models: {', '.join(tags)}")
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--save", action="store_true", help="keep this machine's list")
    choice.add_argument("--all", action="store_true", help="print every saved list")
    args = parser.parse_args()
    if args.all:
        print("\n".join(path.read_text() for path in sorted(SAVED.glob("*.md"))) or f"Nothing saved in {SAVED} yet.")
        return
    text = report()
    print(text)
    if args.save:
        SAVED.mkdir(parents=True, exist_ok=True)
        path = SAVED / f"{machine_name()}.md"
        path.write_text(text)
        print(f"Saved {path}")


if __name__ == "__main__":
    main()
