"""Build the realistic athlete (MPFB2 / MakeHuman) and export it as a skinned GLB.

Requirements (installed outside the repo):
    Blender 4.5 LTS portable         D:/Apps/workbuddy/tools/blender-4.5.9-windows-x64
    MPFB 2.0.18 extension            (extensions.blender.org/add-ons/mpfb)
    makehuman_system_assets (CC0)    installed into MPFB's user data dir

Run:
    blender.exe --background --python scripts/mpfb/build_athlete.py -- [--save-blend] [--render]

Pipeline
    1. MPFB creates the male athlete body (macros: 1.95 m, muscular, lean).
    2. game_engine rig (53 bones) is fitted and skinned with MPFB weights.
    3. Skin / eyes / hair / eyebrows / eyelashes / sneakers come from the CC0
       asset pack; a basketball jersey and shorts are cut from the body mesh
       itself (same topology + weights) and textured procedurally.
    4. Joints are measured and written to athleteShape.js so the Three.js IK
       rig uses the exact same rest pose.

Outputs
    desktop-client/web/assets/athlete/athlete.glb
    scripts/mpfb/athlete_rig.json
    desktop-client/web/src/interaction/athleteShape.js
"""

import json
import math
import os
import struct
import sys
import time
import zlib

import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT, "desktop-client", "web", "assets", "athlete")
OUT_GLB = os.path.join(OUT_DIR, "athlete.glb")
TEX_DIR = os.path.join(ROOT, "scripts", "mpfb", "tex")
OUT_JSON = os.path.join(ROOT, "scripts", "mpfb", "athlete_rig.json")
OUT_JS = os.path.join(ROOT, "desktop-client", "web", "src", "interaction", "athleteShape.js")
LOG_DIR = os.path.join(ROOT, "logs")

BASE_Z = -0.46
TARGET_HEIGHT = 1.95

# MakeHuman phenotype macros: male, young adult, muscular athlete, lean weight.
MACRO = {
    "gender": 1.0,
    "age": 0.56,
    "muscle": 0.82,
    "weight": 0.40,
    "proportions": 0.55,
    "height": 0.673,  # measured: ~1.95 m with gender 1.0 / these macros
    "cupsize": 0.5,
    "firmness": 0.5,
    "race": {"asian": 0.28, "caucasian": 0.52, "african": 0.20},
}

# Mapping humanRig (engine) -> MPFB game_engine bones. Engine "L" is world -X
# (athlete faces +Z); MakeHuman names by the character's own side, hence the
# mirrored suffixes.
BONE_MAP = {
    "hips": "pelvis",
    "spine": "spine_01",
    "chest": "spine_03",
    "neck": "neck_01",
    "head": "head",
    "upperArmL": "upperarm_r", "forearmL": "lowerarm_r", "handL": "hand_r",
    "upperArmR": "upperarm_l", "forearmR": "lowerarm_l", "handR": "hand_l",
    "thighL": "thigh_r", "shinL": "calf_r", "footL": "foot_r",
    "thighR": "thigh_l", "shinR": "calf_l", "footR": "foot_l",
}
EXTRA_JOINTS = {
    "handTipL": "middle_01_r", "handTipR": "middle_01_l",
    "ballL": "ball_r", "ballR": "ball_l",
}

ORANGE = (255, 90, 26, 255)
CREAM = (246, 242, 233, 255)
INK = (22, 24, 29, 255)


def log(*a):
    print("[build]", *a, flush=True)


def mpfb_user_dir():
    return os.path.join(os.environ.get("APPDATA", ""), "Blender Foundation", "Blender", "4.5",
                        "extensions", ".user", "user_default", "mpfb")


def import_mpfb():
    from bl_ext.user_default.mpfb.services import (  # noqa: PLC0415
        HumanService, ObjectService,
    )
    return HumanService, ObjectService


def clean_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images):
        for item in list(coll):
            if item.users == 0:
                coll.remove(item)


