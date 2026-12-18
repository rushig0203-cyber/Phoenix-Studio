import { createHash, randomInt } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomicJson } from "./atomicJson";
import { generateBookIllustration, requireBookIllustrationSettings } from "./bookIllustrationProvider";
import { checkBookIllustration } from "./bookVisualVerification";
import { automaticBookStory } from "./automaticBookStories";
import type { BookScene } from "./bookAdaptation";
import { prepareBookActionFrames } from "./bookActionFrames";
import type { StorySoundEvent } from "./storySound";

type SceneCue = { start: number; end: number; text: string };
type Motion = NonNullable<BookScene["motion"]>;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
const noFile = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export class BookIllustrationQualityError extends Error {}
export class BookUnsupportedSceneError extends BookIllustrationQualityError {
  constructor(readonly sceneIndex: number) { super("This generated action cannot cover its full spoken scene. The unsupported scene is excluded from the edit."); }
}

/** Fit long illustrated beats within eight seconds per camera angle, using spoken phrase starts where they fit. */
export function bookShotCuts(start: number, end: number, phraseStarts: number[], fps: number) {
  const maximum = Math.round(8 * fps), minimum = Math.round(2 * fps);
  const count = Math.ceil((end - start) / maximum);
  const cuts = [start];
  for (let index = 1; index < count; index++) {
    const previous = cuts.at(-1)!;
    const low = Math.max(previous + minimum, end - maximum * (count - index));
    const high = Math.min(previous + maximum, end - minimum * (count - index));
    const ideal = Math.round(start + (end - start) * index / count);
    const nearest = phraseStarts.filter(frame => frame >= low && frame <= high && Math.abs(frame - ideal) <= 1.25 * fps)
      .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
    cuts.push(nearest ?? Math.max(low, Math.min(high, ideal)));
  }
  return [...cuts, end];
}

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
  phraseCues?: SceneCue[];
  duration: number;
  width: number;
  height: number;
  fps: number;
  onStage(stage: string): Promise<unknown>;
  encodeShot(image: string, video: string, frames: number, motion: Motion, detail: boolean): Promise<void>;
  encodeActionShot?(clip: string, video: string, frames: number): Promise<void>;
  encodeFrames?(pattern: string, video: string, frames: number, sampleFps: number): Promise<void>;
};

