import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import type { FontName } from "./design.js";

/**
 * The ExtraBold face of each design font in FONTS_DIR, the weight the editor preview draws (Montserrat and Inter are
 * static instances of the web's variable fonts, built by scripts/instance-fonts.py).
 */
const FONT_FILES: Record<FontName, string> = {
  Montserrat: "Montserrat-ExtraBold.ttf",
  Poppins: "Poppins-ExtraBold.ttf",
  Anton: "Anton-Regular.ttf",
  "Bebas Neue": "BebasNeue-Regular.ttf",
  Bangers: "Bangers-Regular.ttf",
  Inter: "Inter-ExtraBold.ttf",
};

/** unitsPerEm (head table) and usWinAscent + usWinDescent (OS/2 table) of a TrueType/OpenType font file. */
function readMetrics(file: string) {
  const buf = fs.readFileSync(file);
  const tables = new Map<string, number>();
  for (let i = 0, n = buf.readUInt16BE(4); i < n; i++) {
    const at = 12 + i * 16;
    tables.set(buf.toString("latin1", at, at + 4), buf.readUInt32BE(at + 8));
  }
  const head = tables.get("head");
  const os2 = tables.get("OS/2");
  if (head === undefined || os2 === undefined) throw new Error(`Font ${path.basename(file)} has no head or OS/2 table`);
  return { unitsPerEm: buf.readUInt16BE(head + 18), winHeight: buf.readUInt16BE(os2 + 74) + buf.readUInt16BE(os2 + 76) };
}

const scales = new Map<FontName, number>();

/**
 * ASS font size per px of CSS font size for `font`. Designs (and the editor preview) size text like CSS, by the em;
 * libass, like VSFilter, sizes it so that usWinAscent + usWinDescent spans the font size, which draws most fonts
 * smaller. Multiplying by this factor makes rendered text the size the preview shows.
 */
export function assFontScale(font: FontName): number {
  let scale = scales.get(font);
  if (scale === undefined) {
    const m = readMetrics(path.join(config.fontsDir, FONT_FILES[font]));
    scale = m.winHeight / m.unitsPerEm;
    scales.set(font, scale);
  }
  return scale;
}
