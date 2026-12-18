"""Verify the shipped News action renderer without models, network, or providers."""
from pathlib import Path
import types, json, hashlib, unittest, ast, tempfile, base64
from PIL import Image, ImageChops, ImageStat
patch=(Path(__file__).resolve().parent.parent/"integrations"/"moneyprinterturbo-local.patch").read_text(encoding="utf-8")
lines=[];selected=False
for line in patch.splitlines():
    if line.startswith("diff --git "): selected=line=="diff --git a/app/services/phoenix_news_action.py b/app/services/phoenix_news_action.py"
    elif selected and line.startswith("+") and not line.startswith("+++"):lines.append(line[1:])
module=types.ModuleType("shipped_news_action")
exec(compile("\n".join(lines),"shipped-news-action","exec"),module.__dict__)
story_lines=[]; selected=False
for line in patch.splitlines():
    if line.startswith("diff --git "): selected=line=="diff --git a/app/services/phoenix_storyboard.py b/app/services/phoenix_storyboard.py"
    elif selected and line.startswith("+") and not line.startswith("+++"):story_lines.append(line[1:])
tree=ast.parse("\n".join(story_lines))
keep=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in ("verified_action_scene","verify_saved_motion_layers")]
assert len(keep)==2
admission={"Path":Path,"hashlib":hashlib,"_file_digest":lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()}
exec(compile(ast.Module(body=keep,type_ignores=[]),"shipped-action-admission","exec"),admission)
def recipe(kind,count=1):
    value={"version":1,"kind":kind,"count":count,"phase":0,"evidence":"The verified source describes this subject."}
    value["digest"]=hashlib.sha256(json.dumps(value,separators=(",",":")).encode()).hexdigest()
    return value
class ActionTests(unittest.TestCase):
    def test_generated_video_is_bound_to_approved_image_and_exact_bytes(self):
        data=b"\x00\x00\x00\x18ftypisom"+b"x"*128
        digest=hashlib.sha256(data).hexdigest(); painting="a"*64
        combined=hashlib.sha256((painting+digest).encode()).hexdigest()
        art=types.SimpleNamespace(section=0,digest=painting,action=None,actionDigest=combined,
            video=types.SimpleNamespace(base64=base64.b64encode(data).decode(),sha256=digest,seconds=4))
        with tempfile.TemporaryDirectory() as directory:
            shot=admission["verified_action_scene"](art,directory)
            self.assertEqual(shot["motionLayerProtocol"],"generated-video-v1")
            self.assertEqual(Path(shot["path"]).read_bytes(),data)
            admission["verify_saved_motion_layers"]({**shot,"paintingHash":painting})
            Path(shot["path"]).write_bytes(data+b"changed")
            with self.assertRaises(ValueError):admission["verify_saved_motion_layers"]({**shot,"paintingHash":painting})
            art.actionDigest="f"*64
            with self.assertRaises(ValueError):admission["verified_action_scene"](art,directory)
    def test_generated_video_rejects_non_mp4_oversized_and_invalid_encoding(self):
        with tempfile.TemporaryDirectory() as directory:
            for data in (b"x"*128,b"\x00\x00\x00\x18ftypisom"+b"x"*(5*1024*1024)):
                digest=hashlib.sha256(data).hexdigest(); painting="a"*64
                art=types.SimpleNamespace(section=0,digest=painting,action=None,
                    actionDigest=hashlib.sha256((painting+digest).encode()).hexdigest(),
                    video=types.SimpleNamespace(base64=base64.b64encode(data).decode(),sha256=digest,seconds=4))
                with self.assertRaises(ValueError):admission["verified_action_scene"](art,directory)
    def test_exact_recipe_is_checked_and_tamper_rejected(self):
        a=recipe("rainfall",1); art="a"*64
        combined=hashlib.sha256((art+a["digest"]).encode()).hexdigest()
        self.assertEqual(module.validate_action(a,art,combined)["count"],1)
        a["count"]=2
        with self.assertRaises(ValueError):module.validate_action(a,art,combined)
    def test_all_actions_redraw_objects_with_fixed_camera(self):
        with Image.new("RGB",(576,1024),"#837c63") as plate:
            for kind in module.KINDS:
                a=recipe(kind,6 if kind=="calendar" else 1)
                with module.action_frame(plate,.4,6,a,"The verified subject changed.") as first, module.action_frame(plate,3.7,6,a,"The verified subject changed.") as later:
                    self.assertEqual(first.size,plate.size)
                    # Full-width translucent rain may change sparse pixels in
                    # this corner. The painted setting retains its colours.
                    self.assertLess(max(ImageStat.Stat(ImageChops.difference(first.crop((0,0,70,250)),later.crop((0,0,70,250)))).mean),4)
                    self.assertIsNotNone(ImageChops.difference(first.crop((40,300,540,950)),later.crop((40,300,540,950))).getbbox(),kind)
    def test_other_actions_require_a_checked_generated_video_instead_of_flat_objects(self):
        with Image.new("RGB",(576,1024),"#837c63") as plate:
            for kind in ("calendar","jewellery","applications","network","conveyor"):
                with self.assertRaises(ValueError):module.action_frame(plate,1,6,recipe(kind),"The verified subject changed.")
    def test_flood_preserves_painted_style_without_house_or_opaque_surface_panel(self):
        with Image.new("RGB",(576,1024),"#837c63") as plate:
            with module.action_frame(plate,2,6,recipe("rainfall"),"The street was flooded.") as frame:
                delta=ImageChops.difference(plate.crop((110,350,470,880)),frame.crop((110,350,470,880)))
                self.assertLess(max(ImageStat.Stat(delta).mean),12)
                for x,y in ((160,450),(260,520),(380,650)):
                    self.assertLess(max(abs(a-b) for a,b in zip(plate.getpixel((x,y)),frame.getpixel((x,y)))),45)
    def test_landscape_drawings_keep_aspect(self):
        with Image.new("RGB",(1024,576),"#837c63") as plate:
            with module.action_frame(plate,2,6,recipe("rainfall"),"The street was flooded.") as frame:
                self.assertEqual(frame.size,plate.size)
                self.assertLess(max(abs(a-b) for a,b in zip(frame.getpixel((0,0)),plate.getpixel((0,0)))),20)
    def test_water_particle_at_bottom_edge_does_not_sample_outside_the_canvas(self):
        # At phase 0 / frame 7, one foam centre is h-0.01. Rounding it to h
        # used to crash the full report despite passing sampled previews.
        with Image.new("RGB",(482,858),"#837c63") as plate:
            with module.action_frame(plate,7/15,6,recipe("rainfall"),"The street flooded.") as frame:
                self.assertEqual(frame.size,plate.size)
if __name__=="__main__":unittest.main()
