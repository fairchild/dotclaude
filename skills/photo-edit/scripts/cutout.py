#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["rembg[cpu]>=2.0.98,<3", "pillow", "pillow-heif"]
# ///
"""Cut the main subject out of a photo, leaving a transparent background, on this machine (rembg).

  cutout.py mug.jpg --output mug.png
  cutout.py mug.jpg --output mug.png --on '#7a7a7a' --check check.png

The first run with a model downloads it (about 170 MB for the default).
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image
from rembg import new_session, remove

from photo import load, save


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("photo", type=Path)
    parser.add_argument("--output", "-o", type=Path, help="a .png or .webp; default: <photo>-cutout.png")
    parser.add_argument("--model", default="isnet-general-use", help="any rembg model name (default: %(default)s)")
    parser.add_argument("--check", type=Path, help="also write the cutout on a flat color, to look at its edges")
    parser.add_argument("--on", default="#c400a0", help="the color --check uses (default: %(default)s)")
    args = parser.parse_args()

    source = load(args.photo)
    cut = remove(source.convert("RGB"), session=new_session(args.model), post_process_mask=False)
    if args.check:
        flat = Image.new("RGBA", cut.size, args.on)
        flat.alpha_composite(cut)
        save(flat.convert("RGB"), args.check, args.photo, source)
    save(cut, args.output or args.photo.with_name(f"{args.photo.stem}-cutout.png"), args.photo, source)


if __name__ == "__main__":
    main()
