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

    def test_layered_scene_has_independent_decoded_motion(self):
        import base64
        import hashlib
        import importlib.util
        import subprocess
        import sys
        import tempfile
        from pathlib import Path
        from types import SimpleNamespace
        from unittest.mock import patch

        from PIL import Image, ImageChops, ImageDraw, ImageStat

        fixture = Path(__file__).with_name("test-renderer-news-policy.py")
        spec = importlib.util.spec_from_file_location("layer_motion_fixture", fixture)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.compositor = SimpleNamespace()
        exec(compile(module.added_source("app/services/phoenix_layered_motion.py"), "shipped-layered-motion", "exec"), vars(self.compositor))
        self.ffmpeg = subprocess.check_output(["node", "-p", "require('@ffmpeg-installer/ffmpeg').path"],
                                              cwd=Path(__file__).resolve().parent.parent, text=True, timeout=10).strip()

        with tempfile.TemporaryDirectory(prefix="phoenix-layered-news-") as workspace:
            root = Path(workspace)
            background, original, sprite, video = (root / filename for filename in ("base.jpg", "art.jpg", "sprite.png", "test.mp4"))
            size = (360, 640)
            with Image.new("RGB", size, (43, 66, 84)) as picture:
                draw = ImageDraw.Draw(picture)
                for y in range(100, 640, 23):
                    for x in range(0, 355, 29):
                        draw.line((x, y + 5, x + 19, y), fill=(45 + x % 30, 69 + y % 31, 105), width=3)
                picture.save(background, quality=95)
            with Image.new("RGB", size, "#BD96CE") as picture:
                picture.save(original, quality=95)
            with Image.new("RGBA", (150, 93)) as cutout:
                draw = ImageDraw.Draw(cutout)
                draw.polygon([(10, 46), (50, 9), (89, 35), (128, 24), (139, 56), (92, 76), (49, 65)], fill=(248, 154, 37, 255))
                draw.ellipse((110, 38, 120, 48), fill=(30, 20, 5, 255))
                cutout.save(sprite)

            background_bytes, cutout_bytes = background.read_bytes(), sprite.read_bytes()
            motion = SimpleNamespace(background=base64.b64encode(background_bytes).decode(), sprite=base64.b64encode(cutout_bytes).decode(),
                                     digest=hashlib.sha256(background_bytes + cutout_bytes).hexdigest(),
                                     placement=(220, 381, 400, 212), mode="glide")
            self.assertRaisesRegex(ValueError, "motion layers|moving layers", self.renderer["verified_layered_scene"],
                                   SimpleNamespace(section=1, motion=SimpleNamespace(**{**vars(motion), "digest": "0" * 64})), root)
            layers = self.renderer["verified_layered_scene"](SimpleNamespace(section=0, motion=motion), root)
            self.assertEqual(layers["motionLayerHash"], motion.digest)
            self.assertEqual(Path(layers["motionBackgroundPath"]).name, "editorial-backdrop-000.jpg")
            self.assertEqual(Path(layers["motionSpritePath"]).name, "editorial-sprite-000.png")
            shot = {"illustration": {"kind": "editorial-2d-v1", "subject": "documents", "label": "Illustration"},
                    "narration": "The bird glided past the trees.", "path": str(original),
                    "paintingHash": hashlib.sha256(original.read_bytes()).hexdigest(), "editorialMotion": "painted-editorial-motion-v1",
                    "start": 0, "end": 2.47, "sourceStart": 0, "playbackRate": 1, **layers}
            with patch.dict(self.renderer, {"_shot_cache_directory": lambda: root / "cache"}), \
                    patch.dict(sys.modules, {"app.services.phoenix_layered_motion": self.compositor}):
                cache = self.renderer["_ShotCache"](self.ffmpeg)
                first_key = cache.key(shot, 74, size)
                self.assertTrue(first_key)
                self.assertNotEqual(first_key, cache.key({**shot, "motionMode": "lift"}, 74, size))
                self.assertNotEqual(first_key, cache.key({**shot, "motionPlacement": (282, 381, 400, 212)}, 74, size))
                self.renderer["render_timeline"]([shot], video, size, self.ffmpeg)
                Path(layers["motionSpritePath"]).write_bytes(b"tampered cached asset")
                with self.assertRaisesRegex(ValueError, "motion layers changed"):
                    self.renderer["render_timeline"]([shot], root / "invalid.mp4", size, self.ffmpeg)

            frames = []
            try:
                for index, stamp in enumerate((.12, 1.24, 2.34)):
                    decoded = root / f"frame-{index}.png"
                    subprocess.run([self.ffmpeg, "-v", "error", "-threads", "1", "-ss", str(stamp), "-i", str(video), "-frames:v", "1", str(decoded)],
                                   check=True, capture_output=True, timeout=20)
                    with Image.open(decoded) as image:
                        frames.append(image.convert("RGB"))
                def center(frame):
                    points = [index % size[0] for index, (red, green, blue) in enumerate(frame.getdata())
                              if red > 190 and 80 < green < 183 and blue < 95]
                    self.assertGreater(len(points), 1800)
                    return sum(points) / len(points)
                early, middle, late = map(center, frames)
                self.assertGreater(middle - early, 13)
                self.assertGreater(late - middle, 13)
                with ImageChops.difference(frames[0], frames[-1]) as difference:
                    for bounds in ((35, 90, 320, 220), (35, 410, 320, 590), (5, 5, 110, 65)):
                        with difference.crop(bounds) as unchanged:
                            self.assertLess(sum(ImageStat.Stat(unchanged).mean), 2.5)
            finally:
                for picture in frames:
                    picture.close()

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
