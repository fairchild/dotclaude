#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["torch>=2.15,<2.16", "torchvision", "spandrel>=0.4.2,<0.5", "numpy", "pillow", "pillow-heif"]
# ///
"""Enlarge a photo 2 or 4 times on this machine (Real-ESRGAN).

  upscale.py small.jpg --scale 2 --output large.jpg

The model makes up fine detail that looks plausible. Don't use the result to read a sign, a plate or a face.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from spandrel import ImageModelDescriptor, ModelLoader

from photo import Weights, load, save

RELEASES = "https://github.com/xinntao/Real-ESRGAN/releases/download"
WEIGHTS = {
    2: Weights(
        "RealESRGAN_x2plus.pth",
        f"{RELEASES}/v0.2.1/RealESRGAN_x2plus.pth",
        "49fafd45f8fd7aa8d31ab2a22d14d91b536c34494a5cfe31eb5d89c2fa266abb",
        64,
    ),
    4: Weights(
        "RealESRGAN_x4plus.pth",
        f"{RELEASES}/v0.1.0/RealESRGAN_x4plus.pth",
        "4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1",
        64,
    ),
}
TILE, OVERLAP = 384, 24


def enlarge(photo: Image.Image, scale: int, weights: Path) -> Image.Image:
    """Works tile by tile so memory use doesn't grow with the photo."""
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    model = ModelLoader().load_from_file(weights)
    assert isinstance(model, ImageModelDescriptor)
    model.to(device).eval()
    w, h = photo.size
    result = Image.new("RGB", (w * scale, h * scale))
    for top in range(0, h, TILE):
        for left in range(0, w, TILE):
            right, bottom = min(w, left + TILE), min(h, top + TILE)
            x0, y0 = max(0, left - OVERLAP), max(0, top - OVERLAP)
            x1, y1 = min(w, right + OVERLAP), min(h, bottom + OVERLAP)
            pixels = np.array(photo.crop((x0, y0, x1, y1)))
            with torch.inference_mode():
                out = model(torch.from_numpy(pixels).permute(2, 0, 1)[None].float().to(device) / 255)
            tile = Image.fromarray((out[0].permute(1, 2, 0).cpu().numpy().clip(0, 1) * 255).round().astype("uint8"))
            inner = [(left - x0) * scale, (top - y0) * scale, (right - x0) * scale, (bottom - y0) * scale]
            result.paste(tile.crop(tuple(inner)), (left * scale, top * scale))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("photo", type=Path)
    parser.add_argument("--scale", type=int, choices=sorted(WEIGHTS), default=2)
    parser.add_argument("--output", "-o", type=Path, help="default: <photo>-2x.png beside the original")
    parser.add_argument("--keep-metadata", action="store_true", help="keep EXIF, including where the photo was taken")
    parser.add_argument("--download", action="store_true", help="fetch the model if missing (64 MB)")
    args = parser.parse_args()

    source = load(args.photo)
    result = enlarge(source.convert("RGB"), args.scale, WEIGHTS[args.scale].path(args.download))
    if source.mode == "RGBA":
        result.putalpha(source.getchannel("A").resize(result.size, Image.Resampling.LANCZOS))
    output = args.output or args.photo.with_name(f"{args.photo.stem}-{args.scale}x.png")
    save(result, output, args.photo, source, args.keep_metadata)


if __name__ == "__main__":
    main()