/** Reuse only a previously checked picture for this exact beat and continuity reference. */
export async function prepareBookPictures({directory, scenes, bookStoryId, cues, phraseCues = [], duration, width, height, fps, onStage, encodeShot, encodeActionShot, encodeFrames}: BookPictures): Promise<{shots:number;illustrations:number;acted:boolean;effects?:StorySoundEvent[]}> {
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
  if (story?.motionClips) {
    if (!encodeActionShot || story.motionClips.length !== scenes.length) throw new BookIllustrationQualityError("This book video requires its full set of animated action shots.");
    const playlist: string[] = [];
    for (const [index, clip] of story.motionClips.entries()) {
      if (!/^[a-z0-9-]{1,80}\.mp4$/u.test(clip)) throw new BookIllustrationQualityError("A bundled animated book shot has an invalid filename.");
      const video = `book-action-${index + 1}.mp4`;
      const frames = cuts[index + 1] - cuts[index];
      await onStage(`Timing animated action ${index + 1}/${scenes.length} · ${scenes[index].title}`);
      await encodeActionShot(path.join(process.cwd(), "public", "book-story-art", clip), video, frames);
      playlist.push(`file '${video}'\nduration ${(frames / fps).toFixed(9)}`);
    }
    await fs.writeFile(path.join(directory, "scenes.txt"), playlist.join("\n") + "\n", "utf8");
    return { shots: playlist.length, illustrations: scenes.length, acted: true };
  }
  if (scenes.every(scene => scene.performance)) {
    if (!encodeFrames) throw new BookIllustrationQualityError("Restart Phoenix to finish the saved animated scenes.");
    return prepareBookActionFrames({directory,scenes,cues,duration,width,height,fps,onStage,encodeFrames,encodeActionShot});
  }
  const phraseStarts = phraseCues.map(cue => Math.round(cue.start * fps));
  const sceneCuts = scenes.map((_, index) => bookShotCuts(cuts[index], cuts[index + 1], phraseStarts, fps));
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
    const extraAngles = new Map<number, string>();
    // Spend at most two spare image requests after all essential shots are ready.
    // A missing optional close-up can safely use a tighter angle on checked art.
    const longest = scenes.map((scene, index) => ({ scene, index, length: cuts[index + 1] - cuts[index] }))
      .filter(({ length, index }) => length >= 10 * fps && sceneCuts[index].length > 2)
      .sort((a, b) => b.length - a.length).slice(0, 2);
    if (!story && phraseCues.length) for (const { scene, index } of longest) {
      const [, start, end] = sceneCuts[index];
      const action = normalize(phraseCues.filter(cue => cue.start >= (start - .5) / fps && cue.start < end / fps)
        .map(cue => cue.text).join(" "));
      if (!action) continue;
      const angle = "book-shot-" + (index + 1) + "-angle";
      const angleFile = path.join(directory, angle + ".jpg");
      const marker = path.join(directory, angle + ".json");
      await onStage("Preparing a closer view · " + scene.title);
      try {
        const original = await fs.readFile(path.join(directory, "book-shot-" + (index + 1) + ".jpg"));
        const key = hash(JSON.stringify(["book-angle-v1", action, scene.visualPrompt, hash(original), width, height]));
        const size = await fs.stat(angleFile).then(info => info.size).catch(() => 0);
        const saved = size > 0 && size < 2_000_000 ? await fs.readFile(angleFile) : null;
        const savedMarker = await fs.readFile(marker, "utf8").then(line => JSON.parse(line)).catch(() => null);
        let picture: Buffer;
        if (saved && savedMarker?.key === key && savedMarker?.sha === hash(saved) && !resemblesEarlierShot(await signature(saved))) picture = saved;
        else {
          settings ??= requireBookIllustrationSettings();
          const reference = await sharp(original).resize(448, 448, { fit: "inside" }).jpeg({ quality: 77 }).toBuffer();
          const prompt = "A new close-up in the same original 2D illustrated story. Show only the physical detail or action supported by "
            + JSON.stringify(action) + ". The earlier scene describes the characters and setting: " + JSON.stringify(scene.visualPrompt)
            + ". Use the reference only for character and art continuity. Change the framing and pose. Full-bleed painting, no captions, text, page frame, watermark, or new characters.";
          const generated = await generateBookIllustration(settings, { prompt, seed: randomInt(2_147_483_647), reference });
          picture = await sharp(generated, { limitInputPixels: 4_000_000 }).rotate().resize(width, height, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
          if (resemblesEarlierShot(await signature(picture)) || await hasPaperFooter(sharp, picture)) continue;
          const sample = await sharp(picture).resize(560, 560, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 79 }).toBuffer();
          if (!(await checkBookIllustration(settings, sample, action, scene.visualPrompt!)).matches) continue;
          await fs.writeFile(angleFile + ".part", picture);
          await fs.rename(angleFile + ".part", angleFile);
          await writeAtomicJson(marker, { key, sha: hash(picture) });
        }
        seen.push(await signature(picture));
        extraAngles.set(index, angle + ".jpg");
      } catch {
        break; // Existing checked artwork still lets this part finish at the free quota limit.
      }
    }
    await onStage("Cutting illustrated shots to the narration");
    for (const [index, scene] of scenes.entries()) {
      const filename = "book-shot-" + (index + 1);
      for (let slot = 1; slot < sceneCuts[index].length; slot++) {
        const frames = sceneCuts[index][slot] - sceneCuts[index][slot - 1];
        const video = filename + (slot > 1 ? "-" + slot : "") + ".mp4";
        const extra = slot === 2 ? extraAngles.get(index) : undefined;
        const detail = slot % 2 === 0 && !extra;
        await encodeShot(extra || filename + ".jpg", video, frames, detail ? "pull" : scene.motion || "push", detail);
        timeline.push("file '" + video + "'\nduration " + (frames / fps).toFixed(9));
      }
    }
    await fs.writeFile(path.join(directory,"scenes.txt"),timeline.join("\n")+"\n","utf8");
    return { shots: timeline.length, illustrations: scenes.length + extraAngles.size, acted: false };
  } finally {
    sharp.cache(false);
  }
}
