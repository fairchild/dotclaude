#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["torch>=2.15,<2.16", "numpy", "opencv-python-headless>=4.10", "pillow", "pillow-heif"]
# ///
"""Change a photo from a written request, on this Mac (FLUX.2 klein, through mflux).

Mark the part to change and the rest of the photo stays as it was. Without a mark, the whole picture is redrawn.

  edit.py yard.jpg --box 820,410,960,700 --prompt "Remove the trash can. Keep everything else the same." -o out.jpg
  edit.py yard.jpg --prompt "Relight as golden hour, bright and well exposed. Keep everything in place." -o out.jpg

Needs `uv tool install mflux`. The model is about 16 GB and is only fetched with --download.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageFilter

from erase import Box, add_marks, compared, marked, regions
from photo import load, save

MODEL = "flux2-klein-4b"
CACHE = Path(os.environ.get("HF_HUB_CACHE") or Path(os.environ.get("HF_HOME", "~/.cache/huggingface")) / "hub").expanduser()
WEIGHTS = CACHE / "models--black-forest-labs--FLUX.2-klein-4B"
PIXELS = 1_200_000


def model_size(size: tuple[int, int]) -> tuple[int, int]:
    """About 1.2 megapixels at the photo's proportions, in the multiples of 16 the model works in."""
    ratio = min(1.0, (PIXELS / (size[0] * size[1])) ** 0.5)
    return tuple(max(256, round(side * ratio / 16) * 16) for side in size)


def redraw(picture: Image.Image, prompt: str, seed: int, download: bool) -> Image.Image:
    width, height = model_size(picture.size)
    with tempfile.TemporaryDirectory() as folder:
        before, after = Path(folder, "before.png"), Path(folder, "after.png")
        picture.resize((width, height), Image.Resampling.LANCZOS).save(before)
        # Without `-q none`, mflux may pick, and download, another version of the model.
        command = ["mflux-generate-flux2-edit", "--model", MODEL, "-q", "none", "--image-paths", str(before)]
        command += ["--prompt", prompt, "--steps", "4", "--seed", str(seed)]
        command += ["--width", str(width), "--height", str(height), "--output", str(after)]
        env = os.environ | ({} if download else {"HF_HUB_OFFLINE": "1"})
        if subprocess.run(command, env=env, stdout=sys.stderr).returncode or not after.exists():
            sys.exit("mflux didn't finish. Its own message is above.")
        with Image.open(after) as result:
            return result.convert("RGB").resize(picture.size, Image.Resampling.LANCZOS)


def aligned(edited: np.ndarray, original: np.ndarray, keep: np.ndarray) -> np.ndarray:
    """The model shifts and rescales the scene by a few pixels. Undo that, judging by the part that shouldn't change."""
    scale = min(1.0, 1000 / max(original.shape[:2]))
    shrink = lambda image: cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    grey = [cv2.cvtColor(shrink(image), cv2.COLOR_RGB2GRAY) for image in (original, edited)]
    warp = np.eye(2, 3, dtype=np.float32)
    stop = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6)
    try:
        _, warp = cv2.findTransformECC(*grey, warp, cv2.MOTION_AFFINE, stop, shrink(keep.astype("uint8") * 255), 5)
    except cv2.error:
        return edited
    if np.abs(warp[:, :2] - np.eye(2)).max() > 0.05:
        return edited
    warp[:, 2] /= scale
    size = (original.shape[1], original.shape[0])
    return cv2.warpAffine(edited, warp, size, flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)


def color_matched(edited: np.ndarray, original: np.ndarray, keep: np.ndarray, reach: float) -> np.ndarray:
    """Undo the overall change in contrast and color, then the local difference left around the marked area."""
    channels = [np.polyval(np.polyfit(edited[keep, c], original[keep, c], 1), edited[..., c].astype("float32")) for c in range(3)]
    edited = np.stack(channels, axis=-1).astype("float32")
    weight = keep.astype("float32")[..., None]
    blur = lambda image: cv2.GaussianBlur(image, (0, 0), reach).reshape(*keep.shape, -1)
    difference = (original.astype("float32") - edited) * weight
    return (edited + blur(difference) / np.maximum(blur(weight), 1e-3)).clip(0, 255).astype("uint8")


def paste_back(edited: Image.Image, original: Image.Image, mask: Image.Image) -> Image.Image:
    """The original, with only the marked area taken from the edited picture."""
    keep = np.asarray(mask.filter(ImageFilter.MaxFilter(9))) == 0
    before, after = np.asarray(original), np.asarray(edited)
    if keep.mean() > 0.1:
        after = aligned(after, before, keep)
        x0, y0, x1, y1 = mask.getbbox()
        after = color_matched(after, before, keep, max(8.0, min(x1 - x0, y1 - y0) / 4))
    soft = mask.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2))
    return Image.composite(Image.fromarray(after), original, soft)


def surroundings(box: Box, size: tuple[int, int]) -> Box:
    x0, y0, x1, y1 = box
    margin = max(256, x1 - x0, y1 - y0)
    return max(0, x0 - margin), max(0, y0 - margin), min(size[0], x1 + margin), min(size[1], y1 + margin)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("photo", type=Path)
    parser.add_argument("--prompt", required=True, help="what to change, and what to keep the same")
    add_marks(parser)
    parser.add_argument("--output", "-o", type=Path, help="default: <photo>-edited.png beside the original")
    parser.add_argument("--compare", type=Path, help="also write before and after side by side")
    parser.add_argument("--seed", type=int, default=7, help="another number gives another attempt (default: %(default)s)")
    parser.add_argument("--keep-metadata", action="store_true", help="keep EXIF, including where the photo was taken")
    parser.add_argument("--download", action="store_true", help="fetch the model if missing (about 16 GB)")
    args = parser.parse_args()
    if not shutil.which("mflux-generate-flux2-edit"):
        sys.exit("mflux isn't on this machine. It runs on Apple silicon: uv tool install mflux")
    if not args.download and not any(WEIGHTS.glob("snapshots/*/*")):
        sys.exit("FLUX.2 klein isn't on this Mac. Add --download to fetch it (about 16 GB).")

    source = load(args.photo)
    photo = source.convert("RGB")
    if args.box or args.polygon or args.mask:
        mask, result = marked(photo.size, args.box + args.polygon, args.mask), photo.copy()
        for area in regions(mask):
            crop = surroundings(area, photo.size)
            hole = Image.new("L", photo.size)
            hole.paste(mask.crop(area), area[:2])
            before = result.crop(crop)
            result.paste(paste_back(redraw(before, args.prompt, args.seed, args.download), before, hole.crop(crop)), crop[:2])
    else:
        mask, result = Image.new("L", photo.size, 255), redraw(photo, args.prompt, args.seed, args.download)
    if args.compare:
        save(compared(source, mask, result), args.compare, args.photo, source)
    if source.mode == "RGBA":
        result.putalpha(source.getchannel("A"))
    save(result, args.output or args.photo.with_name(f"{args.photo.stem}-edited.png"), args.photo, source, args.keep_metadata)


if __name__ == "__main__":
    main()
