#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["rembg[cpu]>=2.0.98,<3", "pillow", "pillow-heif"]
# ///
"""Cut the main subject out of a photo, leaving a transparent background, on this machine (rembg).

  cutout.py mug.jpg --output mug.png
  cutout.py mug.jpg --output mug.png --on '#7a7a7a' --check check.png

If the edges are poor or the subject is partly see-through, try --model birefnet-general (about 1 GB, slower).
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image
from rembg import new_session, remove
from rembg.sessions import sessions_class

from photo import load, save


# rembg also offers hosted models, which would send the photo away, and custom ones that need a file.
MODELS = {kind.name() for kind in sessions_class} - {"withoutbg", "atlascloud", "sam", "u2net_custom", "dis_custom", "ben_custom"}


def is_here(model: str) -> bool:
    session = next(kind for kind in sessions_class if kind.name() == model)
    folder, legacy = Path(session.model_dir()), Path(session.legacy_home())
    return any(folder.glob("*.onnx")) or (legacy / f"{model}.onnx").exists()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("photo", type=Path)
    parser.add_argument("--output", "-o", type=Path, help="a .png or .webp; default: <photo>-cutout.png")
    parser.add_argument("--model", default="isnet-general-use", choices=sorted(MODELS), metavar="NAME", help="a rembg model that runs locally (default: %(default)s)")
    parser.add_argument("--download", action="store_true", help="fetch the model if missing (170 MB for the default)")
    parser.add_argument("--check", type=Path, help="also write the cutout on a flat color, to look at its edges")
    parser.add_argument("--on", default="#c400a0", help="the color --check uses (default: %(default)s)")
    args = parser.parse_args()

    output = args.output or args.photo.with_name(f"{args.photo.stem}-cutout.png")
    if output.suffix.lower() not in {".png", ".webp"}:
        parser.error("a cutout needs a .png or .webp output, which can be transparent")
    if not args.download and not is_here(args.model):
        parser.exit(1, f"{args.model} isn't on this machine. Add --download to fetch it.\n")
    source = load(args.photo)
    cut = remove(source.convert("RGB"), session=new_session(args.model), post_process_mask=False)
    if args.check:
        flat = Image.new("RGBA", cut.size, args.on)
        flat.alpha_composite(cut)
        save(flat.convert("RGB"), args.check, args.photo, source)
    save(cut, output, args.photo, source)


if __name__ == "__main__":
    main()