def select_only(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


# ---------------------------------------------------------------------------
# Procedural texture helper (pure Python PNG writer, no PIL)
# ---------------------------------------------------------------------------
class Img:
    def __init__(self, w, h, bg=(0, 0, 0, 255)):
        self.w, self.h = w, h
        self.px = bytearray(bytes(bg) * (w * h))

    def put(self, x, y, rgba):
        if 0 <= x < self.w and 0 <= y < self.h:
            i = (y * self.w + x) * 4
            a = rgba[3] / 255.0
            if a >= 1:
                self.px[i:i + 4] = bytes(rgba)
            else:
                for k in range(3):
                    self.px[i + k] = int(self.px[i + k] * (1 - a) + rgba[k] * a)

    def rect(self, x0, y0, x1, y1, rgba):
        for y in range(max(0, int(y0)), min(self.h, int(y1))):
            row = y * self.w * 4
            for x in range(max(0, int(x0)), min(self.w, int(x1))):
                self.put(x, y, rgba)

    def ring(self, x0, y0, x1, y1, t, rgba):
        self.rect(x0, y0, x1, y0 + t, rgba)
        self.rect(x0, y1 - t, x1, y1, rgba)
        self.rect(x0, y0, x0 + t, y1, rgba)
        self.rect(x1 - t, y0, x1, y1, rgba)

    def hline(self, y, rgba):
        self.rect(0, y, self.w, y + 1, rgba)

    def vline(self, x0, x1, rgba):
        for y in range(self.h):
            i = (y * self.w + x0) * 4
            self.px[i:i + (x1 - x0) * 4] = bytes(rgba) * (x1 - x0)

    def mirror_region_x(self, x0, y0, x1, y1):
        w = x1 - x0
        for y in range(max(0, int(y0)), min(self.h, int(y1))):
            i = (y * self.w + x0) * 4
            seg = bytes(self.px[i:i + w * 4])
            out = bytearray(w * 4)
            for k in range(w):
                s0 = (w - 1 - k) * 4
                out[k * 4:k * 4 + 4] = seg[s0:s0 + 4]
            self.px[i:i + w * 4] = out

    def save(self, path):
        raw = b"".join(b"\x00" + bytes(self.px[y * self.w * 4:(y + 1) * self.w * 4]) for y in range(self.h))

        def chunk(tag, data):
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

        png = (b"\x89PNG\r\n\x1a\n"
               + chunk(b"IHDR", struct.pack(">IIBBBBB", self.w, self.h, 8, 6, 0, 0, 0))
               + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(png)


def draw_digit_seven(im, x0, y0, w, h, t, rgba):
    im.rect(x0, y0, x0 + w, y0 + t, rgba)
    for yy in range(int(y0 + t), int(y0 + h)):
        k = (yy - y0 - t) / max(1.0, (h - t))
        cx = x0 + w * (1.0 - 0.60 * k)
        im.rect(cx - t / 2, yy, cx + t / 2, yy + 1, rgba)


def draw_digit_zero(im, x0, y0, w, h, t, rgba):
    cx, cy = x0 + w / 2.0, y0 + h / 2.0
    rx, ry = w / 2.0, h / 2.0
    irx, iry = max(1.0, rx - t), max(1.0, ry - t)
    for yy in range(int(y0), int(y0 + h) + 1):
        oy = (yy - cy) / ry
        iy = (yy - cy) / iry
        for xx in range(int(x0), int(x0 + w) + 1):
            ox = (xx - cx) / rx
            ix = (xx - cx) / irx
            if ox * ox + oy * oy <= 1.0 and ix * ix + iy * iy >= 1.0:
                im.put(xx, yy, rgba)


def make_jersey_texture(path):
    im = Img(1024, 512, INK)
    for y in range(0, 512, 4):
        im.hline(y, (255, 255, 255, 7))
    # Side panels at u = 0.25 / 0.75 with white piping.
    for x in (256, 768):
        im.vline(x - 15, x + 15, ORANGE)
        im.vline(x - 21, x - 17, CREAM)
        im.vline(x + 17, x + 21, CREAM)
    # Collar (top rows, v = 1) and hem (bottom rows, v = 0) trims.
    im.rect(0, 0, 1024, 13, ORANGE)
    im.rect(0, 13, 1024, 16, CREAM)
    im.rect(0, 492, 1024, 512, ORANGE)
    im.rect(0, 488, 1024, 492, CREAM)
    # Back print "07" centred at u = 0.5 (x = 512): orange outline then cream fill.
    # The cylindrical UV runs right-to-left when the back is viewed, so the print
    # is drawn normally and then mirrored inside its own region.
    ox, oy, ow, oh = 352, 148, 146, 190
    gap = 28
    t = 30
    for grow, col in ((12, ORANGE), (0, CREAM)):
        draw_digit_zero(im, ox - grow, oy - grow, ow + 2 * grow, oh + 2 * grow, t, col)
        draw_digit_seven(im, ox + ow + gap - grow, oy - grow, ow + 2 * grow, oh + 2 * grow, t, col)
    # Thin accent line above the number.
    im.rect(392, 108, 632, 116, ORANGE)
    im.mirror_region_x(330, 96, 694, 356)
    im.save(path)
    return path


def make_shorts_texture(path):
    im = Img(512, 256, INK)
    for y in range(0, 256, 4):
        im.hline(y, (255, 255, 255, 8))
    # Side stripes on the outer thighs (u = 0.25 / 0.75).
    for x in (128, 384):
        im.vline(x - 13, x + 13, ORANGE)
        im.vline(x - 3, x + 3, CREAM)
    # Hem band (bottom, v = 0).
    im.rect(0, 243, 512, 256, ORANGE)
    im.rect(0, 236, 512, 240, CREAM)
    # Waistband (top, v = 1).
    im.rect(0, 0, 512, 16, (28, 30, 37, 255))
    im.rect(0, 16, 512, 19, ORANGE)
    im.save(path)
    return path


# ---------------------------------------------------------------------------
# Blender material helper
# ---------------------------------------------------------------------------
def make_material(name, color=(0.8, 0.8, 0.8, 1), tex_path=None, roughness=0.6, alpha=False,
                  normal_path=None, normal_strength=1.0, double_sided=False, specular=0.5):
    mat = bpy.data.materials.new(name)
    mat.use_fake_user = True  # keep alive while MPFB reshuffles datablocks
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if tex_path and os.path.exists(tex_path):
        img = bpy.data.images.load(tex_path, check_existing=True)
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = img
        tex_node.label = "Base Color"
        nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha:
            nt.links.new(tex_node.outputs["Alpha"], bsdf.inputs["Alpha"])
    if normal_path and os.path.exists(normal_path):
        nimg = bpy.data.images.load(normal_path, check_existing=True)
        nimg.colorspace_settings.name = "Non-Color"
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = nimg
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    mat.use_backface_culling = not double_sided
    if alpha:
        try:
            mat.surface_render_method = "DITHERED"
        except Exception:
            pass
        try:
            mat.blend_method = "CLIP"
        except Exception:
            pass
    return mat


def assign_material(ob, mat):
    ob.data.materials.clear()
    ob.data.materials.append(mat)


def set_smooth(ob):
    for poly in ob.data.polygons:
        poly.use_smooth = True


def scaled_texture(src, name, size):
    """Downscale a source texture into scripts/mpfb/tex (keeps repo inputs lean)."""
    os.makedirs(TEX_DIR, exist_ok=True)
    dst = os.path.join(TEX_DIR, name)
    img = bpy.data.images.load(src, check_existing=False)
    if img.size[0] != size or img.size[1] != size:
        img.scale(size, size)
    img.filepath_raw = dst
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    return dst


def load_asset(HumanService, rel_path, basemesh, asset_type):
    """Attach an mhclo asset (eyes / hair / eyebrows / eyelashes / shoes)."""
    path = os.path.join(mpfb_user_dir(), rel_path)
    return HumanService.add_mhclo_asset(path, basemesh, asset_type=asset_type, subdiv_levels=0,
                                        material_type="MAKESKIN")


def apply_modifier(ob, name):
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier=name)


def move_to_ground(armature, body):
    """Shift the rig so the lowest body vertex sits on z = 0."""
    from bl_ext.user_default.mpfb.services import ObjectService  # noqa: PLC0415
    lowest_local = ObjectService.get_lowest_point(body)
    mw = body.matrix_world
    lowest_world = mw.translation.z + mw.to_scale().z * lowest_local
    armature.location.z -= lowest_world
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# Cloth shells cut from the body mesh (jersey / shorts)
# ---------------------------------------------------------------------------
def build_shell(name, body, arm, selector, offset_fn, uv_fn, material):
    import bmesh

    me = body.data.copy()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)

    wm = body.matrix_world.copy()
    bone_names = {b.name for b in arm.data.bones}
    gname = [g.name for g in body.vertex_groups]
    vw = []
    for v in body.data.vertices:
        d = {}
        for g in v.groups:
            n = gname[g.group]
            if n in bone_names and g.weight > 0:
                d[n] = g.weight
        vw.append(d)

    bm = bmesh.new()
    bm.from_mesh(me)
    orig = bm.verts.layers.int.new("orig")
    for v in bm.verts:
        v[orig] = v.index
    dead = []
    for f in bm.faces:
        c = wm @ f.calc_center_median()
        fw = {}
        for v in f.verts:
            for k, w in vw[v[orig]].items():
                fw[k] = fw.get(k, 0.0) + w
        n = len(f.verts)
        fw = {k: w / n for k, w in fw.items()}
        if not selector(c, fw):
            dead.append(f)
    if dead:
        bmesh.ops.delete(bm, geom=dead, context="FACES")
    bm.normal_update()

    zs = [(wm @ v.co).z for v in bm.verts]
    zmin, zmax = min(zs), max(zs)
    for v in bm.verts:
        c = wm @ v.co
        v.co += v.normal * offset_fn(c)
    orig_idx = [v[orig] for v in bm.verts]
    bm.to_mesh(me)
    bm.free()
    log(f"shell {name}: verts {len(me.vertices)} polys {len(me.polygons)} z {zmin:.3f}..{zmax:.3f}")

    # Vertex groups (copied from the body so the shell deforms identically).
    used = set()
    for oi in orig_idx:
        used.update(vw[oi].keys())
    groups = {n: obj.vertex_groups.new(name=n) for n in used}
    for ni, oi in enumerate(orig_idx):
        for k, w in vw[oi].items():
            groups[k].add([ni], w, "REPLACE")

    # UVs (cylindrical; seam-safe wrapping per polygon). Drop the body's own UV
    # layers first, otherwise the glTF exporter keeps exporting those instead.
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    uv_layer = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        uvs = []
        for li in poly.loop_indices:
            wi = me.loops[li].vertex_index
            c = wm @ me.vertices[wi].co
            u, v = uv_fn(c, zmin, zmax)
            uvs.append([u, max(0.0, min(1.0, v))])
        us = [uv[0] for uv in uvs]
        if max(us) - min(us) > 0.5:
            for uv in uvs:
                if uv[0] < 0.5:
                    uv[0] += 1.0
        for li, uv in zip(poly.loop_indices, uvs):
            uv_layer.data[li].uv = uv

    me.materials.clear()
    me.materials.append(material)
    for poly in me.polygons:
        poly.use_smooth = True

    obj.parent = arm
    obj.matrix_parent_inverse = body.matrix_parent_inverse.copy()
    obj.location = (0.0, 0.0, 0.0)
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return obj


