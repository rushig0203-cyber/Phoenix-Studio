import manifest from "../../assets/music/lofi-cc0-v1/manifest.json";
import type { StockRecordingSelection } from "./stockMusicLibrary";

/** Editorial cues from the retained story, independent of the subtitle layout. */
export function storySoundProfile(text: string) {
  const journey = /\b(?:chase[ds]?|escap\w*|lung\w*|race[ds]?|storm\w*|cyclone|rescu\w*|trapped|rushed|danger\w*|snapped|adventur\w*|lightning|hurr\w*|thunder\w*)\b|तूफान|तूफ़ान|भागा|गरज|बिजली|दौड़|जाल|साहस|खतरा/iu;
  const reflective = /\b(?:slept|dream\w*|nightfall|stars?|moon\w*|whisper\w*|quiet\w*|gentl\w*|peace\w*|sunset|lonely|grief|lost)\b|रात|चाँद|शांत|सपना|सो गया|अकेल|उदास|दुःख/iu;
  if (journey.test(text)) return { mood: "journey", voice: "M1" } as const;
  if (reflective.test(text)) return { mood: "reflective", voice: "F2" } as const;
  return { mood: "warm", voice: "F2" } as const;
}

/** Adapt only the instrumental's starting point. Never move speech or cuts to fit music. */
export function fitStoryBed(bed: StockRecordingSelection, cuts: number[]) {
  if (bed.timing !== "onset-v1" || !cuts.length) return bed;
  const track = manifest.recordings.find(item => item.id === bed.trackId);
  if (!track || !track.onsets.seconds.includes(bed.offsetSeconds)) return bed;
  const score = (offset: number) => cuts.reduce((sum, time) => {
    const local = (time + offset) % track.durationSeconds;
    return sum + Math.min(.5, ...track.onsets.seconds.map(hit => Math.abs(hit - local)));
  }, 0);
  let offsetSeconds = bed.offsetSeconds, best = score(offsetSeconds);
  for (const start of track.onsets.seconds) {
    if (start < .2 || start > 12) continue;
    const distance = score(start);
    if (distance < best - .01) { best = distance; offsetSeconds = start; }
  }
  return { ...bed, offsetSeconds };
}

export type StorySoundEvent = { kind: "pebble" | "splash" | "snap" | "flutter" | "paw"; at: number };

/** Original, quiet sound effects for specific frame events. Leave every other sample silent. */
export function storyEffectsWav(seconds: number, events: StorySoundEvent[]) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 210 || events.length > 64) throw new Error("Invalid book sound timeline.");
  const rate = 24000, count = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + count * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(count * 2, 40);
  for (const { kind, at } of events) {
    if (!Number.isFinite(at) || at < 0 || at >= seconds) throw new Error("Book sound event falls outside the retained scene.");
    const first = Math.round(rate * at);
    let seed = first + 1, air = 0;
    for (let i = first; i < Math.min(count, first + rate * .45); i++) {
      const t = (i - first) / rate;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      air += (noise - air) * .17;
      const tone = (hz: number) => Math.sin(2 * Math.PI * hz * t);
      const sound = kind === "pebble" ? (.11 * tone(1240) + .08 * tone(1900) + .05 * noise) * Math.exp(-32 * t)
        : kind === "splash" ? (.09 * tone(400 + 1600 * t) * Math.exp(-16 * t) + .18 * air) * Math.exp(-11 * t)
        : kind === "snap" ? .28 * noise * Math.exp(-64 * t) + .1 * tone(240 - t * 250) * Math.exp(-23 * t)
        : kind === "paw" ? (.16 * tone(98 - t * 130) + .21 * air) * Math.exp(-18 * t)
        : .18 * air * Math.sin(Math.PI * t / .45) * (.5 + .5 * tone(9));
      const address = 44 + i * 2;
      const level = wav.readInt16LE(address) + Math.round(sound * Math.min(1, t * 1000) * 32767);
      wav.writeInt16LE(Math.max(-32767, Math.min(32767, level)), address);
    }
  }
  return wav;
}
