#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["torch>=2.15,<2.16", "numpy", "pillow", "pillow-heif"]
# ///
"""Erase things from a photo and fill in what was behind them, on this machine (LaMa).

Mark what to erase with any mix of --box, --polygon and --mask, in pixels of the upright photo.
Look before erasing: --preview draws the marked area on a copy and needs no model.

  erase.py beach.jpg --box 820,410,960,700 --preview marked.jpg
  erase.py beach.jpg --box 820,410,960,700 --output clean.jpg --compare compare.jpg
"""

# PyTorch stays on 2.15: later releases removed the loader this model file needs.

from __future__ import annotations

import argparse
from collections.abc import Callable
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageChops, ImageDraw, ImageFilter

from photo import Weights, load, save

LAMA = Weights(
    "big-lama.pt",
    "https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt",
    "344c77bbcb158f17dd143070d1e789f38a66c04202311ae3a258ef66667a9ea9",
    196,
)
LONGEST_SIDE = 1536
Box = tuple[int, int, int, int]
Fill = Callable[[Image.Image, Image.Image], Image.Image]


def numbers(text: str) -> list[int]:
    return [int(part) for part in text.replace(",", " ").split()]


def box(text: str) -> list[tuple[int, int]]:
    values = numbers(text)
    if len(values) != 4 or values[0] >= values[2] or values[1] >= values[3]:
        raise argparse.ArgumentTypeError("a box is left,top,right,bottom")
    x0, y0, x1, y1 = values
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def polygon(text: str) -> list[tuple[int, int]]:
    values = numbers(text)
    if len(values) < 6 or len(values) % 2:
        raise argparse.ArgumentTypeError("a polygon is at least three x,y points, in quotes")
    return list(zip(values[::2], values[1::2]))


