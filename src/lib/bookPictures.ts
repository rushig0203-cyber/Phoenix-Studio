import { createHash, randomInt } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomicJson } from "./atomicJson";
import { generateBookIllustration, requireBookIllustrationSettings } from "./bookIllustrationProvider";
import { checkBookIllustration } from "./bookVisualVerification";
import { automaticBookStory } from "./automaticBookStories";
import type { BookScene } from "./bookAdaptation";

type SceneCue = { start: number; end: number; text: string };
type Motion = NonNullable<BookScene["motion"]>;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
const noFile = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export class BookIllustrationQualityError extends Error {}

// A straight pale footer with sparse dark strokes is a frequent synthetic book-page artifact.
async function hasPaperFooter(sharp: (typeof import("sharp"))["default"], picture: Buffer) {
  const columns = 80, rows = 144;
  const grayscale = await sharp(picture).resize(columns, rows).greyscale().raw().toBuffer();
  const light = Array.from({ length: rows }, (_, y) => {
    let fraction = 0;
    for (let x = 0; x < columns; x++) if (grayscale[y * columns + x] > 202) fraction++;
    return fraction / columns;
  });
  if (light.slice(-3).some(value => value < .82)) return false;
  return light.slice(102, 137).some((value, index) => {
    const y = 102 + index;
    return value > .83 && light[y - 3] < .52 && light.slice(y, y + 4).every(row => row > .78)
      && light.slice(y, -3).some(row => row > .65 && row < .96);
  });
}

type BookPictures = {
  directory: string;
  scenes: BookScene[];
  bookStoryId?: string;
  cues: SceneCue[];
  duration: number;
  width: number;
  height: number;
  fps: number;
  onStage(stage: string): Promise<unknown>;
  encodeShot(image: string, video: string, frames: number, motion: Motion): Promise<void>;
};

