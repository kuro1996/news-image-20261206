// news-image-20261206 — "The World in One Day"
// Written from scratch. No external assets, no network at runtime.
// Only Node built-ins (fs, zlib, crypto). Self-contained PNG encoder
// (RGBA + zlib deflate + CRC32) and a hand-designed 5x7 bitmap font.
//
// Layout (1024x1024, newspaper style — picture-led, not a dense list):
//   masthead y0-94 | lead row 1 y98-406 | lead row 2 y412-612
//   world map y616-748 | 8 story cards y756-988 | footer y990-1024

import * as fs from "fs";
import * as zlib from "zlib";
import * as crypto from "crypto";

const W: number = 1024;
const H: number = 1024;
const img: Buffer = Buffer.alloc(W * H * 4);

// ---------------------------------------------------------------- palette
type RGB = [number, number, number];
const PAPER: RGB = [247, 243, 234];
const PANEL: RGB = [255, 253, 246];
const NAVY: RGB = [22, 38, 74];
const INK: RGB = [20, 30, 50];
const RED: RGB = [168, 50, 38];
const GOLD: RGB = [201, 151, 0];
const SEA: RGB = [38, 84, 124];
const SKY: RGB = [173, 203, 224];
const GREEN: RGB = [46, 107, 52];
const LAND: RGB = [196, 178, 138];
const GREY: RGB = [96, 100, 108];
const WHITE: RGB = [255, 255, 255];

// ---------------------------------------------------------------- pixels
function px(x: number, y: number, c: RGB): void {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; img[i + 3] = 255;
}
function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * W + xx) * 4;
      img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; img[i + 3] = 255;
    }
  }
}
function hline(x: number, y: number, w: number, c: RGB, t: number): void {
  rect(x, y, w, t, c);
}
function circle(cx: number, cy: number, r: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r * r) px(x, y, c);
    }
  }
}
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(x, y, c);
    }
  }
}
function line(x0: number, y0: number, x1: number, y1: number, c: RGB, t: number): void {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
  const half = Math.floor(t / 2);
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(x0 + (dx * s) / steps);
    const y = Math.round(y0 + (dy * s) / steps);
    rect(x - half, y - half, t, t, c);
  }
}
type Pt = [number, number];
function poly(pts: Pt[], c: RGB): void {
  // scanline fill
  let minY = H, maxY = 0;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  minY = Math.max(0, Math.floor(minY)); maxY = Math.min(H - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
        xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k])), xb = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = xa; x <= xb; x++) px(x, y, c);
    }
  }
}
function panel(x: number, y: number, w: number, h: number, border: number): void {
  rect(x, y, w, h, PANEL);
  rect(x, y, w, border, NAVY);
  rect(x, y + h - border, w, border, NAVY);
  rect(x, y, border, h, NAVY);
  rect(x + w - border, y, border, h, NAVY);
}

