---
name: photo-edit
description: Edit an existing photo with models that run on the machine — erase objects or people and fill in the background, cut out a subject, enlarge a picture — and look up which image tools and models each machine has. Use when asked to remove something from a photo, clean up, retouch, cut out, upscale, crop, resize or convert a picture, or asked what image models are set up where.
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: "New; tried on a few photos, no eval and no sustained use yet."
---

# Photo editing

Changes a photo that already exists. To make a new picture from a description, use the `image-gen` skill.

The scripts run on the machine they're started on and send photos nowhere. They need `uv`, which fetches
their Python packages on first use. Paths below are relative to this skill's base directory.

| Job | Use |
|---|---|
| Erase an object, a person, a blemish | `scripts/erase.py` (LaMa) |
| Cut a subject out onto transparency | `scripts/cutout.py` (rembg) |
| Enlarge 2 or 4 times | `scripts/upscale.py` (Real-ESRGAN) |
| Crop, resize, rotate, convert, compress | `magick`, or `sips` on a Mac; no model needed |
| Change something by describing it | `scripts/edit.py` (FLUX.2 klein through mflux; Apple silicon only) |

## Which machine

```bash
scripts/machine.py          # what this machine has, checked now
scripts/machine.py --save   # and keep the list
scripts/machine.py --all    # every machine's saved list, with its date
```

Lists live in `~/.config/photo-edit/machines/`, not here, because they describe someone's own computers. A saved
list says what was there on its date, so run the check again on a machine before counting on it. Notes elsewhere,
such as a project's memory, may cover machines this one has no list for. The three scripts also run on a plain CPU,
cloud containers included, so a small job rarely needs another machine.

## Erasing

1. Look at the photo and find the pixel coordinates of what should go, in the upright photo. If you see it scaled
   down, scale the coordinates back up.
2. Draw the marked area and look at it:
   ```bash
   scripts/erase.py photo.jpg --box 76,590,194,765 --preview /tmp/marked.jpg
   ```
3. Include the shadow and the reflection, or they stay behind. A `--polygon 'x,y x,y x,y'` that hugs the shape leaves
   more of the real photo than a box does. Both can be repeated, and `--mask` takes a painted picture.
4. Erase, and look at the comparison at full size:
   ```bash
   scripts/erase.py photo.jpg --box 76,590,194,765 --output clean.jpg --compare /tmp/compare.jpg
   ```

LaMa continues the patterns around the hole and doesn't know what things are. Sand, sky, water, grass and paving come
out well. Where something particular was hidden, such as play equipment, a sign or a face, it makes something up.
Then try `edit.py`, crop, ask for another photo, or leave the photo out. Pixels outside the marked area are the photo's own,
before the output format compresses them.

## Cutting out and enlarging

```bash
scripts/cutout.py mug.jpg --output mug.png --check /tmp/edges.png
scripts/upscale.py small.jpg --scale 2 --output large.jpg
```

`--check` puts the cutout on a loud color, which shows halos and missing pieces that a white page hides. When the
subject is partly see-through or brings a neighbor along, try `--model birefnet-general`, or crop closer first. Check a
model's license before commercial use, since a few, `bria-rmbg` among them, don't allow it.

Upscaling adds detail that looks right but wasn't recorded, so an enlarged sign, plate or face is not evidence of what
it said or who it was. For a modest enlargement, `magick in.jpg -resize 150% out.jpg` invents nothing.

## Edits from a description

```bash
scripts/edit.py yard.jpg --box 820,410,960,700 --prompt "Remove the trash can. Keep everything else the same." \
  --output out.jpg --compare /tmp/compare.jpg
scripts/edit.py yard.jpg --prompt "Relight as golden hour, bright and well exposed. Keep everything in place." -o out.jpg
```

It needs `uv tool install mflux` and a 16 GB model, so check with `scripts/machine.py` which machine has them. An edit
takes seconds on a recent Mac Studio.

The model redraws the whole picture, shifts it by a few pixels and changes colors slightly. Mark the area with `--box`,
`--polygon` or `--mask`, and the script lines the result up, matches its color and takes only that area from it. Without
a mark, the whole photo is the model's drawing: skylines and trees can change and small objects or labels can appear, so
it's an illustration, not a record.

It can rebuild a fence or an edge where LaMa smears, and what it draws there is still a guess. Say in the request what to
keep, and try another `--seed` when a result is off. A vague light request can come out very dark: "bright and well
exposed" helps.

Sending a photo to a hosted service shares it. Get the person's yes for those photos and that service first, and say
which service it is.

## What every edit keeps to

- The original file is never replaced; the scripts refuse to.
- Location and other EXIF are dropped from copies. `--keep-metadata`, on all but `cutout.py`, keeps them, for a
  copy that stays private.
- A missing model is a download, and each script stops until it's given `--download`: 196 MB to erase, 64 MB to enlarge,
  170 MB to cut out, 16 GB to edit from a description. Check free disk space before anything in the gigabytes, and ask first.
- Look at the result at full size before handing it over, and show before and after together.
- Say what was removed or added when the photo will be published as a record of a real place or event. A project may have
  stricter rules of its own; those win.

`tests/test_photo_edit.py` checks marking, pasting back, untouched pixels and metadata without needing a model.