def make_shells(body, arm, joint, mats):
    """Cut a basketball jersey and shorts from the athlete body."""

    def jersey_sel(c, fw):
        if c.z < 0.93 or c.z > 1.70:
            return False
        if fw.get("head", 0) > 0.25 or fw.get("neck_01", 0) > 0.55:
            return False
        if c.z > 1.655:  # horizontal crew-neck cut around the neck base
            return False
        torso = sum(fw.get(b, 0) for b in ("pelvis", "spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r"))
        arm_w = 0.0
        for side in ("l", "r"):
            sh, el = joint["upperarm_" + side], joint["lowerarm_" + side]
            ax = (el - sh).normalized()
            d = (c - sh).dot(ax)
            if d < 0.175:
                arm_w += fw.get("upperarm_" + side, 0)
        return (torso + arm_w) > 0.5

    def jersey_off(c):
        # tucked-in fit: the hem sits just inside the shorts waistband
        return 0.022

    def jersey_uv(c, zmin, zmax):
        u = 0.5 + math.atan2(c.x, c.y - 0.01) / (2 * math.pi)
        v = (c.z - 0.93) / (1.67 - 0.93)
        return u, v

    jersey = build_shell("AthleteJersey", body, arm, jersey_sel, jersey_off, jersey_uv, mats["jersey"])

    def shorts_sel(c, fw):
        if c.z < 0.67 or c.z > 1.10:
            return False
        # drop arms / hands that hang beside the hips in the A-pose
        arm_w = sum(fw.get(b + side, 0) for side in ("l", "r")
                    for b in ("upperarm_", "lowerarm_", "hand_", "finger"))
        if arm_w > 0.08:
            return False
        # everything else in the band (hips + both legs) is cloth, so the seat
        # and crotch stay watertight - no skin gap at the back seam
        return (fw.get("pelvis", 0) + fw.get("thigh_l", 0) + fw.get("thigh_r", 0)) > 0.2

    def shorts_off(c):
        # always a touch outside the jersey (0.022) so the hem stays tucked in
        t = max(0.0, min(1.0, (1.10 - c.z) / (1.10 - 0.69)))
        return 0.024 + 0.032 * (t ** 1.2)

    def shorts_uv(c, zmin, zmax):
        u = 0.5 + math.atan2(c.x, c.y - 0.0) / (2 * math.pi)
        v = (c.z - 0.69) / (1.10 - 0.69)
        return u, v

    shorts = build_shell("AthleteShorts", body, arm, shorts_sel, shorts_off, shorts_uv, mats["shorts"])
    return [jersey, shorts]


