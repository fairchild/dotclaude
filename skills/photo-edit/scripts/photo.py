"""Opening and saving photos, and finding model files. Shared by the scripts beside it."""

from __future__ import annotations

import hashlib
import os
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps

MODELS = Path(os.environ.get("PHOTO_EDIT_MODELS", "~/.cache/photo-edit")).expanduser()


@dataclass(frozen=True)
class Weights:
    name: str
    url: str
    sha256: str
    megabytes: int

    def path(self, download: bool) -> Path:
        path = MODELS / self.name
        if path.exists():
            return path
        if not download:
            sys.exit(f"{self.name} isn't on this machine. Add --download to fetch it ({self.megabytes} MB) into {MODELS}.")
        MODELS.mkdir(parents=True, exist_ok=True)
        partial = path.with_name(f"{path.name}.{os.getpid()}.part")
        digest = hashlib.sha256()
        print(f"Downloading {self.name} ({self.megabytes} MB)", file=sys.stderr)
        try:
            with urllib.request.urlopen(self.url, timeout=60) as response, partial.open("wb") as out:
                while chunk := response.read(1 << 20):
                    digest.update(chunk)
                    out.write(chunk)
            if digest.hexdigest() != self.sha256:
                sys.exit(f"{self.name} doesn't match its expected checksum, so it was thrown away.")
            partial.rename(path)
        finally:
            partial.unlink(missing_ok=True)
        return path


def load(path: Path) -> Image.Image:
    """The photo turned upright, as RGB or RGBA, with its color profile and EXIF in `info`."""
    if path.suffix.lower() in {".heic", ".heif"}:
        from pillow_heif import register_heif_opener

        register_heif_opener()
    with Image.open(path) as source:
        upright = ImageOps.exif_transpose(source)
        profile = upright.info.get("icc_profile") if upright.mode in {"RGB", "RGBA"} else None
        exif = upright.getexif().tobytes()
        photo = upright.convert("RGBA" if upright.has_transparency_data else "RGB")
    photo.info = {"icc_profile": profile, "exif": exif}
    return photo


def save(photo: Image.Image, path: Path, source: Path, like: Image.Image, keep_metadata: bool = False) -> None:
    """Write a copy. The original is never overwritten; EXIF, location included, is dropped unless kept."""
    if path.resolve() == source.resolve():
        sys.exit("The output would replace the original photo. Choose another --output.")
    if path.suffix.lower() in {".jpg", ".jpeg"} and photo.mode != "RGB":
        sys.exit("JPEG can't hold transparency. Use a .png or .webp output.")
    path.parent.mkdir(parents=True, exist_ok=True)
    photo.info = {}
    options: dict[str, object] = {}
    if profile := like.info.get("icc_profile"):
        options["icc_profile"] = profile
    if keep_metadata and (exif := like.info.get("exif")):
        options["exif"] = exif
    if path.suffix.lower() in {".jpg", ".jpeg", ".webp"}:
        options["quality"] = 95
    if path.suffix.lower() in {".jpg", ".jpeg"}:
        options["subsampling"] = 0
    photo.save(path, **options)
    print(path.resolve())
