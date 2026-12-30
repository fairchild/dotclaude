#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["torch>=2.15,<2.16", "numpy", "opencv-python-headless>=4.10", "pillow", "pillow-heif"]
# ///
"""Checks that need no model: what gets marked, what stays untouched, and what a saved copy carries."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from edit import paste_back
from erase import box, erase, marked, polygon
from photo import Weights, load, save

ORIENTATION, GPS = 0x0112, 0x8825


def noise(width: int, height: int) -> Image.Image:
    return Image.fromarray(np.random.default_rng(1).integers(0, 255, (height, width, 3), dtype="uint8"))


class Erasing(unittest.TestCase):
    def test_only_marked_areas_change(self) -> None:
        photo = noise(900, 600)
        mask = marked(photo.size, [box("100,100,160,150"), polygon("700,400 760,400 730,460")], None)
        result, changed = erase(photo, mask, lambda crop, hole: Image.new("RGB", crop.size, (0, 0, 0)))
        before, after, touched = np.asarray(photo), np.asarray(result), np.asarray(changed) > 0
        np.testing.assert_array_equal(before[~touched], after[~touched])
        self.assertEqual(tuple(after[125, 130]), (0, 0, 0))
        self.assertEqual(tuple(after[420, 730]), (0, 0, 0))
        self.assertLess(touched.mean(), 0.03)

    def test_marking_nothing_is_refused(self) -> None:
        with self.assertRaises(SystemExit):
            marked((100, 100), [], None)


class PastingBack(unittest.TestCase):
    def test_a_shifted_recolored_redraw_lands_in_place(self) -> None:
        scene = noise(60, 45).resize((600, 450), Image.Resampling.BICUBIC).filter(ImageFilter.GaussianBlur(2))
        original = scene.copy()
        original.paste((0, 0, 0), (250, 180, 330, 260))
        mask = marked(scene.size, [box("245,175,335,265")], None)
        redrawn = scene.resize((606, 455), Image.Resampling.BICUBIC).crop((4, 3, 604, 453)).point(lambda v: v * 0.93 + 12)
        result = np.asarray(paste_back(redrawn, original, mask)).astype(int)
        off = lambda picture: np.abs(np.asarray(picture).astype(int) - np.asarray(scene))[180:260, 250:330].mean()
        self.assertLess(off(result), off(redrawn) / 3)
        np.testing.assert_array_equal(result[:150], np.asarray(original)[:150])


class Files(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.original = self.folder / "phone.jpg"
        exif = Image.Exif()
        exif[ORIENTATION] = 6
        exif.get_ifd(GPS)[1] = "N"
        noise(80, 40).save(self.original, exif=exif, icc_profile=b"profile")

    def test_turned_photo_is_loaded_upright(self) -> None:
        self.assertEqual(load(self.original).size, (40, 80))

    def test_copy_drops_location_and_keeps_color_profile(self) -> None:
        photo = load(self.original)
        save(photo.copy(), self.folder / "copy.jpg", self.original, photo)
        with Image.open(self.folder / "copy.jpg") as copy:
            self.assertFalse(copy.getexif())
            self.assertEqual(copy.info["icc_profile"], b"profile")

    def test_metadata_is_kept_when_asked_without_turning_twice(self) -> None:
        photo = load(self.original)
        save(photo.copy(), self.folder / "copy.jpg", self.original, photo, keep_metadata=True)
        with Image.open(self.folder / "copy.jpg") as copy:
            self.assertEqual(copy.getexif().get_ifd(GPS)[1], "N")
            self.assertNotIn(ORIENTATION, copy.getexif())

    def test_original_is_never_replaced(self) -> None:
        photo, before = load(self.original), self.original.read_bytes()
        with self.assertRaises(SystemExit):
            save(photo.copy(), self.original, self.original, photo)
        self.assertEqual(self.original.read_bytes(), before)

    def test_missing_model_is_not_fetched_without_asking(self) -> None:
        with self.assertRaises(SystemExit):
            Weights("absent-model", "https://example.invalid/", "0", 1).path(download=False)


if __name__ == "__main__":
    unittest.main()