# ---------------------------------------------------------------------------
# Optional Blender preview (off by default; Eevee is slow on some machines)
# ---------------------------------------------------------------------------
def render_previews(armature, body, prefix, views=None):
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    except Exception:
        scene.render.engine = "CYCLES"
        scene.cycles.samples = 24
    scene.render.resolution_x = 720
    scene.render.resolution_y = 960
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.045, 0.05, 0.06, 1)
    bg.inputs["Strength"].default_value = 0.7
    top = max((body.matrix_world @ v.co).z for v in body.data.vertices)
    center = Vector((0, 0, top * 0.52))

    def add_light(name, loc, energy, size=3.0, color=(1, 1, 1)):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.size = size
        data.color = color
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (Vector(center) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return ob

    add_light("Key", (-2.2, -3.0, 3.0), 420, 2.5, (1.0, 0.97, 0.93))
    add_light("Fill", (2.6, -2.2, 1.9), 160, 3.0, (0.82, 0.9, 1.0))
    add_light("Rim", (1.2, 2.6, 2.7), 260, 2.0, (1.0, 0.95, 0.9))
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    views = views or [
        ("front", (0, -4.1, top * 0.55), (0, 0, top * 0.52), 52),
        ("head", (0.35, -1.05, top * 0.82), (0, 0, top * 0.86), 62),
    ]
    os.makedirs(LOG_DIR, exist_ok=True)
    for name, loc, target, lens in views:
        cam.location = loc
        cam_data.lens = lens
        cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        path = os.path.join(LOG_DIR, f"{prefix}_{name}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        log("rendered", path)


# ---------------------------------------------------------------------------
def bone_world(arm, name):
    b = arm.data.bones[name]
    return arm.matrix_world @ b.head_local


def to_engine(p):
    """Blender (Z-up, faces -Y) -> engine world (Three Y-up, faces +Z)."""
    return [round(p.x, 5), round(p.z, 5), round(BASE_Z - p.y, 5)]


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    do_render = "--render" in args
    HumanService, ObjectService = import_mpfb()

    clean_scene()
    t0 = time.time()
    UD = mpfb_user_dir()
    os.makedirs(TEX_DIR, exist_ok=True)

    # ------------------------------------------------------------ textures
    skin_tex = scaled_texture(os.path.join(UD, "skins", "young_caucasian_male", "young_lightskinned_male_diffuse.png"),
                              "skin_diffuse.png", 1024)
    eye_tex = scaled_texture(os.path.join(UD, "eyes", "materials", "brown_eye.png"), "eye_brown.png", 512)
    hair_src = os.path.join(UD, "hair", "short04", "short04_diffuse.png")
    hair_tex = os.path.join(UD, "hair", "short04", "short04_diffuse.png")
    shoes_tex = os.path.join(UD, "clothes", "shoes06", "shoes06_diffuse.png")
    jersey_tex = make_jersey_texture(os.path.join(TEX_DIR, "jersey.png"))
    shorts_tex = make_shorts_texture(os.path.join(TEX_DIR, "shorts.png"))
    log("textures ready in", round(time.time() - t0, 1), "s")

    # ------------------------------------------------------------ human
    body = HumanService.create_human(
        mask_helpers=True, detailed_helpers=True, extra_vertex_groups=False,
        feet_on_ground=True, scale=0.1, macro_detail_dict=MACRO,
    )
    if body.data.shape_keys:
        select_only(body)
        bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
    top_z = max(v.co.z for v in body.data.vertices)
    log("body verts", len(body.data.vertices), "height", round(top_z, 4))

    # ------------------------------------------------------------ rig
    arm = HumanService.add_builtin_rig(body, "game_engine", import_weights=True)
    log("rig", arm.name, "bones", len(arm.data.bones))
    bpy.context.view_layer.update()
    joint = {n: bone_world(arm, b) for n, b in {**BONE_MAP, **EXTRA_JOINTS}.items()}
    joint.update({b: bone_world(arm, b) for b in
                  ("upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r",
                   "thigh_l", "thigh_r", "calf_l", "calf_r", "pelvis", "spine_01", "spine_03", "neck_01")})

    # ------------------------------------------------------------ materials
    mats = {
        "skin": make_material("AthleteSkin", tex_path=skin_tex, roughness=0.52, specular=0.42),
        "eye": make_material("AthleteEye", tex_path=eye_tex, roughness=0.18, specular=0.7),
        "hair": make_material("AthleteHair", tex_path=hair_tex, roughness=0.6, alpha=True, double_sided=True),
        "brows": make_material("AthleteBrows", tex_path=os.path.join(UD, "eyebrows", "eyebrow001", "eyebrow001.png"),
                               roughness=0.72, alpha=True, double_sided=True),
        "lashes": make_material("AthleteLashes", tex_path=os.path.join(UD, "eyelashes", "eyelashes01", "eyelashes01.png"),
                                roughness=0.72, alpha=True, double_sided=True),
        "shoes": make_material("AthleteShoes", tex_path=shoes_tex, roughness=0.55, specular=0.45),
        "jersey": make_material("AthleteJersey", tex_path=jersey_tex, roughness=0.82, specular=0.35),
        "shorts": make_material("AthleteShorts", tex_path=shorts_tex, roughness=0.84, specular=0.32),
    }
    assign_material(body, mats["skin"])

    assets = []
    # Shoes are a fitted mhclo asset (must be attached before the mask is applied).
    try:
        shoes = load_asset(HumanService, "clothes/shoes06/shoes06.mhclo", body, "Clothes")
        assign_material(shoes, mats["shoes"])
        set_smooth(shoes)
        assets.append(shoes)
        log("shoes", shoes.name, "verts", len(shoes.data.vertices))
    except Exception as exc:  # noqa: BLE001
        log("shoes failed", exc)

    for label, rel, mat_key, asset_type in (
        ("eyes", "eyes/high-poly/high-poly.mhclo", "eye", "eyes"),
        ("hair", "hair/short04/short04.mhclo", "hair", "hair"),
        ("brows", "eyebrows/eyebrow001/eyebrow001.mhclo", "brows", "eyebrows"),
        ("lashes", "eyelashes/eyelashes01/eyelashes01.mhclo", "lashes", "eyelashes"),
    ):
        try:
            ob = load_asset(HumanService, rel, body, asset_type)
            assign_material(ob, mats[mat_key])
            set_smooth(ob)
            assets.append(ob)
            log(label, ob.name, "verts", len(ob.data.vertices))
        except Exception as exc:  # noqa: BLE001
            log(label, "failed", exc)

    # Drop the helper geometry now that every mhclo asset is fitted.
    mask_mod = next((m for m in body.modifiers if m.type == "MASK"), None)
    if mask_mod:
        apply_modifier(body, mask_mod.name)
    set_smooth(body)
    move_to_ground(arm, body)
    bpy.context.view_layer.update()

    # Joints after grounding (world space, Blender Z-up).
    joint = {n: bone_world(arm, b) for n, b in {**BONE_MAP, **EXTRA_JOINTS}.items()}
    joint.update({b: bone_world(arm, b) for b in
                  ("upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r",
                   "thigh_l", "thigh_r", "calf_l", "calf_r", "pelvis", "spine_01", "spine_03", "neck_01")})

    # ------------------------------------------------------------ jersey + shorts
    clothes = []
    try:
        clothes = make_shells(body, arm, joint, mats)
    except Exception as exc:  # noqa: BLE001
        log("shells failed", exc)

    # ------------------------------------------------------------ measurements
    world = {k: joint[k] for k in BONE_MAP}
    rest = {k: to_engine(world[k]) for k in BONE_MAP}
    top_vertex = max((body.matrix_world @ v.co).z for v in body.data.vertices)
    log("final height (m):", round(top_vertex, 4))

    def vec(key, base):
        return Vector(rest[key]) - Vector(rest[base])

    dirs = {"upperArm": {}, "forearm": {}, "hand": {}, "thigh": {}, "shin": {}, "foot": {}}
    for side in ("L", "R"):
        dirs["upperArm"][side] = tuple(round(c, 5) for c in vec(f"forearm{side}", f"upperArm{side}").normalized())
        dirs["forearm"][side] = tuple(round(c, 5) for c in vec(f"hand{side}", f"forearm{side}").normalized())
        tip = Vector(to_engine(joint[f"handTip{side}"]))
        dirs["hand"][side] = tuple(round(c, 5) for c in (tip - Vector(rest[f"hand{side}"])).normalized())
        dirs["thigh"][side] = tuple(round(c, 5) for c in vec(f"shin{side}", f"thigh{side}").normalized())
        dirs["shin"][side] = tuple(round(c, 5) for c in vec(f"foot{side}", f"shin{side}").normalized())
        ball = Vector(to_engine(joint[f"ball{side}"]))
        f = ball - Vector(rest[f"foot{side}"])
        f.y = 0
        dirs["foot"][side] = tuple(round(c, 5) for c in f.normalized())

    # Mirror-average left/right so the engine rig is symmetric (negate X only).
    for group in dirs.values():
        m = [(abs(group["L"][0]) + abs(group["R"][0])) * 0.5,
             (group["L"][1] + group["R"][1]) * 0.5,
             (group["L"][2] + group["R"][2]) * 0.5]
        norm = math.sqrt(sum(c * c for c in m)) or 1.0
        m = [round(c / norm, 5) for c in m]
        group["L"] = (-m[0], m[1], m[2])
        group["R"] = (m[0], m[1], m[2])

    out = {"source": "MPFB 2.0.18 / MakeHuman game_engine rig (CC0 assets)",
           "baseZ": BASE_Z, "totalHeight": round(top_vertex, 4),
           "rest": rest, "dirs": dirs, "boneMap": BONE_MAP}
    with open(OUT_JSON, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2)

    js = "// Generated by scripts/mpfb/build_athlete.py from the MPFB athlete rig.\n"
    js += "// Rest pose captured from the MakeHuman game_engine skeleton (metres, Y up, facing +Z).\n"
    js += f"export const TOTAL_HEIGHT = {round(top_vertex, 4)};\n"
    js += "export const REST = " + json.dumps(rest) + ";\n"
    js += "export const DIRS = " + json.dumps(dirs) + ";\n"
    with open(OUT_JS, "w", encoding="utf-8") as fh:
        fh.write(js)

    # ------------------------------------------------------------ export
    os.makedirs(OUT_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in [arm, body, *assets, *clothes]:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=True,
        export_apply=True, export_animations=False, export_skins=True,
        export_yup=True, export_materials="EXPORT", export_image_format="WEBP",
        export_image_quality=82, export_tangents=False, export_normals=True,
        export_texcoords=True, export_def_bones=False,
    )
    log("exported", OUT_GLB, round(os.path.getsize(OUT_GLB) / 1e6, 2), "MB")

    if "--save-blend" in args:
        blend = os.path.join(ROOT, "scripts", "mpfb", "athlete_source.blend")
        bpy.ops.wm.save_as_mainfile(filepath=blend)
        log("saved", blend)

    if do_render:
        try:
            render_previews(arm, body, "mpfb_preview")
        except Exception as exc:  # noqa: BLE001
            log("render failed", exc)

    log("done in", round(time.time() - t0, 1), "s")


if __name__ == "__main__":
    main()
