import fs from "node:fs/promises";
import path from "node:path";
import type { BookScene } from "./bookAdaptation";

type TimedScene = { start: number; end: number; text: string };

const escape = (text: string) => text.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
})[character]!);
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cs}]/gu, " ").replace(/\s+/g, " ").trim();

function linesOf(text: string, limit: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of clean(text).split(" ")) {
    const glyphs = [...word];
    if (line && [...line].length + glyphs.length + 1 > limit) {
      lines.push(line);
      line = "";
    }
    while (glyphs.length > limit) lines.push(glyphs.splice(0, limit).join(""));
    line += (line ? " " : "") + glyphs.join("");
  }
  if (line) lines.push(line);
  return lines;
}

export function bookSceneCardSvg(bookTitle: string, sceneTitle: string, width: number, height: number, index: number) {
  const portrait = height > width;
  const x = Math.round(width * (portrait ? .17 : .20));
  const tones = ["#a05038", "#426250", "#5c537d", "#9a6a36"];
  const accent = tones[index % tones.length];
  const lines = linesOf(sceneTitle, portrait ? 17 : 28);
  const longest = Math.max(1, ...lines.map(line => [...line].length));
  const font = Math.floor(Math.min(portrait ? 62 : 77, (width - 2 * x) / (longest * .94), height * .34 / (1.14 * Math.max(1, lines.length))));
  const center = height * .475;
  const heading = lines.map((line, i) => `<tspan x="${x}" y="${(center + (i - (lines.length - 1) / 2) * font * 1.15).toFixed(1)}">${escape(line)}</tspan>`).join("");
  const title = [...clean(bookTitle)];
  const shortTitle = title.length > (portrait ? 37 : 57) ? title.slice(0, portrait ? 36 : 56).join("") + "…" : title.join("");
  const page = Math.round(height * .13), bottom = Math.round(height * .75);
  const w = width - Math.round(width * .20);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" fill="#262b29"/>
<rect x="${width * .11}" y="${page + 8}" width="${w}" height="${bottom - page}" rx="16" fill="${accent}"/>
<rect x="${width * .10}" y="${page}" width="${w}" height="${bottom - page}" rx="16" fill="#f3e6d1"/>
<path d="M ${x} ${height * .295} h ${width * .15}" fill="none" stroke="${accent}" stroke-width="4"/>
<text x="${x}" y="${height * .245}" fill="${accent}" font-family="sans-serif" font-size="${portrait ? 22 : 24}" font-weight="bold" letter-spacing="1.5">BOOK ADAPTATION</text>
<text fill="#272b29" font-family="Georgia, serif" font-size="${font}" font-weight="bold">${heading}</text>
<text x="${x}" y="${height * .68}" fill="#594b40" font-family="sans-serif" font-size="${portrait ? 19 : 22}">${escape(shortTitle)}</text>
</svg>`;
}

/** Each heading holds until the next spoken scene and the last ends with narration. */
export async function prepareBookSceneCards(directory: string, bookTitle: string, scenes: BookScene[], cues: TimedScene[], duration: number, width: number, height: number) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 210 || scenes.length < 1 || scenes.length > 8 || cues.length !== scenes.length
      || scenes.some((scene, index) => {
        const cue = cues[index];
        return typeof scene?.title !== "string" || !clean(scene.title) || [...clean(scene.title)].length > 80
          || typeof scene?.narration !== "string" || !clean(scene.narration) || clean(cue?.text ?? "") !== clean(scene.narration)
          || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.start >= duration || cue.end <= cue.start
          || cue.end > duration + .01 || index > 0 && cue.start + .000001 < cues[index - 1].end;
      })) throw new Error("The saved book scene headings and speech timeline do not match. The narration is retained.");
  const { default: sharp } = await import("sharp");
  sharp.concurrency(1);
  sharp.cache({ memory: 16, files: 0, items: 8 });
  const timeline: string[] = [];
  try {
    for (const [index, scene] of scenes.entries()) {
      const filename = `book-scene-${index + 1}.png`;
      await sharp(Buffer.from(bookSceneCardSvg(bookTitle, scene.title, width, height, index)))
        .png({ compressionLevel: 1 }).toFile(path.join(directory, filename));
      const start = index === 0 ? 0 : cues[index].start;
      const end = cues[index + 1]?.start ?? duration;
      timeline.push(`file '${filename}'\nduration ${(end - start).toFixed(9)}`);
    }
    timeline.push(`file 'book-scene-${scenes.length}.png'`);
    await fs.writeFile(path.join(directory, "scenes.txt"), timeline.join("\n") + "\n", "utf8");
  } finally {
    sharp.cache(false);
  }
}
