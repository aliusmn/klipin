"""
Builds the static ExtraBold faces the renderer uses from the variable fonts in apps/web/public/fonts.

libass (ffmpeg's subtitles filter) only sees a variable font's default instance (Montserrat: Thin, Inter: Regular),
so the renderer gets static instances at weight 800, the weight the editor preview draws, named with the plain family
("Montserrat", "Inter") that designs ask for. Re-run after updating a variable font:

    pip install fonttools
    python scripts/instance-fonts.py
"""

from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "apps/web/public/fonts"
TARGET = ROOT / "apps/api/fonts"
WEIGHT = 800

for family in ("Montserrat", "Inter"):
    font = instantiateVariableFont(TTFont(SOURCE / f"{family}.ttf"), {"wght": WEIGHT})
    names = font["name"]
    for record in list(names.names):
        if record.nameID in (1, 2, 3, 4, 6, 16, 17):
            names.removeNames(nameID=record.nameID)
    for name_id, value in {
        1: family,
        2: "ExtraBold",
        3: f"{family}-ExtraBold-instance",
        4: f"{family} ExtraBold",
        6: f"{family}-ExtraBold",
    }.items():
        names.setName(value, name_id, 3, 1, 0x409)
        names.setName(value, name_id, 1, 0, 0)
    font["OS/2"].usWeightClass = WEIGHT
    font.save(TARGET / f"{family}-ExtraBold.ttf")
    print(f"{family}-ExtraBold.ttf")
