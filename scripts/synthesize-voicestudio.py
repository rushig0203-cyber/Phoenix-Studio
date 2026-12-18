"""One bounded, offline VoiceStudio-engine narration. No server or GPU required."""
import argparse
import importlib.metadata
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import wave

REVISION = "724fb5abbf5502583fb520898d45929e62f02c0b"
RATE = 44100
WINDOW = RATE // 100  # 10 ms


def read_plan(filename):
    source = Path(filename)
    if source.stat().st_size > 128 * 1024:
        raise ValueError("Narration plan is too large")
    plan = json.loads(source.read_text(encoding="utf8"))
    captions = plan.get("captions")
    if plan.get("version") not in (1, 2) or plan.get("language") not in ("en", "hi"):
        raise ValueError("Invalid narration language or plan version")
    if not isinstance(captions, list) or not 1 <= len(captions) <= 250:
        raise ValueError("Invalid bounded narration phrases")
    if any(not isinstance(text, str) or not text.strip() or len(text) > 300 for text in captions):
        raise ValueError("Invalid narration phrase")
    if sum(map(len, captions)) > 14000:
        raise ValueError("Narration exceeds the local voice limit")
    if plan["version"] == 1:
        plan.update(phraseSizes=[1] * len(captions), voice="M1")
    sizes = plan.get("phraseSizes")
    if (plan.get("voice") not in ("M1", "F2") or not isinstance(sizes, list)
            or any(type(n) is not int or n <= 0 for n in sizes)
            or sum(sizes) != len(captions)):
        raise ValueError("Invalid voice or narration grouping")
    cursor = 0
    for size in sizes:
        if len(" ".join(captions[cursor:cursor + size])) > 300:
            raise ValueError("Spoken phrase exceeds the local voice limit")
        cursor += size
    return plan


def speech_bounds(audio):
    """Keep room for quiet consonants, trim only silence at the two edges."""
    import numpy as np
    padded = np.pad(audio, (0, -len(audio) % WINDOW))
    energy = np.sqrt(np.mean(padded.reshape(-1, WINDOW) ** 2, axis=1))
    threshold = max(.0002, min(.004, float(energy.max()) * .01))
    voiced = np.flatnonzero(energy > threshold)
    if not voiced.size:
        raise ValueError("Voice engine returned silent audio")
    first = max(0, int(voiced[0]) - 8)
    end = min(energy.size, int(voiced[-1]) + 13)
    return audio[first * WINDOW:end * WINDOW], energy[first:end]


def caption_cuts(lines, energy, samples):
    """Estimate internal caption breaks at nearby quiet points, never split audio.

    The SDK supplies a waveform for the whole sentence, not word timestamps.
    Keep the original measured start and end for each complete utterance.
    """
    import numpy as np
    if len(lines) == 1:
        return [0, samples]
    weights = [sum(1 + min(10, sum(c.isalnum() for c in word)) * .18
                   for word in line.split()) for line in lines]
    total, elapsed = sum(weights), 0
    quiet = np.convolve(energy, np.array([.25, .5, .25]), mode="same")
    reference = max(float(np.percentile(energy, 75)), .0002)
    guard = min(int(.8 * RATE), samples // (len(lines) * 2))
    cuts = [0]
    for i, weight in enumerate(weights[:-1]):
        elapsed += weight
        earliest = cuts[-1] + guard
        latest = samples - (len(lines) - i - 1) * guard
        target = max(earliest, min(latest, int(samples * elapsed / total)))
        radius = min(round(.32 * RATE), guard)
        start = (max(earliest, target - radius) + WINDOW - 1) // WINDOW
        stop = min(latest, target + radius) // WINDOW
        if stop >= start and radius > 0:
            offsets = np.arange(start, stop + 1)
            scores = np.minimum(1., quiet[offsets] / reference) + ((offsets * WINDOW - target) / radius) ** 2
            target = int(offsets[np.argmin(scores)]) * WINDOW
        cuts.append(target)
    return cuts + [samples]


def watch_parent(parent_pid):
    import psutil
    # Watch both Phoenix and the Windows venv redirector. PID identity checks
    # prevent a reused PID from keeping a cancelled voice worker alive.
    try:
        parents = [psutil.Process(parent_pid), psutil.Process(os.getppid())]
        while all(parent.is_running() and parent.status() != psutil.STATUS_ZOMBIE for parent in parents):
            time.sleep(.5)
    except psutil.Error:
        pass
    os._exit(3)


def synthesize(plan, model, output, timing):
    if Path(model).name != REVISION:
        raise ValueError("The approved pinned Supertonic-3 snapshot is required")
    if importlib.metadata.version("supertonic") != "1.3.1":
        raise ValueError("Expected VoiceStudio's verified supertonic 1.3.1 SDK")
    import numpy as np
    from supertonic import TTS

    tts = TTS(model="supertonic-3", model_dir=model, auto_download=False,
              intra_op_num_threads=1, inter_op_num_threads=1)
    style = tts.get_voice_style(voice_name=plan["voice"])
    destination = Path(output)
    fd, partial = tempfile.mkstemp(prefix=".voicestudio-", suffix=".wav", dir=destination.parent)
    os.close(fd)
    cues = []
    frames = 0
    try:
        with wave.open(partial, "wb") as writer:
            writer.setnchannels(1)
            writer.setsampwidth(2)
            writer.setframerate(RATE)
            cursor = 0
            for size in plan["phraseSizes"]:
                lines = plan["captions"][cursor:cursor + size]
                text = " ".join(lines)
                cursor += size
                audio, _ = tts.synthesize(text=text, voice_style=style, lang=plan["language"],
                                          total_steps=8, speed=1.0, silence_duration=.08, verbose=False)
                audio = np.asarray(audio, dtype=np.float32).reshape(-1)
                if not 2205 <= audio.size <= RATE * 40 or not np.isfinite(audio).all():
                    raise ValueError("Voice engine returned invalid audio")
                audio, energy = speech_bounds(audio)
                cuts = caption_cuts(lines, energy, audio.size)
                for line, start, end in zip(lines, cuts, cuts[1:]):
                    cues.append({"text": line, "start": (frames + start) / RATE, "end": (frames + end) / RATE})
                frames += audio.size
                if frames > RATE * 300:
                    raise ValueError("Narration exceeded 300 seconds")
                writer.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
                if cursor < len(plan["captions"]):
                    pause = int(RATE * (.06 if text.rstrip('”"’').endswith((".", "!", "?", "।", "॥")) else .015))
                    writer.writeframes(b"\0\0" * pause)
                    frames += pause
        record = {"source": "voicestudio-phrase-boundaries", "seconds": frames / RATE,
                  "phraseCount": len(plan["phraseSizes"]),
                  "captionBreaks": "waveform-estimates" if any(n > 1 for n in plan["phraseSizes"]) else "phrase-boundaries",
                  "voice": plan["voice"], "language": plan["language"], "cues": cues}
        Path(timing).write_text(json.dumps(record, ensure_ascii=False), encoding="utf8")
        os.replace(partial, destination)
    finally:
        Path(partial).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    for name in ("plan", "output", "timing", "model"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--parent-pid", type=int)
    args = parser.parse_args()
    if args.parent_pid:
        threading.Thread(target=watch_parent, args=(args.parent_pid,), daemon=True).start()
    synthesize(read_plan(args.plan), args.model, args.output, args.timing)


if __name__ == "__main__":
    main()