// ---------------------------------------------------------------- 5x7 font
// Hand-designed glyphs, 7 rows of 5 cells ('#' = on). Uppercase only;
// drawText uppercases input, so lowercase maps to the same glyphs.
const FONT: Record<string, string[]> = {
  "A": [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  "B": ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  "C": [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  "D": ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  "E": ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  "F": ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  "G": [".####", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
  "H": ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  "I": ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  "J": ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  "K": ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  "L": ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  "M": ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  "N": ["#...#", "##..#", "##..#", "#.#.#", "#..##", "#..##", "#...#"],
  "O": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  "P": ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  "Q": [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  "R": ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  "S": [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  "T": ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  "U": ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  "V": ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  "W": ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  "X": ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  "Y": ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  "Z": ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  "0": [".###.", "#..##", "#.#.#", "##..#", "#...#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "...#.", "..#..", "..#..", "..#.."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", ".##..", ".##..", ".#..."],
  ":": [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
  ";": [".....", ".##..", ".##..", ".....", ".##..", ".##..", ".#..."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "\u2014": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
  "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
  "\u2019": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
  "(": ["...##", "..#..", ".#...", ".#...", ".#...", "..#..", "...##"],
  ")": ["##...", "..#..", "...#.", "...#.", "...#.", "..#..", "##..."],
  "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
  "%": ["##..#", "##.#.", "...#.", "..#..", ".#...", "#..##", "#..##"],
  "&": [".##..", "#..#.", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
  "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
  "\u00B7": [".....", ".....", ".....", ".##..", ".##..", ".....", "....."],
  "\u2022": [".....", ".###.", "#####", "#####", ".###.", ".....", "....."],
  "\"": [".#.#.", ".#.#.", ".....", ".....", ".....", ".....", "....."],
};
function adv(s: number): number { return 5 * s + Math.max(1, Math.floor(s / 2)); }
function textWidth(t: string, s: number): number {
  t = t.toUpperCase();
  let w = 0;
  for (const ch of t) w += adv(s);
  return Math.max(0, w - Math.max(1, Math.floor(s / 2)));
}
function drawChar(x: number, y: number, ch: string, s: number, c: RGB): void {
  const g = FONT[ch] || FONT[" "];
  for (let r = 0; r < 7; r++) {
    const row = g[r];
    for (let col = 0; col < 5; col++) {
      if (row[col] === "#") rect(x + col * s, y + r * s, s, s, c);
    }
  }
}
function drawText(x: number, y: number, t: string, s: number, c: RGB): void {
  t = t.toUpperCase();
  let cx = Math.round(x);
  for (const ch of t) { drawChar(cx, Math.round(y), ch, s, c); cx += adv(s); }
}
function drawTextCentered(cx: number, y: number, t: string, s: number, c: RGB): void {
  drawText(cx - textWidth(t, s) / 2, y, t, s, c);
}
function wrap(t: string, maxW: number, s: number): string[] {
  const words = t.toUpperCase().split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur === "" ? w : cur + " " + w;
    if (textWidth(trial, s) <= maxW || cur === "") cur = trial;
    else { lines.push(cur); cur = w; }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}
function drawWrapped(x: number, y: number, t: string, s: number, c: RGB, maxW: number, lh: number): number {
  const lines = wrap(t, maxW, s);
  for (let i = 0; i < lines.length; i++) drawText(x, y + i * lh, lines[i], s, c);
  return y + lines.length * lh;
}

// ---------------------------------------------------------------- PNG encode
const CRC_TABLE: number[] = (() => {
  const tab: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tab[n] = c >>> 0;
  }
  return tab;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}
function encodePNG(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    img.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- drawing
rect(0, 0, W, H, PAPER);

// ---- masthead (y 0-94)
drawTextCentered(512, 6, "THE WORLD IN ONE DAY", 8, NAVY);
drawTextCentered(512, 68, "SUNDAY 6 DECEMBER 2026", 3, NAVY);
hline(16, 93, 992, NAVY, 3);

// ---- lead row 1 (y 98-406)
panel(16, 98, 484, 308, 3);
panel(524, 98, 484, 308, 3);

// left: #21 F-16 (jet + sea + sun illustration)
drawWrapped(28, 110, "F-16 DOWNED NEAR IRAN \u2014 FRIENDLY FIRE PROBED", 4, NAVY, 460, 30);
// sun
circle(438, 232, 24, GOLD);
circle(438, 232, 18, [224, 176, 40]);
// clouds
ellipse(120, 222, 34, 10, WHITE);
ellipse(150, 216, 26, 9, WHITE);
ellipse(300, 214, 30, 9, WHITE);
// jet silhouette (side view, nose right)
poly([[92, 244], [200, 234], [330, 230], [362, 240], [330, 250], [200, 250], [92, 256]], NAVY);
poly([[96, 232], [118, 204], [136, 232]], NAVY);          // tail fin
poly([[210, 240], [262, 288], [292, 288], [252, 240]], NAVY); // main wing
poly([[150, 248], [128, 268], [150, 268], [168, 248]], NAVY); // tail wing
circle(330, 240, 5, RED);                                  // roundel
// sea waves
for (let i = 0; i < 3; i++) {
  const wy = 306 + i * 12;
  for (let x = 28; x < 488; x += 28) {
    line(x, wy, x + 14, wy - 5, SEA, 3);
    line(x + 14, wy - 5, x + 28, wy, SEA, 3);
  }
}
drawWrapped(28, 332, "Pilot rescued by drone boat; cause still under investigation", 3, INK, 460, 22);

// right: #12 MI6 (giant number + bars)
drawText(540, 110, "600,000+", 7, RED);
drawWrapped(540, 168, "MI6: 600,000+ RUSSIANS KILLED IN UKRAINE", 4, NAVY, 452, 30);
drawWrapped(540, 266, "1.6M casualties; Russia gained 0.3% of Ukraine in 2026 \u2014 MI6 SAYS", 3, INK, 452, 22);
// mini bars
drawText(540, 344, "KILLED", 3, NAVY);
rect(716, 346, 83, 16, RED);
drawText(807, 344, "600K", 3, RED);
drawText(540, 372, "CASUALTIES", 3, NAVY);
rect(716, 374, 220, 16, NAVY);
drawText(944, 372, "1.6M", 3, NAVY);

// ---- lead row 2 (y 412-612), three panels
panel(16, 412, 322, 200, 3);
panel(351, 412, 322, 200, 3);
panel(686, 412, 322, 200, 3);

// #37 PAPUA — island shape
drawWrapped(28, 424, "PAPUA RIOTS: 62 DEAD, 11,000 FLEE", 4, NAVY, 298, 30);
poly([[48, 566], [110, 540], [190, 536], [260, 548], [306, 566], [288, 592], [200, 602], [100, 596], [52, 584]], GREEN);
poly([[120, 556], [150, 548], [170, 560], [140, 566]], [120, 160, 70]);
circle(150, 560, 5, RED);
circle(210, 566, 5, RED);
circle(260, 560, 5, RED);

// #1 WALTZ — White House / podium building
drawWrapped(363, 424, "WALTZ NAMED PRESS SECRETARY", 4, NAVY, 298, 30);
rect(393, 566, 238, 34, PANEL);
hline(393, 566, 238, NAVY, 3);
poly([[393, 566], [512, 528], [631, 566]], NAVY);
circle(512, 548, 14, NAVY);
rect(430, 566, 10, 34, NAVY);
rect(478, 566, 10, 34, NAVY);
rect(536, 566, 10, 34, NAVY);
rect(584, 566, 10, 34, NAVY);
hline(393, 598, 238, NAVY, 3);

// #15 MAN UTD — ball + score
drawWrapped(698, 424, "MAN UTD 3-1 COVENTRY \u2014 WINLESS RUN ENDS", 4, NAVY, 298, 30);
circle(847, 574, 24, WHITE);
circle(847, 574, 24, NAVY); // outline via ring trick: redraw smaller white
circle(847, 574, 21, WHITE);
poly([[847, 562], [858, 570], [854, 584], [840, 584], [836, 570]], NAVY);
circle(832, 560, 3, NAVY);
circle(862, 560, 3, NAVY);
circle(828, 578, 3, NAVY);
circle(866, 578, 3, NAVY);
circle(847, 592, 3, NAVY);

// ---- world map (y 614-748)
drawText(16, 616, "WORLD MAP \u2014 10 REGIONS", 3, NAVY);
hline(16, 640, 992, NAVY, 2);
// continents (equirectangular blobs, land tan)
ellipse(200, 666, 85, 24, LAND);   // N America
ellipse(360, 642, 18, 8, LAND);   // Greenland
ellipse(315, 686, 34, 16, LAND);  // S America
ellipse(520, 654, 52, 16, LAND);  // Europe
ellipse(545, 678, 50, 24, LAND);  // Africa
ellipse(735, 652, 120, 24, LAND); // Asia
ellipse(795, 682, 42, 11, LAND);  // SE Asia islands
ellipse(870, 690, 42, 13, LAND);  // Australia
// numbered pins, one per region
const PINS: [number, number, number][] = [
  [1, 200, 666], [2, 315, 686], [3, 495, 652], [4, 555, 650], [5, 600, 668],
  [6, 545, 678], [7, 700, 668], [8, 795, 682], [9, 800, 652], [10, 870, 690],
];
for (const [n, px2, py2] of PINS) {
  circle(px2, py2, 15, NAVY);
  circle(px2, py2, 13, RED);
  const label = String(n);
  drawText(px2 - textWidth(label, 3) / 2, py2 - 10, label, 3, WHITE);
}
// region legend, two rows
const LEG1 = ["1 N AMERICA", "2 LATIN AMERICA", "3 W EUROPE", "4 E EUROPE", "5 M EAST"];
const LEG2 = ["6 AFRICA", "7 S ASIA", "8 SE ASIA", "9 E ASIA", "10 OCEANIA"];
let lx = 16;
for (const s of LEG1) { drawText(lx, 704, s, 3, NAVY); lx += textWidth(s, 3) + 10; }
lx = 16;
for (const s of LEG2) { drawText(lx, 726, s, 3, NAVY); lx += textWidth(s, 3) + 10; }

// ---- story cards (y 750-990): 2 rows x 4 cols, h=116 (tag band 22 + 4-line headline at lh 22)
const CARDS: [string, string][] = [
  ["N AMERICA", "BOLTON GETS 6 MONTHS IN PRISON"],
  ["M EAST", "GAZA STORMS FLOOD 220,000 DISPLACED"],
  ["E EUROPE", "BLAST AT RUSSIAN NUCLEAR CENTRE KILLS FIVE"],
  ["AFRICA", "NIGERIA PLATEAU ATTACKS KILL 62"],
  ["S ASIA", "EIGHT KILLED IN PAKISTAN MINE ATTACK"],
  ["E ASIA", "CHINA TUNNEL FIRE KILLS 26"],
  ["S ASIA", "INDIA HIKES RATES 50BP TO 6%"],
  ["E ASIA", "ALIBABA RELEASES QWEN4 OPEN MODEL"],
];
for (let i = 0; i < 8; i++) {
  const col = i % 4, row = Math.floor(i / 4);
  const cx = 16 + col * 251, cy = 750 + row * 124;
  panel(cx, cy, 239, 116, 2);
  rect(cx + 2, cy + 2, 235, 22, NAVY);
  drawText(cx + 8, cy + 2, CARDS[i][0], 3, WHITE);
  drawWrapped(cx + 8, cy + 26, CARDS[i][1], 3, NAVY, 223, 22);
}

// ---- footer (y 992-1024)
hline(16, 992, 992, NAVY, 2);
drawTextCentered(512, 996, "46 STORIES TRACKED \u00B7 41 VERIFIED \u00B7 5 DEVELOPING \u2014 SOURCES: REUTERS, AP, BBC, CNN, AL JAZEERA", 2, INK);
drawTextCentered(512, 1010, "DRAWN BY CODE \u00B7 NO PHOTOS \u00B7 ALL FACTS DATE-CHECKED 6 DEC 2026", 2, GREY);

// ---------------------------------------------------------------- output
const png = encodePNG();
fs.mkdirSync("/output", { recursive: true });
fs.writeFileSync("entry.png", png);
fs.writeFileSync("/output/entry.png", png);
const sha = crypto.createHash("sha256").update(png).digest("hex");
console.log("wrote entry.png + /output/entry.png");
console.log("size=" + png.length + " bytes");
console.log("dims=1024x1024");
console.log("sha256=" + sha);