/** Reuse only a previously checked picture for this exact beat and continuity reference. */
export async function prepareBookPictures({directory, scenes, bookStoryId, cues, duration, width, height, fps, onStage, encodeShot}: BookPictures) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 210 || scenes.length < 1 || scenes.length > 8 || cues.length !== scenes.length
    || scenes.some((scene, index) => {
      const cue = cues[index];
      return !scene.visualPrompt?.trim() || scene.visualPrompt.length > 700 || normalize(cue.text) !== normalize(scene.narration)
        || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.start >= duration || cue.end <= cue.start
        || cue.end > duration + .01 || index > 0 && cue.start + .000001 < cues[index - 1].end;
    })) throw new BookIllustrationQualityError("Saved book illustrations and narration do not match. Try the saved excerpt again.");

  const story = bookStoryId ? automaticBookStory(bookStoryId) : undefined;
  if (bookStoryId && (!story || story.artwork.length !== scenes.length || story.scenes.length !== scenes.length
    || scenes.some((scene, index) => scene.narration !== story.scenes[index].narration || scene.visualPrompt !== story.scenes[index].visualPrompt))) {
    throw new BookIllustrationQualityError("The saved book scenes do not match the bundled illustrations. Create another automatic book video.");
  }

  const cuts = [0, ...cues.slice(1).map(cue => Math.round(cue.start * fps)), Math.ceil(duration * fps)];
  if (cuts.slice(1).some((cut, index) => cut - cuts[index] < Math.floor(.5 * fps))) {
    throw new BookIllustrationQualityError("Book scenes are too short to follow. Try a longer excerpt with clearly separated actions.");
  }
  const { default: sharp } = await import("sharp");
  sharp.concurrency(1);
  sharp.cache({ memory: 16, files: 0, items: 8 });
  let reference: Buffer | undefined;
  let settings: ReturnType<typeof requireBookIllustrationSettings> | undefined;
  const seen: Buffer[] = [];
  const signature = (image: Buffer) => sharp(image).resize(16, 28, {fit: "fill"}).removeAlpha().raw().toBuffer();
  const resemblesEarlierShot = (frame: Buffer) => seen.some(earlier =>
    frame.reduce((sum, value, index) => sum + Math.abs(value - earlier[index]), 0) / frame.length < 14);
  const timeline: string[] = [];
  try {
    for (const [index, scene] of scenes.entries()) {
      const filename = "book-shot-" + (index + 1);
      const image = filename + ".jpg";
      const picturePath = path.join(directory, image);
      if (story) {
        const artwork = story.artwork[index];
        if (!/^[a-z0-9][a-z0-9-]{1,80}\.(?:jpe?g|webp)$/u.test(artwork)) throw new BookIllustrationQualityError("A bundled book illustration has an invalid filename.");
        const file = path.join(process.cwd(), "public", "book-story-art", artwork);
        const picture = await sharp(file, { limitInputPixels: 4_000_000 }).resize(width, height, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
        await fs.writeFile(picturePath, picture);
        continue;
      }
      const markerPath = path.join(directory, filename + ".json");
      const key = hash(JSON.stringify(["book-picture-v4", scene.narration, scene.visualPrompt, reference ? hash(reference) : null, width, height]));
      const readMarker = await fs.readFile(markerPath, "utf8").then(value => {
        try { return JSON.parse(value) as { key?: string; sha?: string }; } catch { return null; }
      }).catch(error => { if (noFile(error)) return null; throw error; });
      let picture: Buffer | undefined;
      if (readMarker?.key === key) {
        const saved = await fs.readFile(picturePath).catch(error => { if (!noFile(error)) throw error; });
        if (saved && saved.length < 2_000_000 && hash(saved) === readMarker.sha && !resemblesEarlierShot(await signature(saved))) picture = saved;
      }
      if (!picture) {
        settings ??= requireBookIllustrationSettings();
        await onStage("Illustrating scene " + (index + 1) + " of " + scenes.length + " · " + scene.title);
        const style = "One full-bleed cinematic portrait frame from an original hand-painted 2D animated film. Textured gouache and clear silhouettes. Show one distinct physical moment with faces and props inside the central 75%. Draw exactly one of each character. Animal characters keep the anatomy, face shape, and visible markings of their species even when wearing clothes. Extend the painted setting itself to every edge, especially the bottom. No words, titles, captions, typography, fake lettering, signature, border, footer, page layout, or watermark. ";
        let rejection = "The central subject or action was missing.";
        for (let attempt = 0; attempt < 2; attempt++) {
          // A reference can carry over the wrong pose or even duplicate a character.
          const previousPicture = attempt ? undefined : reference;
          const continuity = previousPicture ? "Reference is only for how recurring characters look and for the paint style. Use a new shot size, composition and poses for the new action. " : "";
          const prompt = attempt
            ? "Redraw the decisive physical action from this story beat as one clear moment: " + JSON.stringify(scene.narration) +
              ". Prior visual finding to correct: " + JSON.stringify(rejection) + ". " + style +
              "Use this description only for character design and setting: " + JSON.stringify(scene.visualPrompt)
            : scene.visualPrompt + " " + style + continuity;
          const seed = randomInt(2_147_483_647);
          const generated = await generateBookIllustration(settings, { prompt, seed, reference: previousPicture });
          const normalized = await sharp(generated, {limitInputPixels: 4_000_000}).rotate().resize(width, height, { fit: "cover" }).jpeg({quality: 90}).toBuffer();
          const digest = hash(normalized);
          if (resemblesEarlierShot(await signature(normalized))) { rejection = "The illustration repeated the composition and pose of an earlier scene."; continue; }
          if (await hasPaperFooter(sharp, normalized)) { rejection = "The image added a printed page footer."; continue; }
          const sample = await sharp(normalized).resize(560, 560, {fit: "inside", withoutEnlargement: true}).jpeg({quality: 79}).toBuffer();
          const verdict = await checkBookIllustration(settings, sample, scene.narration, scene.visualPrompt!);
          if (!verdict.matches) { rejection = verdict.reason; continue; }
          const temp = picturePath + ".part";
          await fs.writeFile(temp, normalized);
          await fs.rename(temp, picturePath);
          await writeAtomicJson(markerPath, {key,sha:digest});
          picture = normalized;
          break;
        }
        if (!picture) throw new BookIllustrationQualityError("Scene " + (index+1) + " (" + scene.title + ") needs attention. " + rejection + " The narration and accepted pictures are saved.");
      }
      seen.push(await signature(picture));
      reference = await sharp(picture).resize(448,448,{fit:"inside"}).jpeg({quality:77}).toBuffer();
    }
    await onStage("Adding camera motion to the checked book illustrations");
    for (const [index, scene] of scenes.entries()) {
      const filename = "book-shot-" + (index + 1);
      const frames = cuts[index+1] - cuts[index];
      await encodeShot(filename + ".jpg", filename + ".mp4", frames, scene.motion || "push");
      timeline.push("file '" + filename + ".mp4'\nduration " + (frames / fps).toFixed(9));
    }
    await fs.writeFile(path.join(directory,"scenes.txt"),timeline.join("\n")+"\n","utf8");
  } finally {
    sharp.cache(false);
  }
}