def add_marks(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--box", type=box, action="append", default=[], metavar="L,T,R,B")
    parser.add_argument("--polygon", type=polygon, action="append", default=[], metavar="'X,Y X,Y X,Y'")
    parser.add_argument("--mask", type=Path, help="picture the size of the upright photo, white where to change")


def marked(size: tuple[int, int], shapes: list[list[tuple[int, int]]], painted: Path | None) -> Image.Image:
    mask = Image.new("L", size)
    if painted:
        with Image.open(painted) as image:
            if image.size != size:
                raise SystemExit(f"The mask is {image.size} but the upright photo is {size}.")
            mask = image.convert("L").point(lambda v: 255 if v > 40 else 0)
    draw = ImageDraw.Draw(mask)
    for shape in shapes:
        draw.polygon(shape, fill=255)
    if not mask.getbbox():
        raise SystemExit("Nothing in the photo is marked. Use --box, --polygon or --mask.")
    return mask


def lama(weights: Path) -> Fill:
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    model = torch.jit.load(weights, map_location=device).eval()

    def fill(crop: Image.Image, hole: Image.Image) -> Image.Image:
        w, h = crop.size
        pad = ((0, -h % 8), (0, -w % 8))
        pixels = np.pad(np.asarray(crop), (*pad, (0, 0)), "symmetric")
        gap = np.pad(np.asarray(hole) > 0, pad, "symmetric").astype("float32")
        with torch.inference_mode():
            out = model(
                torch.from_numpy(pixels).permute(2, 0, 1)[None].float().to(device) / 255,
                torch.from_numpy(gap)[None, None].to(device),
            )
        filled = (out[0].permute(1, 2, 0).cpu().numpy().clip(0, 1) * 255).round().astype("uint8")
        return Image.fromarray(filled[:h, :w])

    return fill


def regions(mask: Image.Image) -> list[Box]:
    """Boxes around separate marked areas, joining ones that sit close together."""
    scale = max(1, max(mask.size) // 256)
    small = mask.resize((-(-mask.width // scale), -(-mask.height // scale)), Image.Resampling.BOX)
    todo = np.array(small.point(lambda v: 255 if v else 0).filter(ImageFilter.MaxFilter(9))) > 0
    boxes: list[Box] = []
    while todo.any():
        y, x = map(int, np.argwhere(todo)[0])
        todo[y, x] = False
        stack, xs, ys = [(x, y)], [x], [y]
        while stack:
            x, y = stack.pop()
            for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if 0 <= nx < todo.shape[1] and 0 <= ny < todo.shape[0] and todo[ny, nx]:
                    todo[ny, nx] = False
                    stack.append((nx, ny))
                    xs.append(nx)
                    ys.append(ny)
        area = (min(xs) * scale, min(ys) * scale, (max(xs) + 1) * scale, (max(ys) + 1) * scale)
        only = Image.new("L", mask.size)
        only.paste(mask.crop(area), area[:2])
        if tight := only.getbbox():
            boxes.append(tight)
    return boxes


def erase(photo: Image.Image, mask: Image.Image, fill: Fill) -> tuple[Image.Image, Image.Image]:
    """The filled photo, and the slightly grown area that changed. Pixels outside it are untouched."""
    grow = max(3, max(photo.size) // 800) | 1
    mask = mask.filter(ImageFilter.MaxFilter(grow))
    result, changed = photo.copy(), Image.new("L", photo.size)
    for x0, y0, x1, y1 in regions(mask):
        margin = max(192, x1 - x0, y1 - y0)
        area = (max(0, x0 - margin), max(0, y0 - margin), min(photo.width, x1 + margin), min(photo.height, y1 + margin))
        crop, hole = result.crop(area), mask.crop(area)
        ratio = min(1.0, LONGEST_SIDE / max(crop.size))
        size = (max(8, round(crop.width * ratio)), max(8, round(crop.height * ratio)))
        small_hole = hole.resize(size, Image.Resampling.BILINEAR).point(lambda v: 255 if v else 0)
        guess = fill(crop.resize(size, Image.Resampling.LANCZOS), small_hole).resize(crop.size, Image.Resampling.LANCZOS)
        edge = hole.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(grow / 3))
        blend = ImageChops.lighter(hole, edge)
        result.paste(Image.composite(guess, crop, blend), area[:2])
        changed.paste(ImageChops.lighter(changed.crop(area), blend), area[:2])
    return result, changed


def outlined(photo: Image.Image, mask: Image.Image) -> Image.Image:
    """Pink between two white lines, so it shows on any background."""
    width = max(2, max(photo.size) // 600)
    picture, inner = photo.convert("RGB"), mask
    for color in ("white", (255, 0, 160), "white"):
        outer = inner.filter(ImageFilter.MaxFilter(2 * width + 1))
        picture.paste(color, (0, 0), ImageChops.subtract(outer, inner))
        inner = outer
    return picture


def compared(photo: Image.Image, mask: Image.Image, result: Image.Image) -> Image.Image:
    """Before, marked, beside after, cropped to the area around the changes."""
    x0, y0, x1, y1 = mask.getbbox()
    margin = max(120, (x1 - x0) // 2, (y1 - y0) // 2)
    area = (max(0, x0 - margin), max(0, y0 - margin), min(photo.width, x1 + margin), min(photo.height, y1 + margin))
    before, after = outlined(photo, mask).crop(area), result.convert("RGB").crop(area)
    sheet = Image.new("RGB", (before.width * 2 + 16, before.height), "white")
    sheet.paste(before, (0, 0))
    sheet.paste(after, (before.width + 16, 0))
    sheet.thumbnail((2400, 2400))
    return sheet


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("photo", type=Path)
    add_marks(parser)
    parser.add_argument("--output", "-o", type=Path, help="default: <photo>-erased beside the original")
    parser.add_argument("--preview", type=Path, help="write a copy with the marked area outlined, and stop")
    parser.add_argument("--compare", type=Path, help="also write before and after side by side")
    parser.add_argument("--keep-metadata", action="store_true", help="keep EXIF, including where the photo was taken")
    parser.add_argument("--download", action="store_true", help=f"fetch the model if missing ({LAMA.megabytes} MB)")
    args = parser.parse_args()

    source = load(args.photo)
    mask = marked(source.size, args.box + args.polygon, args.mask)
    if args.preview:
        save(outlined(source, mask), args.preview, args.photo, source)
        return
    suffix = args.photo.suffix.lower() if args.photo.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"} else ".jpg"
    if source.mode == "RGBA" and suffix in {".jpg", ".jpeg"}:
        suffix = ".png"
    output = args.output or args.photo.with_name(f"{args.photo.stem}-erased{suffix}")
    result, _ = erase(source.convert("RGB"), mask, lama(LAMA.path(args.download)))
    if args.compare:
        save(compared(source, mask, result), args.compare, args.photo, source)
    if source.mode == "RGBA":
        result.putalpha(source.getchannel("A"))
    save(result, output, args.photo, source, args.keep_metadata)


if __name__ == "__main__":
    main()
