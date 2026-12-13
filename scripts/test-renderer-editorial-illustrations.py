"""Inspect the shipped original renderer with existing Pillow, without provider imports."""
import hashlib
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


def shipped_renderer():
    fixture = Path(__file__).with_name("test-renderer-news-policy.py")
    spec = importlib.util.spec_from_file_location("news_policy_fixture", fixture)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    namespace = {"__name__": "shipped_editorial_renderer"}
    # This module imports stdlib only; media/provider imports live inside their own functions.
    exec(compile(module.added_source("app/services/phoenix_storyboard.py"), "shipped-editorial-renderer", "exec"), namespace)
    return namespace


class TestEditorialIllustrations(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.renderer = shipped_renderer()

    def test_every_original_subject_renders_a_detailed_disclosed_rgb_image_at_both_aspects(self):
        from PIL import Image
        with tempfile.TemporaryDirectory(prefix="phoenix-editorial-image-test-") as directory:
            fingerprints = set()
            for subject in sorted(self.renderer["_EDITORIAL_SUBJECTS"]):
                for size in ((360, 640), (640, 360)):
                    filename = Path(directory) / f"{subject}-{size[0]}.png"
                    self.renderer["render_editorial_illustration"]({"kind": "editorial-2d-v1", "subject": subject, "label": "Illustration"}, "Synthetic neutral verification sentence.", filename, size)
                    with Image.open(filename) as image:
                        self.assertEqual(image.size, size)
                        self.assertEqual(image.mode, "RGB")
                        self.assertGreater(len(image.getcolors(size[0]*size[1]) or []), 70)
                        self.assertGreater(len(set(image.crop((20, 15, 170, 60)).getdata())), 10, "Visible Illustration disclosure contains type, not a blank badge")
                    fingerprints.add(hashlib.sha256(filename.read_bytes()).hexdigest())
            self.assertEqual(len(fingerprints), 18, "Each subject and aspect has its own original composition")

    def test_illustration_changes_the_visible_object_with_the_spoken_context(self):
        from PIL import Image, ImageChops
        cases = [
            ("transport", "Rail services were paused.", "The airport suspended flights."),
            ("transport", "Rail services were paused.", "The bridge remained closed to road traffic."),
            ("weather", "Forecasters warned of storms.", "The region remains under an extreme heat warning."),
        ]
        with tempfile.TemporaryDirectory(prefix="phoenix-editorial-context-") as directory:
            for subject, earlier, later in cases:
                with self.subTest(scene=later):
                    illustration = {"kind": "editorial-2d-v1", "subject": subject, "label": "Illustration"}
                    paths = [Path(directory) / f"scene-{index}.png" for index in range(2)]
                    for filename, speech in zip(paths, (earlier, later)):
                        self.renderer["render_editorial_illustration"](illustration, speech, filename, (360, 640))
                    with Image.open(paths[0]) as first, Image.open(paths[1]) as second:
                        changed = ImageChops.difference(first.crop((60, 160, 300, 460)), second.crop((60, 160, 300, 460)))
                        self.assertGreater(sum(pixel != (0, 0, 0) for pixel in changed.getdata()), 5000)

    def test_jewellery_context_changes_from_discovery_to_handover_and_payoff(self):
        from PIL import Image
        scenes = ["Gold jewellery turned up in a wooded area.", "The family handed the jewellery to police.",
                  "The children can keep the gold jewellery."]
        colors, digests = set(), set()
        with tempfile.TemporaryDirectory(prefix="phoenix-illustrated-news-") as temporary:
            for index, text in enumerate(scenes):
                picture = Path(temporary) / f"{index}.png"
                self.renderer["render_editorial_illustration"]({"kind": "editorial-2d-v1", "subject": "documents", "label": "Illustration"}, text, picture, (360, 640))
                with Image.open(picture) as image:
                    self.assertGreater(sum(pixel == (220, 146, 47) for pixel in image.getdata()), 150)
                    colors.add(image.getpixel((30, 340)))
                digests.add(hashlib.sha256(picture.read_bytes()).hexdigest())
        self.assertEqual(len(colors), 3)
        self.assertEqual(len(digests), 3)


    def test_encoded_scene_moves_the_object_against_a_fixed_background(self):
        from PIL import Image, ImageChops, ImageStat
        with tempfile.TemporaryDirectory(prefix="phoenix-animated-news-") as directory:
            root = Path(directory)
            first, clip = root / "scene.png", root / "scene.mp4"
            resolution = (360, 640)
            narration = "Their family handed the gold jewellery to police."
            illustration = {"kind": "editorial-2d-v1", "subject": "documents", "label": "Illustration"}
            self.renderer["render_editorial_illustration"](illustration, narration, first, resolution)
            ffmpeg = subprocess.check_output(["node", "-p", "require('@ffmpeg-installer/ffmpeg').path"],
                                            cwd=Path(__file__).resolve().parent.parent, text=True, timeout=10).strip()
            shot = {"illustration": illustration, "narration": narration, "path": str(first),
                    "start": 0, "end": 1.7, "sourceStart": 0, "playbackRate": 1}
            with patch.dict(self.renderer, {"_shot_cache_directory": lambda: root / "cache"}):
                self.renderer["render_timeline"]([shot], clip, resolution, ffmpeg)
            frames = []
            for index, second in enumerate((.07, 1.37)):
                thumbnail = root / f"motion-{index}.png"
                subprocess.run([ffmpeg, "-v", "error", "-ss", str(second), "-i", str(clip), "-frames:v", "1", str(thumbnail)],
                               check=True, capture_output=True, timeout=15)
                with Image.open(thumbnail) as frame:
                    frames.append(frame.convert("RGB"))
            changed = ImageChops.difference(*frames)
            self.assertGreater(sum(ImageStat.Stat(changed.crop((42, 175, 312, 414))).mean), 11)
            self.assertLess(sum(ImageStat.Stat(changed.crop((20, 15, 170, 65))).mean), 5)

    def test_painted_jpeg_is_verified_and_intercut_with_an_animated_detail(self):
        import base64
        from io import BytesIO
        from types import SimpleNamespace
        from PIL import Image, ImageChops, ImageStat

        with tempfile.TemporaryDirectory(prefix="phoenix-painted-report-") as directory:
            root = Path(directory)
            data = BytesIO()
            Image.new("RGB", (360, 640), "#7D3868").save(data, format="JPEG")
            pixels = data.getvalue()
            art = SimpleNamespace(section=0, digest=hashlib.sha256(pixels).hexdigest(), jpeg=base64.b64encode(pixels).decode())
            painting = self.renderer["verified_painted_scene"](art, root)
            self.assertEqual(Path(painting).read_bytes(), pixels)
            with self.assertRaisesRegex(ValueError, "could not be verified"):
                self.renderer["verified_painted_scene"](SimpleNamespace(**{**vars(art), "digest": "a" * 64}), root)
            existing, result = root / "illustration.png", root / "result.mp4"
            illustration = {"kind": "editorial-2d-v1", "subject": "documents", "label": "Illustration"}
            speech = "Their family handed the gold jewellery to police."
            self.renderer["render_editorial_illustration"](illustration, speech, existing, (360, 640))
            ffmpeg = subprocess.check_output(["node", "-p", "require('@ffmpeg-installer/ffmpeg').path"],
                                            cwd=Path(__file__).resolve().parent.parent, text=True, timeout=10).strip()
            shot = {"illustration": illustration, "narration": speech, "path": str(existing), "paintingPath": painting,
                    "paintingHash": art.digest, "start": 0, "end": 3.8, "sourceStart": 0, "playbackRate": 1}
            with patch.dict(self.renderer, {"_shot_cache_directory": lambda: root / "cache"}):
                self.renderer["render_timeline"]([shot], result, (360, 640), ffmpeg)
            frames = []
            for index, second in enumerate((.45, 1.8, 2.95)):
                picture = root / f"frame-{index}.png"
                subprocess.run([ffmpeg, "-v", "error", "-ss", str(second), "-i", str(result), "-frames:v", "1", str(picture)],
                               check=True, capture_output=True, timeout=15)
                with Image.open(picture) as frame:
                    frames.append(frame.convert("RGB"))
            red, green, blue = frames[0].getpixel((180, 200))
            self.assertGreater(red, green + 35)
            self.assertGreater(blue, green + 24)
            self.assertGreater(sum(ImageStat.Stat(ImageChops.difference(*frames[1:]).crop((30, 160, 320, 430))).mean), 7)

    def test_full_motion_keeps_the_painting_present_and_moves_only_local_details(self):
        from PIL import Image, ImageChops, ImageDraw, ImageStat

        with tempfile.TemporaryDirectory(prefix="phoenix-full-painted-news-") as directory:
            root = Path(directory)
            picture, clip = root / "painted.jpg", root / "scene.mp4"
            size = (360, 640)
            with Image.new("RGB", size, "#604079") as canvas:
                pencil = ImageDraw.Draw(canvas)
                pencil.rounded_rectangle((115, 213, 257, 440), 19, fill="#C7A84E")
                for y in range(237, 422, 20):
                    pencil.line((135, y, 235, y - 10), fill="#573F45", width=4)
                pencil.ellipse((151, 335, 223, 390), fill="#6E466D", outline="#ECE198", width=9)
                canvas.save(picture, quality=95)
            digest = hashlib.sha256(picture.read_bytes()).hexdigest()
            ffmpeg = subprocess.check_output(["node", "-p", "require('@ffmpeg-installer/ffmpeg').path"],
                                             cwd=Path(__file__).resolve().parent.parent, text=True, timeout=10).strip()
            shot = {"illustration": {"kind": "editorial-2d-v1", "subject": "documents", "label": "Illustration"},
                    "narration": "The glass jar held gold jewellery.", "path": str(picture),
                    "paintingHash": digest, "editorialMotion": "painted-editorial-motion-v1",
                    "start": 0, "end": 2.39, "sourceStart": 0, "playbackRate": 1}
            with patch.dict(self.renderer, {"_shot_cache_directory": lambda: root / "cache"}):
                self.renderer["render_timeline"]([shot], clip, size, ffmpeg)
                with self.assertRaisesRegex(ValueError, "artwork changed"):
                    self.renderer["render_timeline"]([{**shot, "paintingHash": "0" * 64}], clip, size, ffmpeg)
            frames = []
            for index, second in enumerate((.12, .94, 2.26)):
                path = root / f"frame-{index}.png"
                subprocess.run([ffmpeg, "-v", "error", "-ss", str(second), "-i", str(clip), "-frames:v", "1", str(path)],
                               check=True, capture_output=True, timeout=15)
                with Image.open(path) as frame:
                    frames.append(frame.convert("RGB"))
            for frame in frames:
                red, green, blue = frame.getpixel((12, 300))
                self.assertGreater(blue, green + 35, "The same painted background remains for the entire beat")
            delta = ImageChops.difference(frames[0], frames[2])
            self.assertGreater(sum(ImageStat.Stat(delta.crop((135, 248, 238, 420))).mean), 6)
            self.assertLess(sum(ImageStat.Stat(delta.crop((6, 96, 35, 525))).mean), 2)
            self.assertLess(sum(ImageStat.Stat(delta.crop((9, 8, 125, 55))).mean), 4)

    def test_exact_metadata_rejects_fabricated_images_prompts_and_unlabelled_depictions(self):
        valid = {"kind": "editorial-2d-v1", "subject": "legal", "label": "Illustration"}
        self.assertEqual(self.renderer["editorial_illustration"](valid), valid)
        for value in ({**valid, "prompt": "fake event photograph"}, {**valid, "subject": "people"}, {**valid, "label": "News footage"}, None):
            with self.assertRaisesRegex(ValueError, "Invalid original editorial"):
                self.renderer["editorial_illustration"](value)

    def test_verified_reference_photo_fits_and_has_a_visible_label_in_the_rendered_frame(self):
        from PIL import Image
        name = "Mallard_drake_preening_(158415201).jpg"
        still = {"id": 73646009, "title": "Mallard drake preening", "width": 960, "height": 643,
                 "url": f"https://upload.wikimedia.org/wikipedia/commons/thumb/0/0e/{name}/960px-{name}",
                 "sourcePage": f"https://commons.wikimedia.org/wiki/File:{name}", "creator": "Sample photographer", "licence": "CC0 1.0"}
        self.assertEqual(self.renderer["approved_wikimedia_still"](still), still)
        with self.assertRaises(ValueError):
            self.renderer["approved_wikimedia_still"]({**still, "width": 800})
        with tempfile.TemporaryDirectory(prefix="phoenix-reference-frame-") as directory:
            root = Path(directory)
            source, output, frame = root / "photo.jpg", root / "video.mp4", root / "frame.png"
            Image.new("RGB", (960, 643), "#45855A").save(source)
            resolution = (360, 640)
            labelled = self.renderer["compose_reference_photo"](str(source), resolution)
            shot = {"still": still, "visualLabel": "Reference photo", "path": labelled,
                    "start": 0, "end": .5, "sourceStart": 0, "playbackRate": 1}
            ffmpeg = subprocess.check_output(["node", "-p", "require('@ffmpeg-installer/ffmpeg').path"],
                                            cwd=Path(__file__).resolve().parent.parent, text=True, timeout=10).strip()
            with patch.dict(self.renderer, {"_shot_cache_directory": lambda: root / "cache"}):
                self.renderer["render_timeline"]([shot], output, resolution, ffmpeg)
            subprocess.run([ffmpeg, "-v", "error", "-i", str(output), "-frames:v", "1", str(frame)], check=True, capture_output=True, timeout=15)
            with Image.open(frame) as image:
                self.assertEqual(image.size, resolution)
                self.assertGreater(sum(all(channel > 190 for channel in pixel) for pixel in image.crop((0, 0, 180, 70)).convert("RGB").getdata()), 20)
                red, green, blue = image.convert("RGB").getpixel((180, 320))
                self.assertGreater(green, max(red, blue) + 30)

    def test_concat_resolves_existing_shots_beside_a_forward_slash_manifest(self):
        with tempfile.TemporaryDirectory(prefix="phoenix-editorial-concat-test-") as temporary:
            root = Path(temporary)
            source, encoder = root / "original.png", root / "encoder-fixture"
            source.write_bytes(b"fixture original image")
            encoder.write_bytes(b"fixture encoder identity")
            concatenated = []
            def render(arguments, **_kwargs):
                destination = Path(arguments[-1])
                if "-frames:v" in arguments:
                    frames = int(arguments[arguments.index("-frames:v") + 1])
                    destination.write_bytes(b"fixture encoded frames")
                    return subprocess.CompletedProcess(arguments, 0, stdout=f"frame={frames}\n".encode(), stderr=b"")
                manifest = arguments[arguments.index("-i") + 1]
                self.assertNotIn("\\", manifest, "Windows FFmpeg resolves relative concat entries only with a forward-slash manifest URL")
                manifest = Path(manifest)
                self.assertEqual(manifest.read_text(encoding="utf-8"), "file 'shot-000.mp4'\n")
                self.assertTrue((manifest.parent / "shot-000.mp4").is_file(), "Rendered shots remain beside the manifest until concatenation")
                concatenated.append(True)
                destination.write_bytes(b"fixture combined video")
                return subprocess.CompletedProcess(arguments, 0, stdout=b"", stderr=b"")
            shot = {"start": 0, "end": 2/30, "sourceStart": 0, "path": str(source), "playbackRate": 1}
            with patch.dict(self.renderer, {"_shot_cache_directory": lambda: root / "cache"}), patch.object(self.renderer["subprocess"], "run", side_effect=render):
                self.renderer["render_timeline"]([shot], str(root / "result.mp4"), (64, 64), str(encoder))
            self.assertEqual(concatenated, [True])

    def test_video_proof_rejects_laptop_and_unsafe_output_before_media_imports(self):
        script = Path(__file__).with_name("verify-news-illustrations.py")
        with tempfile.TemporaryDirectory(prefix="phoenix-news-guard-test-") as temporary:
            existing = Path(temporary) / "phoenix-news-quality-existing"
            existing.mkdir()
            cases = [({}, "only on an isolated CI runner"),
                     ({"CI": "true", "PHOENIX_NEWS_PROOF_DIR": "relative"}, "absolute isolated"),
                     ({"CI": "true", "PHOENIX_NEWS_PROOF_DIR": str(existing)}, "must be new and outside"),
                     ({"CI": "true", "PHOENIX_NEWS_PROOF_DIR": str(script.parent.parent / "phoenix-news-quality-guard")}, "must be new and outside")]
            for changes, message in cases:
                environment = {key: value for key, value in os.environ.items() if key not in ("CI", "PHOENIX_NEWS_PROOF_DIR")}
                result = subprocess.run([sys.executable, "-B", str(script)], env={**environment, **changes}, capture_output=True, text=True, timeout=10)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertNotIn("ModuleNotFoundError", result.stderr, "Path/CI guards run before media package imports")


if __name__ == "__main__":
    unittest.main(verbosity=2)
