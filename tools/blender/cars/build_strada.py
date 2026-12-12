"""Build the Strada V8 (mid-engine V8 supercar) GLB and editable .blend from the SF90 scan.

Normalizes the raw scan (`cars/sf90_pink_glossy_clean_glass.glb`) to the game's metric frame
(Blender `+X right, +Y forward, +Z up` -> glTF `export_yup=True`: `+X right, +Y up, -Z forward`),
smooths the photogrammetry roof spike, convex-splits glass panes from opaque A-pillars/gaskets,
replaces the baked pink texture with canonical `Strada_*` materials + `strada_maps/` PBR maps,
adds aero trim, optics, twin upper-diffuser exhausts, `Strada_ExteriorCabin` (with mid-mounted
twin-turbo V8 visible under the rear glass), staggered 5-twin-spoke wheels with cross-drilled
carbon-ceramic discs, stationary Brembo-style calipers, and BVH raytraced `COLOR_0` vertex AO.

Usage (headless):
    blender --background --python tools/blender/cars/build_strada.py -- tools/blender/cars/strada_maps src/assets/cars/strada.glb
"""
import argparse
import importlib.util
import json
import math
import random
import struct
import sys
sys.dont_write_bytecode = True
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
SRC_GLB = REPO / 'cars' / 'sf90_pink_glossy_clean_glass.glb'
DEFAULT_MAPS = HERE / 'strada_maps'
DEFAULT_OUT_GLB = REPO / 'src' / 'assets' / 'cars' / 'strada.glb'
DEFAULT_OUT_BLEND = HERE / 'strada.blend'

# Reuse watertight MeshBuilder from build_tokyo_sedan.py without duplicating geometry primitives.
_sedan_spec = importlib.util.spec_from_file_location('tokyo_sedan', str(HERE / 'build_tokyo_sedan.py'))
_sedan_mod = importlib.util.module_from_spec(_sedan_spec)
_sedan_spec.loader.exec_module(_sedan_mod)
MeshBuilder = _sedan_mod.MeshBuilder

# Raw scan normalization constants measured in Task 1 / cut-zone probes:
# - Raw glTF -> Blender import maps (X_g, Y_g, Z_g) to (X_g, -Z_g, Y_g).
# - Applying 4.50x scale + 180 deg yaw maps raw Blender (x, y, z) to (-4.50*x, -4.50*y, 4.50*z).
# - Centering X (no-mirror midpoint +0.0013 m) and Y (raw axle midpoint -0.1665 m) yields
#   symmetric axles at frontAxleY = +1.2931 m (game Z = -1.2931 m) and rearAxleY = -1.2931 m (game Z = +1.2931 m).
SCAN_SCALE = 4.50
X_SHIFT = -0.0013
Y_SHIFT = +0.1665

# Staggered supercar wheel & brake setup (tucked cleanly inside +/-0.919 m fender lips, bottom at Z = 0).
FRONT_AXLE_Y = +1.2931
REAR_AXLE_Y = -1.2931
FRONT_HALF_TRACK = 0.775
REAR_HALF_TRACK = 0.764
FRONT_RADIUS = 0.352
REAR_RADIUS = 0.365
FRONT_WIDTH = 0.255
REAR_WIDTH = 0.295
RIM_RADIUS = 0.244


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser(description='Build Strada V8 GLB + .blend')
    parser.add_argument('maps_dir', nargs='?', default=str(DEFAULT_MAPS))
    parser.add_argument('out_glb', nargs='?', default=str(DEFAULT_OUT_GLB))
    parser.add_argument('--blend', default=str(DEFAULT_OUT_BLEND))
    return parser.parse_args(argv)


def compact_materials(obj):
    """Drop unused material slots from an object and remap polygon material indices."""
    me = obj.data
    used = sorted({p.material_index for p in me.polygons if p.material_index < len(me.materials)})
    old_indices = [p.material_index for p in me.polygons]
    remap = {old_i: new_i for new_i, old_i in enumerate(used)}
    kept = [me.materials[i] for i in used]
    me.materials.clear()
    for m in kept:
        me.materials.append(m)
    if me.polygons:
        me.polygons.foreach_set('material_index', [remap.get(i, 0) for i in old_indices])


def bake_vertex_ao(obj, num_rays=24, max_dist=1.2, exclude_mat_names=None, unoccluded_mat_names=None):
    """Bake BVH raytraced ambient occlusion into BYTE_COLOR corner attribute `Color` (COLOR_0)."""
    me = obj.data
    exclude_idx = {
        i for i, m in enumerate(me.materials)
        if m and exclude_mat_names and m.name in exclude_mat_names
    }
    unoccluded_idx = {
        i for i, m in enumerate(me.materials)
        if m and unoccluded_mat_names and m.name in unoccluded_mat_names
    }

    # Build BVH excluding transparent glass so light enters cabin/pillar sills cleanly.
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    bm_occ = bm.copy()
    if exclude_idx:
        glass_faces = [f for f in bm_occ.faces if f.material_index in exclude_idx]
        if glass_faces:
            bmesh.ops.delete(bm_occ, geom=glass_faces, context='FACES')
    bvh = BVHTree.FromBMesh(bm_occ)
    bm_occ.free()

    # Determine per-vertex unoccluded override (glass / luminous lenses stay clean 1.0).
    vert_unocc = [False] * len(bm.verts)
    for f in bm.faces:
        if f.material_index in unoccluded_idx:
            for v in f.verts:
                vert_unocc[v.index] = True

    rng = random.Random(42)
    ao = []
    for v in bm.verts:
        if vert_unocc[v.index]:
            ao.append(1.0)
            continue
        n = v.normal.normalized()
        if n.length < 1e-4:
            ao.append(0.85)
            continue
        up = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        origin = v.co + n * 0.003
        hits = 0.0
        for i in range(num_rays):
            phi = math.tau * ((i + rng.random() * 0.5) / num_rays)
            cos_t = math.sqrt((i + 0.5) / num_rays)
            sin_t = math.sqrt(max(0.0, 1.0 - cos_t * cos_t))
            d = (n * cos_t + t1 * (sin_t * math.cos(phi)) + t2 * (sin_t * math.sin(phi))).normalized()
            if d.z < -0.15:
                hits += 0.35
                continue
            loc, _, _, dist = bvh.ray_cast(origin, d, max_dist)
            if loc is not None:
                hits += max(0.15, 1.0 - dist / max_dist)
        ao.append(max(0.20, min(1.0, 1.0 - (hits / num_rays) * 0.72)))

    smoothed = list(ao)
    for _ in range(2):
        nxt = list(smoothed)
        for v in bm.verts:
            if vert_unocc[v.index]:
                nxt[v.index] = 1.0
                continue
            nbrs = [e.other_vert(v).index for e in v.link_edges if not vert_unocc[e.other_vert(v).index]]
            if nbrs:
                nxt[v.index] = smoothed[v.index] * 0.58 + (sum(smoothed[ni] for ni in nbrs) / len(nbrs)) * 0.42
        smoothed = nxt
    bm.free()

    for ca in list(me.color_attributes):
        me.color_attributes.remove(ca)
    ca = me.color_attributes.new(name='Color', type='BYTE_COLOR', domain='CORNER')
    for poly in me.polygons:
        is_bright = poly.material_index in unoccluded_idx
        for li in poly.loop_indices:
            val = 1.0 if is_bright else smoothed[me.loops[li].vertex_index]
            ca.data[li].color = (val, val, val, 1.0)
    idx = me.color_attributes.find('Color')
    me.color_attributes.active_color_index = idx
    me.color_attributes.render_color_index = idx


def make_materials(maps_dir: Path):
    """Create canonical `Strada_*` materials using strictly `strada_maps/` textures."""
    mats = {}

    def load_tex(filename, colorspace):
        img = bpy.data.images.load(str((maps_dir / filename).resolve()), check_existing=True)
        img.colorspace_settings.name = colorspace
        img.pack()
        return img

    def pbr(name, color, metal=0.0, rough=0.5, coat=0.0, coat_rough=0.08,
            emit=None, emit_strength=0.0, alpha=1.0, backface_cull=False,
            base_map=None, rough_map=None, normal_map=None, normal_strength=0.45):
        m = bpy.data.materials.new(name)
        if not getattr(m, 'node_tree', None):
            m.use_nodes = True
        m.diffuse_color = (*color, alpha)
        m.use_backface_culling = backface_cull
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Base Color'].default_value = (*color, 1.0)
        bsdf.inputs['Metallic'].default_value = metal
        bsdf.inputs['Roughness'].default_value = rough
        if 'Coat Weight' in bsdf.inputs:
            bsdf.inputs['Coat Weight'].default_value = coat
        if 'Coat Roughness' in bsdf.inputs:
            bsdf.inputs['Coat Roughness'].default_value = coat_rough
        if emit and 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = (*emit, 1.0)
            bsdf.inputs['Emission Strength'].default_value = emit_strength
        if alpha < 1.0:
            bsdf.inputs['Alpha'].default_value = alpha
            try:
                m.surface_render_method = 'BLENDED'
            except AttributeError:
                m.blend_method = 'BLEND'

        if base_map:
            node = nt.nodes.new('ShaderNodeTexImage')
            node.image = load_tex(base_map, 'sRGB')
            nt.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
        if rough_map:
            node = nt.nodes.new('ShaderNodeTexImage')
            node.image = load_tex(rough_map, 'Non-Color')
            nt.links.new(node.outputs['Color'], bsdf.inputs['Roughness'])
        if normal_map:
            node = nt.nodes.new('ShaderNodeTexImage')
            node.image = load_tex(normal_map, 'Non-Color')
            nmap = nt.nodes.new('ShaderNodeNormalMap')
            nmap.inputs['Strength'].default_value = normal_strength
            nt.links.new(node.outputs['Color'], nmap.inputs['Color'])
            nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

        mats[name] = m
        return m

    pbr('Strada_Paint', (0.85, 0.08, 0.14), metal=0.36, rough=0.16, coat=0.95, coat_rough=0.05)
    pbr('Strada_Carbon', (1.0, 1.0, 1.0), metal=0.20, rough=0.34, coat=0.65, coat_rough=0.09,
        base_map='carbon-albedo.png', normal_map='carbon-normal.png', normal_strength=0.42)
    pbr('Strada_DarkTrim', (0.032, 0.034, 0.038), metal=0.06, rough=0.62)
    pbr('Strada_LampHousing', (0.015, 0.016, 0.020), metal=0.62, rough=0.08, coat=0.88, coat_rough=0.04)
    pbr('Strada_Exhaust_Tip', (0.76, 0.75, 0.74), metal=0.94, rough=0.18, coat=0.20)
    pbr('Strada_Exhaust_Bore', (0.014, 0.012, 0.013), metal=0.05, rough=0.95)
    pbr('Strada_Glass', (0.08, 0.12, 0.16), metal=0.14, rough=0.04, coat=1.0, coat_rough=0.03,
        alpha=0.40, backface_cull=True)
    pbr('Strada_Interior', (0.045, 0.047, 0.052), metal=0.02, rough=0.80)
    pbr('Strada_Alcantara', (0.068, 0.070, 0.078), metal=0.0, rough=0.92)
    pbr('Strada_Engine', (0.72, 0.055, 0.045), metal=0.22, rough=0.42, coat=0.25)
    pbr('Strada_Disc', (1.0, 1.0, 1.0), metal=0.72, rough=1.0,
        base_map='disc-albedo.png', rough_map='disc-rough.png', normal_map='disc-normal.png', normal_strength=0.65)
    pbr('Strada_Caliper', (0.84, 0.06, 0.05), metal=0.32, rough=0.26, coat=0.68, coat_rough=0.08)
    pbr('Strada_Rim', (0.24, 0.25, 0.28), metal=0.88, rough=0.22, coat=0.38, coat_rough=0.10)
    pbr('Strada_Tyre', (1.0, 1.0, 1.0), metal=0.0, rough=1.0,
        base_map='tyre-albedo.png', rough_map='tyre-rough.png', normal_map='tyre-normal.png', normal_strength=0.60)
    pbr('Strada_Headlamp_Lens', (0.94, 0.97, 1.0), metal=0.12, rough=0.08, emit=(0.95, 0.98, 1.0), emit_strength=1.5)
    pbr('Strada_Tail_Lamp', (0.76, 0.02, 0.03), metal=0.10, rough=0.14, coat=0.85, emit=(1.0, 0.06, 0.04), emit_strength=1.7)
    pbr('Strada_Reverse_Lamp', (0.92, 0.94, 0.96), metal=0.10, rough=0.12, emit=(0.96, 0.98, 1.0), emit_strength=0.15)
    return mats


def load_and_normalize_body(src_glb: Path):
    """Import raw SF90 GLB, sample legacy UV tint per face, drop scan wheels, center & clean mesh."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(src_glb))

    body = bpy.data.objects['Body']
    # Capture baked scan texture pixels before deleting car_baked_texture.
    baked_img = bpy.data.images.get('car_baked_texture')
    px = None
    if baked_img:
        w, h = baked_img.size
        px = np.array(baked_img.pixels[:], dtype=np.float32).reshape((h, w, 4))

    # Remove imported wheel/parent objects so only body remains.
    for o in list(bpy.data.objects):
        if o is not body:
            bpy.data.objects.remove(o, do_unlink=True)
    body.parent = None
    body.location = (0.0, 0.0, 0.0)
    body.rotation_euler = (0.0, 0.0, 0.0)
    body.scale = (1.0, 1.0, 1.0)
    body.name = 'body'
    body.data.name = 'Strada_Body_Raw'

    bm = bmesh.new()
    bm.from_mesh(body.data)
    uv_lay = bm.loops.layers.uv.active

    # Transform to centered Blender metric chassis frame (+X right, +Y forward, +Z up).
    for v in bm.verts:
        x, y, z = v.co
        v.co = Vector((-SCAN_SCALE * x + X_SHIFT, -SCAN_SCALE * y + Y_SHIFT, SCAN_SCALE * z))

    # Smoothly flatten the roof photogrammetry spike (|X| < 0.088, Y in [-0.66, -0.14])
    # by fitting local bilinear curvature from clean adjacent roof vertices.
    clean_roof = [
        v.co.copy() for v in bm.verts
        if 0.085 <= abs(v.co.x) <= 0.28 and -0.80 <= v.co.y <= -0.08 and v.co.z > 1.07 and v.co.z <= 1.166
    ]
    for v in bm.verts:
        if abs(v.co.x) < 0.088 and -0.66 < v.co.y < -0.14 and v.co.z > 1.125:
            weights = []
            for p in clean_roof:
                dy = (p.y - v.co.y) * 1.4
                dx = (p.x - v.co.x) * 0.65
                d2 = dx * dx + dy * dy + 1e-4
                weights.append((1.0 / (d2 * d2), p.z))
            w_sum = sum(wt for wt, _ in weights)
            if w_sum > 0.0:
                z_roof = sum(wt * pz for wt, pz in weights) / w_sum + 0.002 * max(0.0, 1.0 - (abs(v.co.x) / 0.088) ** 2)
                v.co.z = min(v.co.z, min(1.1640, z_roof))

    # Smoothly lift any stray photogrammetry underbody/shadow skirt vertices below 0.125 m
    # using a monotonic ramp so rear corner transitions remain crease-free above 0.100 m.
    z_floor_min = 0.0377
    z_ramp_top = 0.125
    z_lifted_min = 0.100
    for v in bm.verts:
        if v.co.z < z_ramp_top:
            t = max(0.0, min(1.0, (v.co.z - z_floor_min) / (z_ramp_top - z_floor_min)))
            v.co.z = z_lifted_min + t * (z_ramp_top - z_lifted_min)

    # Push any inner wheelwell liner vertices safely clear of spinning/steering tyres.
    for ay, wr in ((FRONT_AXLE_Y, FRONT_RADIUS), (REAR_AXLE_Y, REAR_RADIUS)):
        clearance = wr + 0.024
        for v in bm.verts:
            ax = abs(v.co.x)
            if 0.56 < ax < 0.85 and v.co.z > 0.16 and v.co.z < 0.82:
                dy = v.co.y - ay
                dz = v.co.z - wr
                dist = math.hypot(dy, dz)
                if 0.02 < dist < clearance:
                    scale = clearance / dist
                    v.co.y = ay + dy * scale
                    v.co.z = max(0.16, wr + dz * scale)

    bm.normal_update()

    # Sample legacy slot & RGB per face before welding/splitting.
    # Store encoded in custom float layers on faces so weld + split preserve exact provenance!
    lay_slot = bm.faces.layers.int.new('orig_slot')
    lay_lum = bm.faces.layers.float.new('orig_lum')
    lay_pink = bm.faces.layers.float.new('orig_pink')
    for f in bm.faces:
        f[lay_slot] = f.material_index
        if px is not None and uv_lay is not None:
            u = sum(l[uv_lay].uv[0] for l in f.loops) / len(f.loops)
            vv = sum(l[uv_lay].uv[1] for l in f.loops) / len(f.loops)
            ix = int(round((u % 1.0) * (px.shape[1] - 1)))
            iy = int(round((vv % 1.0) * (px.shape[0] - 1)))
            r, g, b = float(px[iy, ix, 0]), float(px[iy, ix, 1]), float(px[iy, ix, 2])
            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            pink = r - max(g, b)
        else:
            lum, pink = (0.5, 0.5) if f.material_index == 0 else (0.05, 0.0)
        f[lay_lum] = lum
        f[lay_pink] = pink

    # Weld split scan seams carefully (50% fewer split verts) while keeping sharp crease normals intact.
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bm.normal_update()

    # Drop all legacy materials & car_baked_texture completely.
    me = bpy.data.meshes.new('Strada_Body')
    bm.to_mesh(me)
    bm.free()
    body.data = me

    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    for img in list(bpy.data.images):
        bpy.data.images.remove(img)

    return body


def split_glass_and_trim(body, mats):
    """Convex-plane clip glass panes (`distance`/`split`) and classify body surfaces into `Strada_*`."""
    # Convex pane half-spaces in Blender chassis space (+X right, +Y forward, +Z up).
    # Positive distance means INSIDE the glass pane.
    windshield_planes = [
        (+0.18, +1.0, 0.0, -0.20),
        (-0.18, +1.0, 0.0, -0.20),
        (-0.28, -1.0, 0.0, +1.15),
        (+0.28, -1.0, 0.0, +1.15),
        (+1.0, -0.15, 0.0, +0.675),
        (-1.0, -0.15, 0.0, +0.675),
        (0.0, 0.0, +1.0, -0.785),    # above cowl lip
    ]

    rear_glass_planes = [
        (0.0, -1.0, 0.0, -0.89),     # y < -0.89 (behind roof trailing edge)
        (0.0, +1.0, 0.0, +1.56),     # y > -1.56 (ahead of rear louver bar)
        # Taper rearward: |x| < 0.43 + 0.11*(y + 0.90) -> |x| - 0.11*y < 0.529
        (+1.0, +0.11, 0.0, +0.529),  # x > -0.529 - 0.11*y (at y=-0.9: -0.430, at y=-1.55: -0.358)
        (-1.0, +0.11, 0.0, +0.529),  # -x + 0.11*y + 0.529 > 0 -> x < 0.529 + 0.11*y
        (0.0, 0.0, +1.0, -0.835),    # upper engine cover only
    ]

    side_panes = []
    for side in (-1, 1):
        # Side window wedge: |x| < 0.81 (never clips mirrors at |x|>0.96),
        # behind A-pillar slant and ahead of C-pillar flying buttress.
        side_panes.append((side, [
            (side, 0.0, 0.0, -0.48),          # |x| > 0.48
            (-side, 0.0, 0.0, +0.81),         # |x| < 0.81 (protects side mirrors)
            (0.0, -1.0, -1.05, +1.36),        # y + 1.05*z < 1.36
            (0.0, +1.0, -0.22, +0.60),        # y - 0.22*z > -0.60 (smoothly traces rear quarter window edge)
            (0.0, -0.04, +1.0, -0.808),       # beltline z > 0.808 + 0.04*y
            (0.0, 0.0, -1.0, +1.088),         # roof rail z < 1.088
        ]))

    def distance(v, plane):
        x, y, z = v[0]
        a, b, c, d = plane
        return a * x + b * y + c * z + d

    def split_poly(poly, plane):
        inside, outside = [], []
        for i, cur in enumerate(poly):
            prev = poly[i - 1]
            dp, dc = distance(prev, plane), distance(cur, plane)
            if (dp > 0) != (dc > 0):
                f = dp / (dp - dc)
                cross = (
                    prev[0].lerp(cur[0], f),
                    prev[1].lerp(cur[1], f),
                )
                inside.append(cross)
                outside.append(cross)
            (inside if dc > 0 else outside).append(cur)
        return inside, outside

    def split_by_planes(pieces, planes):
        for pl in planes:
            nxt = []
            for p_sub in pieces:
                ins, outs = split_poly(p_sub, pl)
                if len(ins) >= 3:
                    nxt.append(ins)
                if len(outs) >= 3:
                    nxt.append(outs)
            pieces = nxt
        return pieces

    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.normal_update()
    lay_slot = bm.faces.layers.int.get('orig_slot')
    lay_lum = bm.faces.layers.float.get('orig_lum')
    lay_pink = bm.faces.layers.float.get('orig_pink')
    uv_lay = bm.loops.layers.uv.active

    # Triangulate first so convex polygon clipping works cleanly on every face.
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.normal_update()

    # Record per-triangle metadata and vertices
    verts, faces, uvs, slots = [], [], [], []

    def emit(poly, mat_name):
        if len(poly) < 3:
            return
        # Drop degenerate slivers
        p0, p1, p2 = poly[0][0], poly[1][0], poly[2][0]
        if (p1 - p0).cross(p2 - p0).length < 1e-8:
            return
        start = len(verts)
        faces.append(tuple(range(start, start + len(poly))))
        for co, uv in poly:
            verts.append(co)
            uvs.append(uv)
        slots.append(mat_name)

    def classify_opaque(poly, orig_slot, orig_lum, orig_pink):
        cx = sum(v[0].x for v in poly) / len(poly)
        cy = sum(v[0].y for v in poly) / len(poly)
        cz = sum(v[0].z for v in poly) / len(poly)
        ax = abs(cx)
        n = Vector((0, 0, 0))
        for i in range(1, len(poly) - 1):
            n += (poly[i][0] - poly[0][0]).cross(poly[i + 1][0] - poly[0][0])
        if n.length > 1e-7:
            n.normalize()

        # Note: CarPaint (orig_slot == 0) has baked scan shadows on hood/doors/fenders; only treat
        # orig_slot == 1 (Trim) or specific explicit geometry zones as dark trim!
        is_trim_slot = (orig_slot == 1)
        is_deep_dark = is_trim_slot or (orig_lum < 0.16 and orig_pink < 0.05)

        # Side mirrors ONLY (door outer skin reaches |x|=0.965 at z=0.60, mirror pods extend |x|>0.97, z>0.68)
        if ax > 0.968 and 0.10 < cy < 0.85 and cz > 0.67:
            if cz > 0.77 and (orig_pink > 0.08 or orig_slot == 0):
                return 'Strada_Paint'
            return 'Strada_DarkTrim'

        # Underbody floorpan (flat bottom)
        if cz < 0.135:
            return 'Strada_DarkTrim'

        # Front splitter & lower intake lip
        if cy > 1.85 and cz < 0.24 and is_deep_dark:
            return 'Strada_Carbon'
        # Front radiator mouth & grilles (strictly below bumper lip at z=0.435)
        if cy > 1.74 and cz < 0.435 and (is_trim_slot or ax < 0.72):
            return 'Strada_DarkTrim'
        # Front headlamp recessed buckets (strictly in pocket below fender crown)
        if cy > 1.80 and 0.49 < cz < 0.595 and 0.50 < ax < 0.80 and is_deep_dark:
            return 'Strada_LampHousing'

        # Crisp plane-split rocker sill carbon skirt line along lower door flank (z < 0.195)
        if ax > 0.70 and -0.94 < cy < 0.90 and cz < 0.195:
            return 'Strada_Carbon'

        # Wheelwell cavities: strictly inboard of outer rounded fender lip (ax < 0.845)
        for ay, wr in ((FRONT_AXLE_Y, FRONT_RADIUS), (REAR_AXLE_Y, REAR_RADIUS)):
            if abs(cy - ay) < 0.44 and cz < 0.745 and ax < 0.845 and math.hypot(cy - ay, cz - wr) < 0.435:
                if abs(n.x) < 0.80 or ax < 0.80:
                    return 'Strada_DarkTrim'

        # Rear fascia & diffuser zones (plane-split along horizontal/angled boundaries -> zero sawtooth edges)
        if cy < -1.80:
            if cz >= 0.835:
                return 'Strada_Paint'
            if 0.680 <= cz < 0.835 and ax < 0.77:
                return 'Strada_LampHousing' if 0.705 <= cz <= 0.815 and 0.24 < ax < 0.73 else 'Strada_DarkTrim'
            if 0.475 <= cz < 0.680:
                return 'Strada_Paint'
            diffuser_half_w = 0.64 - 0.30 * max(0.0, cz - 0.325)
            if 0.325 <= cz < 0.475 and ax < diffuser_half_w:
                return 'Strada_DarkTrim'
            if cz < 0.325 and ax < 0.64:
                return 'Strada_Carbon'
            return 'Strada_Paint'

        # Rear engine deck air vents/louvers strictly behind rear glass header (cy < -0.92)
        if -1.78 < cy < -0.92 and cz > 0.76 and ax < 0.48 and (is_trim_slot or (orig_lum < 0.20 and orig_pink < 0.05)):
            return 'Strada_DarkTrim'

        # Side engine intake pocket ONLY (behind door trailing edge y < -0.52, recessed inside flank)
        if -1.08 < cy < -0.52 and 0.46 < cz < 0.78 and 0.66 < ax < 0.86 and is_deep_dark:
            return 'Strada_DarkTrim'

        # Windshield wiper cowl & A-pillar / side window surrounds ONLY around glass openings
        cowl_y = 1.22 - 0.28 * ax
        if 0.14 < cy <= cowl_y and cz > 0.765 and ax < 0.79:
            if cy > 1.12 - 0.28 * ax or ax > 0.50 or is_deep_dark:
                return 'Strada_DarkTrim'
        if -0.45 < cy <= 0.46 and cz > 0.795 and 0.48 < ax < 0.80 and is_deep_dark:
            return 'Strada_DarkTrim'

        return 'Strada_Paint'

    # Extra trim cut planes so cowl, rocker sills, and rear fascia/diffuser edges split cleanly along smooth lines.
    cowl_cut_planes = [
        (-0.28, -1.0, 0.0, +1.22),
        (+0.28, -1.0, 0.0, +1.22),
    ]
    rocker_cut_planes = [
        (0.0, 0.0, +1.0, -0.195),
    ]
    rear_cut_planes = [
        (0.0, 0.0, +1.0, -0.835),
        (0.0, 0.0, +1.0, -0.680),
        (0.0, 0.0, +1.0, -0.475),
        (0.0, 0.0, +1.0, -0.325),
        (+1.0, 0.0, 0.0, +0.770),
        (-1.0, 0.0, 0.0, +0.770),
        (+1.0, 0.0, +0.30, -(0.64 + 0.30 * 0.325)),
        (-1.0, 0.0, +0.30, -(0.64 + 0.30 * 0.325)),
        (+1.0, 0.0, 0.0, +0.640),
        (-1.0, 0.0, 0.0, +0.640),
    ]

    for f in bm.faces:
        orig_slot = f[lay_slot] if lay_slot else 0
        orig_lum = f[lay_lum] if lay_lum else 0.5
        orig_pink = f[lay_pink] if lay_pink else 0.5
        n_face = f.normal.copy()
        poly = [
            (v.co.copy(), l[uv_lay].uv.copy() if uv_lay else Vector((0.0, 0.0)))
            for v, l in zip(f.verts, f.loops)
        ]
        c = f.calc_center_median()

        # Candidate glass pane clipping ONLY for greenhouse faces (Z > 0.75, -1.65 < Y < 1.25)
        candidate_panes = []
        if c.z > 0.75 and -1.65 < c.y < 1.25:
            if n_face.z > 0.28 and c.y > 0.10:
                candidate_panes.append(windshield_planes)
            if n_face.z > 0.35 and c.y < -0.82:
                candidate_panes.append(rear_glass_planes)
            for side, sp_planes in side_panes:
                if side * n_face.x > 0.20 and side * c.x > 0.42:
                    candidate_panes.append(sp_planes)

        remaining = [poly]
        for planes in candidate_panes:
            scraps = []
            for piece in remaining:
                if any(all(distance(v, pl) <= 0.0 for v in piece) for pl in planes):
                    scraps.append(piece)
                    continue
                clipped = piece
                for pl in planes:
                    clipped, outside = split_poly(clipped, pl)
                    if len(outside) >= 3:
                        scraps.append(outside)
                    if len(clipped) < 3:
                        break
                if len(clipped) >= 3:
                    emit(clipped, 'Strada_Glass')
            remaining = scraps

        # Split curved hood/cowl boundary
        if c.z > 0.74 and 0.85 < c.y < 1.40 and abs(c.x) < 0.74:
            remaining = split_by_planes(remaining, cowl_cut_planes)
        # Split horizontal side rocker sill boundary
        if abs(c.x) > 0.68 and -1.00 < c.y < 0.95 and 0.12 < c.z < 0.28:
            remaining = split_by_planes(remaining, rocker_cut_planes)
        # Split rear fascia / exhaust bay / diffuser boundaries
        if c.y < -1.72 and c.z < 0.90:
            remaining = split_by_planes(remaining, rear_cut_planes)

        for piece in remaining:
            mat_name = classify_opaque(piece, orig_slot, orig_lum, orig_pink)
            emit(piece, mat_name)

    bm.free()

    # Assemble clean body mesh with canonical Strada_* materials.
    mat_order = list(dict.fromkeys(slots))
    me_out = bpy.data.meshes.new('Strada_Body_Shell')
    me_out.from_pydata(verts, [], faces)
    for mname in mat_order:
        me_out.materials.append(mats[mname])
    slot_map = {mname: i for i, mname in enumerate(mat_order)}
    me_out.polygons.foreach_set('material_index', [slot_map[s] for s in slots])
    me_out.polygons.foreach_set('use_smooth', [s != 'Strada_DarkTrim' for s in slots])
    uv_out = me_out.uv_layers.new(name='UVMap')
    uv_out.data.foreach_set('uv', [val for uv in uvs for val in uv])
    me_out.update()

    # Weld split pieces created along clipping seams, remove any occluded interior-facing
    # greenhouse backing polys, project crisp tile UVs on Strada_Carbon, and split sharp creases.
    bm2 = bmesh.new()
    bm2.from_mesh(me_out)
    bmesh.ops.remove_doubles(bm2, verts=bm2.verts, dist=0.0003)
    bm2.normal_update()

    cabin_center = Vector((0.0, -0.15, 0.75))
    glass_idx = slot_map.get('Strada_Glass', -1)
    to_remove = []
    for f in bm2.faces:
        fc = f.calc_center_median()
        outward = fc - cabin_center
        if f.material_index == glass_idx:
            # Remove any inward-facing glass backing so FrontSide glass never tints cockpit sightlines.
            if outward.dot(f.normal) < -0.10:
                to_remove.append(f)
        elif abs(fc.x) < 0.72 and -1.45 < fc.y < 0.95 and 0.78 < fc.z < 1.15:
            # Strip downward/inward interior backing walls inside the cabin canopy while preserving
            # upward-facing exterior cowl/fender surfaces (f.normal.z >= 0.20).
            if f.normal.z < -0.35 or (f.normal.z < 0.20 and outward.dot(f.normal) < -0.25):
                to_remove.append(f)
    if to_remove:
        bmesh.ops.delete(bm2, geom=to_remove, context='FACES')
        bm2.normal_update()
    print(f'STRADA_BACKING_CLEANUP removed={len(to_remove)}')

    project_carbon_uvs_bmesh(bm2, slot_map.get('Strada_Carbon', -1), scale=6.0)

    thresh = math.radians(38.0)
    sharp_edges = [
        e for e in bm2.edges
        if len(e.link_faces) == 2 and (
            e.link_faces[0].material_index != e.link_faces[1].material_index
            or e.calc_face_angle(0.0) > thresh
        )
    ]
    if sharp_edges:
        bmesh.ops.split_edges(bm2, edges=sharp_edges)
    bm2.normal_update()
    bm2.to_mesh(me_out)
    bm2.free()

    body.data = me_out
    bpy.context.view_layer.update()
    return body


def project_carbon_uvs_bmesh(bm, carbon_idx: int, scale: float = 6.0):
    """Project consistent triplanar UVs onto Strada_Carbon faces across body, aero, and cabin."""
    uv_lay = bm.loops.layers.uv.active
    if carbon_idx < 0 or not uv_lay:
        return
    for f in bm.faces:
        if f.material_index == carbon_idx:
            n = f.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            a, b = [i for i in range(3) if i != ax]
            for l in f.loops:
                l[uv_lay].uv = (l.vert.co[a] * scale, l.vert.co[b] * scale)


def project_carbon_uvs_obj(obj, scale: float = 6.0):
    """Apply uniform carbon twill UV projection to an object's Strada_Carbon slot."""
    mats = obj.data.materials
    carbon_idx = next((i for i, m in enumerate(mats) if m and m.name == 'Strada_Carbon'), -1)
    if carbon_idx < 0:
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    project_carbon_uvs_bmesh(bm, carbon_idx, scale=scale)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def cast(obj, origin, direction):
    ok, loc, n, _ = obj.ray_cast(Vector(origin), Vector(direction))
    return (loc, n) if ok else (None, None)


def build_optics_and_exhaust(body, mats, col):
    """Add contoured front aero, C-DRL headlamps, SF90 twin squircle tails, CHMSL & twin exhausts."""
    mb = MeshBuilder()
    bpy.context.view_layer.update()

    # ---- 1. Contoured front carbon splitter lip hugging lower bumper + central aero fin
    splitter_xs = [-0.82, -0.66, -0.42, -0.18, 0.0, 0.18, 0.42, 0.66, 0.82]
    splitter_front = []
    splitter_back = []
    for sx in splitter_xs:
        loc_bot, _ = cast(body, (sx, 2.02 if abs(sx) > 0.5 else 2.15, 0.0), (0.0, 0.0, 1.0))
        loc_fwd, _ = cast(body, (sx, 3.5, 0.19), (0.0, -1.0, 0.0))
        zf = max(0.115, min(0.185, (loc_bot.z - 0.004) if loc_bot else 0.135))
        yf = (loc_fwd.y + 0.025) if loc_fwd else (2.36 - 0.34 * abs(sx))
        splitter_front.append((sx, yf, zf))
        splitter_back.append((sx, yf - 0.22, zf + 0.008))
    splitter_ring_bot = [(x, y, z) for x, y, z in splitter_front] + [(x, y, z) for x, y, z in reversed(splitter_back)]
    splitter_ring_top = [(x, y, z + 0.020) for x, y, z in splitter_front] + [(x, y, z + 0.020) for x, y, z in reversed(splitter_back)]
    mb.loft_solid(
        [splitter_ring_bot, splitter_ring_top],
        'Strada_Carbon', cap_start_mat='Strada_Carbon', cap_end_mat='Strada_Carbon',
    )
    mb.box(0.0, 2.22, 0.24, 0.022, 0.24, 0.18, 'Strada_Carbon', bevel=0.006)  # central intake splitter fin

    # ---- 2. Side carbon aero rocker blades + side intake divider fins
    for s in (-1, 1):
        mb.box(s * 0.87, -0.02, 0.145, 0.075, 1.62, 0.024, 'Strada_Carbon', bevel=0.008)
        mb.box(s * 0.77, -0.58, 0.65, 0.045, 0.18, 0.016, 'Strada_Carbon', bevel=0.005)

    # ---- 3. Front headlamps: recessed gloss-black bucket + twin LED projectors + C-DRL signature blades
    def front_surface(x, z, offset=0.006):
        loc, n = cast(body, (x, 3.5, z), (0.0, -1.0, 0.0))
        if not loc:
            return None
        return loc + n.normalized() * offset

    for s in (-1, 1):
        # Gloss-black recessed lamp pocket ribbon across fender
        stations = []
        for k in range(11):
            t = k / 10.0
            x = s * (0.48 + 0.30 * t)
            zc = 0.525 + 0.055 * t
            h = 0.055 - 0.012 * t
            top = front_surface(x, zc + h * 0.5, 0.004)
            bot = front_surface(x, zc - h * 0.5, 0.004)
            if top and bot:
                stations.append((top, bot))
        if len(stations) >= 2:
            rings = []
            for top, bot in stations:
                r = [
                    tuple(top + Vector((0, 0.006, 0))),
                    tuple(bot + Vector((0, 0.006, 0))),
                    tuple(bot - Vector((0, 0.014, 0))),
                    tuple(top - Vector((0, 0.014, 0))),
                ]
                rings.append(r if s > 0 else list(reversed(r)))
            mb.loft_solid(rings, 'Strada_LampHousing', cap_start_mat='Strada_LampHousing', cap_end_mat='Strada_LampHousing')

        # Twin compact LED projector lenses
        for px, pz, pr in ((0.57, 0.535, 0.017), (0.65, 0.550, 0.016)):
            hit = front_surface(s * px, pz, 0.007)
            if hit:
                mb.lathe(
                    (hit.x, hit.y - 0.008, hit.z),
                    (hit.x, hit.y + 0.008, hit.z),
                    [(0.0, pr + 0.004), (1.0, pr + 0.003)],
                    'Strada_LampHousing', segs=16,
                )
                mb.lathe(
                    (hit.x, hit.y + 0.005, hit.z),
                    (hit.x, hit.y + 0.013, hit.z),
                    [(0.0, pr), (0.7, pr * 0.85), (1.0, pr * 0.45)],
                    'Strada_Headlamp_Lens', segs=16,
                )

        # Signature C-shaped DRL blade sweeping along upper & outer corner
        drl_coords = [
            (0.49, 0.552), (0.56, 0.564), (0.64, 0.578), (0.72, 0.592),
            (0.77, 0.586), (0.78, 0.562), (0.75, 0.538),
        ]
        drl_pts = []
        for dx, dz in drl_coords:
            p = front_surface(s * dx, dz, 0.010)
            if p:
                drl_pts.append(tuple(p))
        if len(drl_pts) >= 2:
            mb.tube_path(drl_pts, 0.0045, 'Strada_Headlamp_Lens', segs=6)

    # ---- 4. Rear fascia: twin SF90 squircle LED rings, reverse lamps, active carbon lip, CHMSL, diffuser, twin exhausts
    def rear_surface(x, z, offset=0.006):
        loc, n = cast(body, (x, -3.5, z), (0.0, 1.0, 0.0))
        if not loc:
            return None
        return loc + n.normalized() * offset

    def squircle_pts(cx, cz, hw, hh, y_bias=0.010):
        pts = []
        steps = 20
        for i in range(steps + 1):
            a = math.tau * i / steps
            ca, sa = math.cos(a), math.sin(a)
            dx = math.copysign(abs(ca) ** 0.55, ca) * hw
            dz = math.copysign(abs(sa) ** 0.55, sa) * hh
            p = rear_surface(cx + dx, cz + dz, y_bias)
            if p:
                pts.append(tuple(p))
        return pts

    # Full-width gloss-black rear fascia bezel framing the 4 squircles + reverse lamps
    fascia_pts = []
    for fx in [-0.74, -0.58, -0.40, -0.20, 0.0, 0.20, 0.40, 0.58, 0.74]:
        p = rear_surface(fx, 0.768, 0.001)
        fascia_pts.append((fx, p.y if p else -1.98))
    mb.loft_solid(
        [[(x, y + dy, z) for x, y in fascia_pts] for dy, z in ((0.03, 0.725), (0.03, 0.810), (-0.006, 0.806), (-0.006, 0.729))],
        'Strada_LampHousing', cap_start_mat='Strada_LampHousing', cap_end_mat='Strada_LampHousing',
    )
    for s in (-1, 1):
        # Twin squircle tail rings per side (inboard + outboard)
        for tx, tz in ((s * 0.41, 0.768), (s * 0.61, 0.764)):
            ring_pts = squircle_pts(tx, tz, 0.064, 0.028, 0.011)
            if len(ring_pts) >= 4:
                mb.tube_path(ring_pts, 0.0062, 'Strada_Tail_Lamp', segs=6)
        # Inboard white reverse lamp element
        rev = rear_surface(s * 0.25, 0.768, 0.009)
        if rev:
            mb.box(rev.x, rev.y, rev.z, 0.044, 0.014, 0.020, 'Strada_Reverse_Lamp', bevel=0.004)

    # Rear decklip active carbon spoiler blade + center CHMSL brake bar
    lip_pts = [(-0.62, -1.91), (-0.36, -1.98), (0.0, -2.01), (0.36, -1.98), (0.62, -1.91)]
    mb.loft_solid(
        [[(x, y - 0.03, 0.922), (x, y + 0.04, 0.916), (x, y + 0.04, 0.930), (x, y - 0.03, 0.935)] for x, y in lip_pts],
        'Strada_Carbon', cap_start_mat='Strada_Carbon', cap_end_mat='Strada_Carbon',
    )
    chmsl_y = -2.042
    chmsl_z = 0.926
    mb.box(0.0, chmsl_y, chmsl_z, 0.36, 0.014, 0.016, 'Strada_Tail_Lamp', bevel=0.003)

    # Contoured rear carbon diffuser base tray + 6 strakes tucked flush under rear bumper
    diff_xs = [-0.56, -0.36, -0.14, 0.0, 0.14, 0.36, 0.56]
    diff_rear = []
    diff_fwd = []
    for dx in diff_xs:
        p = rear_surface(dx, 0.24, 0.0)
        yr = (p.y - 0.008) if p else (-1.94 + 0.10 * abs(dx))
        diff_rear.append((dx, yr))
        diff_fwd.append((dx, yr + 0.30))
    mb.loft_solid(
        [
            [(x, y, 0.132) for x, y in diff_rear] + [(x, y, 0.132) for x, y in reversed(diff_fwd)],
            [(x, y, 0.152) for x, y in diff_rear] + [(x, y, 0.152) for x, y in reversed(diff_fwd)],
        ],
        'Strada_Carbon', cap_start_mat='Strada_Carbon', cap_end_mat='Strada_Carbon',
    )
    for sx in (-0.48, -0.32, -0.13, 0.13, 0.32, 0.48):
        p = rear_surface(sx, 0.26, 0.0)
        yr = (p.y - 0.010) if p else (-1.94 + 0.10 * abs(sx))
        mb.loft_solid(
            [
                [(sx - 0.007, yr + 0.28, 0.132), (sx + 0.007, yr + 0.28, 0.132), (sx + 0.007, yr + 0.28, 0.28), (sx - 0.007, yr + 0.28, 0.28)],
                [(sx - 0.007, yr, 0.132), (sx + 0.007, yr, 0.132), (sx + 0.007, yr + 0.03, 0.26), (sx - 0.007, yr + 0.03, 0.26)],
            ],
            'Strada_Carbon', cap_start_mat='Strada_Carbon', cap_end_mat='Strada_Carbon',
        )

    # Twin high-mounted upper-diffuser SF90 exhaust cannons (Strada_Exhaust_Tip + Strada_Exhaust_Bore)
    exhaust_tips_blender = []
    for sx in (-0.215, +0.215):
        ey, ez = -2.065, 0.412
        mb.hollow_pipe((sx, ey + 0.14, ez), (sx, ey, ez), 0.054, 0.043, 'Strada_Exhaust_Tip', 'Strada_Exhaust_Bore', segs=24)
        exhaust_tips_blender.append((sx, ey, ez))

    details = mb.to_object('Strada_Details', mats, col, sharp_angle_deg=42)
    project_carbon_uvs_obj(details, scale=6.0)
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    details.select_set(True)
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    return body, exhaust_tips_blender, (0.0, chmsl_y, chmsl_z)


def wheel_ring(cx, cy, cz, radius, tilt):
    """Points of a circular steering wheel rim tilted back toward the driver by `tilt` radians."""
    up = Vector((0, -math.sin(tilt), math.cos(tilt)))
    return [
        tuple(Vector((cx, cy, cz)) + radius * (math.cos(a) * Vector((1, 0, 0)) + math.sin(a) * up))
        for a in [k * math.tau / 24 for k in range(25)]
    ]


def build_exterior_cabin(mats, col):
    """Build `Strada_ExteriorCabin`: supercar cockpit + mid-mounted twin-turbo V8 visible under rear glass."""
    mb = MeshBuilder()
    I, A, C, E, M = 'Strada_Interior', 'Strada_Alcantara', 'Strada_Carbon', 'Strada_Engine', 'Strada_Exhaust_Tip'

    # Cabin tub floor & rear firewall bulkhead separating cockpit from engine bay
    mb.box(0.0, 0.08, 0.24, 1.38, 1.64, 0.045, I, bevel=0.01)
    mb.box(0.0, -0.72, 0.58, 1.32, 0.08, 0.64, I, bevel=0.02)

    # Sculpted Italian supercar dashboard cowl (Alcantara wrap + carbon driver binnacle & console bridge)
    mb.box(0.0, 0.64, 0.77, 1.36, 0.34, 0.16, I, bevel=0.04)
    mb.box(0.0, 0.61, 0.85, 1.32, 0.28, 0.04, A, bevel=0.014)
    mb.box(-0.36, 0.50, 0.90, 0.36, 0.18, 0.09, A, bevel=0.03)     # driver binnacle hood
    mb.box(-0.36, 0.43, 0.88, 0.30, 0.02, 0.07, C, bevel=0.005)     # gauge cluster bezel
    mb.box(0.0, 0.50, 0.69, 0.22, 0.16, 0.24, C, bevel=0.02)        # center stack
    mb.box(0.0, 0.10, 0.45, 0.20, 0.86, 0.16, C, bevel=0.025)       # carbon center bridge tunnel
    mb.box(0.0, -0.22, 0.54, 0.17, 0.32, 0.04, A, bevel=0.015)      # center armrest

    # F1-inspired flat-bottom steering wheel + carbon shift paddles (left-hand drive)
    cx, cy, cz, tilt = -0.36, 0.33, 0.82, 0.34
    mb.tube_path(wheel_ring(cx, cy, cz, 0.165, tilt), 0.016, A, segs=8)
    c = Vector((cx, cy, cz))
    mb.lathe(tuple(c + Vector((0, 0.028, 0.01))), tuple(c - Vector((0, 0.022, 0.008))), [(0, 0.052), (1, 0.048)], C, segs=16)
    mb.bar(tuple(c + Vector((0, 0.028, 0.01))), (cx, 0.50, 0.86), 0.026, I, segs=10)
    for s in (-1, 1):
        mb.bar(tuple(c), tuple(c + Vector((s * 0.155, 0.0, 0.0))), 0.014, C, segs=6)
        mb.box(cx + s * 0.09, cy + 0.02, cz + 0.02, 0.028, 0.010, 0.085, C, bevel=0.003, rot_x=tilt)

    # Twin sculpted racing bucket seats + door cards
    for s in (-1, 1):
        sx = s * 0.36
        mb.box(sx, -0.18, 0.38, 0.40, 0.48, 0.09, A, bevel=0.03)
        for e in (-1, 1):
            mb.box(sx + e * 0.19, -0.18, 0.43, 0.065, 0.46, 0.11, A, bevel=0.025)
            mb.box(sx + e * 0.18, -0.45, 0.72, 0.070, 0.12, 0.46, A, bevel=0.025, rot_x=0.22)
        mb.box(sx, -0.46, 0.71, 0.34, 0.09, 0.54, A, bevel=0.035, rot_x=0.22)
        mb.box(sx, -0.52, 0.71, 0.38, 0.04, 0.52, C, bevel=0.015, rot_x=0.22)     # carbon seat back shell
        mb.box(sx, -0.52, 1.00, 0.23, 0.10, 0.15, A, bevel=0.035, rot_x=0.22)    # headrest
        mb.box(s * 0.72, -0.04, 0.65, 0.05, 0.92, 0.28, I, bevel=0.02)            # door card
        mb.box(s * 0.69, -0.02, 0.72, 0.014, 0.68, 0.07, A, bevel=0.006)

    # Mid-engine twin-turbo V8 bay visible directly under the rear glass hatch (Y in [-1.52, -0.88], Z in [0.55, 0.88])
    mb.box(0.0, -1.22, 0.62, 0.68, 0.62, 0.14, I, bevel=0.02)        # engine block base
    mb.box(0.0, -1.16, 0.77, 0.32, 0.46, 0.08, C, bevel=0.02)        # central carbon airbox plenum
    mb.box(0.0, -1.36, 0.74, 0.26, 0.18, 0.08, M, bevel=0.015)       # rear alloy manifold collector
    for s in (-1, 1):
        # Iconic Rosso Corsa crackle-red V8 valve covers (decoupled from Strada_Caliper)
        mb.box(s * 0.24, -1.20, 0.73, 0.14, 0.44, 0.07, E, bevel=0.018, rot_y=s * 0.24)
        # Machined alloy intake runners & fuel rails
        for ry in (-1.34, -1.24, -1.14, -1.04):
            mb.bar((s * 0.13, ry, 0.78), (s * 0.22, ry, 0.75), 0.014, M, segs=8)
        # Twin rear strut tower carbon diagonal braces
        mb.bar((s * 0.35, -0.88, 0.82), (s * 0.24, -1.48, 0.76), 0.013, C, segs=6)

    cabin_obj = mb.to_object('Strada_ExteriorCabin', mats, col, sharp_angle_deg=48)
    project_carbon_uvs_obj(cabin_obj, scale=6.0)
    return cabin_obj


def build_wheel(name, side, ay, radius, width, half_track, disc_radius, mats, col):
    """Build symmetric staggered 5-twin-spoke wheel + grooved tire + cross-drilled carbon-ceramic rotor."""
    mb = MeshBuilder()
    hw = width * 0.5
    segs = 44
    rim_r = RIM_RADIUS

    # Tyre cross-section: outer bead (v=1) -> tread crown (v=0.5) -> inner bead (v=0) -> barrel closure.
    # Outer edge sits strictly inside +/-hw so rim barrel never pokes past tyre sidewall.
    profile = [
        (0.86 * hw, rim_r + 0.004, 0.98),
        (0.99 * hw, rim_r + 0.036, 0.86),
        (1.00 * hw, radius - 0.028, 0.72),
        (0.90 * hw, radius - 0.007, 0.62),
        (0.62 * hw, radius, 0.55),
        (-0.62 * hw, radius, 0.45),
        (-0.90 * hw, radius - 0.007, 0.38),
        (-1.00 * hw, radius - 0.028, 0.28),
        (-0.99 * hw, rim_r + 0.036, 0.14),
        (-0.86 * hw, rim_r + 0.004, 0.02),
        (-0.78 * hw, rim_r - 0.002, 0.00),
        (0.78 * hw, rim_r - 0.002, 1.00),
    ]

    def build_tyre(sub):
        n_p = len(profile)
        for i in range(segs):
            ni = (i + 1) % segs
            a0 = side * math.tau * i / segs
            a1 = side * math.tau * (i + 1) / segs
            u0, u1 = i / segs, (i + 1) / segs
            for j in range(n_p):
                nj = (j + 1) % n_p
                x0, r0, v0 = profile[j]
                x1, r1, v1 = profile[nj]
                pts = [
                    (side * x0, r0 * math.cos(a0), r0 * math.sin(a0)),
                    (side * x1, r1 * math.cos(a0), r1 * math.sin(a0)),
                    (side * x1, r1 * math.cos(a1), r1 * math.sin(a1)),
                    (side * x0, r0 * math.cos(a1), r0 * math.sin(a1)),
                ]
                uv_c = [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]
                sub._raw_face(pts, 'Strada_Tyre', uv_coords=uv_c, smooth=True)

    mb.append_solid(build_tyre)

    # Forged alloy outer barrel (recessed cleanly inside tyre sidewall width)
    barrel = [
        (0.86 * hw, rim_r + 0.008), (0.85 * hw, rim_r - 0.006),
        (0.15 * hw, rim_r - 0.015), (-0.78 * hw, rim_r - 0.014),
        (-0.84 * hw, rim_r + 0.006), (-0.84 * hw, rim_r + 0.014),
        (0.15 * hw, rim_r - 0.003), (0.84 * hw, rim_r + 0.014),
    ]
    rings = [
        [(side * x, rad * math.cos(a), rad * math.sin(a)) for x, rad in barrel]
        for a in [math.tau * i / segs for i in range(segs)]
    ]
    mb.closed_torus_strip(rings, 'Strada_Rim', smooth=True)

    # Cross-drilled carbon-ceramic brake rotor (`Strada_Disc`) with planar polar UVs centered at (0.5, 0.5)
    def build_disc(sub):
        d_segs = 36
        x_in, x_out = side * -0.022, side * 0.010
        r_d = disc_radius
        for i in range(d_segs):
            a0 = math.tau * i / d_segs
            a1 = math.tau * (i + 1) / d_segs
            y0, z0 = r_d * math.cos(a0), r_d * math.sin(a0)
            y1, z1 = r_d * math.cos(a1), r_d * math.sin(a1)
            uv_c0 = (0.5 + 0.49 * (y0 / r_d), 0.5 + 0.49 * (z0 / r_d))
            uv_c1 = (0.5 + 0.49 * (y1 / r_d), 0.5 + 0.49 * (z1 / r_d))
            uv_ctr = (0.5, 0.5)
            sub._raw_face([(x_out, 0, 0), (x_out, y0, z0), (x_out, y1, z1)], 'Strada_Disc', uv_coords=[uv_ctr, uv_c0, uv_c1], smooth=False)
            sub._raw_face([(x_in, 0, 0), (x_in, y1, z1), (x_in, y0, z0)], 'Strada_Disc', uv_coords=[uv_ctr, uv_c1, uv_c0], smooth=False)
            sub._raw_face([(x_in, y0, z0), (x_in, y1, z1), (x_out, y1, z1), (x_out, y0, z0)], 'Strada_Disc',
                          uv_coords=[uv_c0, uv_c1, uv_c1, uv_c0], smooth=True)

    mb.append_solid(build_disc)

    # Center hub cap & lug ring (`Strada_Rim`)
    mb.lathe((side * 0.012, 0, 0), (side * 0.088, 0, 0), [(0, 0.068), (0.72, 0.062), (1.0, 0.046)], 'Strada_Rim', segs=20)
    mb.lathe((side * 0.082, 0, 0), (side * 0.098, 0, 0), [(0, 0.034), (0.7, 0.032), (1.0, 0.025)], 'Strada_Rim', segs=18)

    # Classic SF90 5-twin-spoke forged star (10 slim sculpted blades paired into 5 twin Y-arms)
    for k in range(5):
        base = math.tau * k / 5.0
        for arm in (-0.19, +0.19):
            a_root = base + arm * 0.52
            a_mid = base + arm * 0.85
            a_tip = base + arm * 0.96
            spoke_rings = []
            for x_s, w_s, r_s, ang in [
                (0.064, 0.012, 0.056, a_root),
                (0.082, 0.010, 0.145, a_mid),
                (0.095, 0.0085, rim_r - 0.008, a_tip),
            ]:
                cc, ss = math.cos(ang), math.sin(ang)
                cy, cz = r_s * cc, r_s * ss
                py, pz = -ss, cc
                spoke_rings.append([
                    (side * (x_s + 0.010), cy + py * w_s, cz + pz * w_s),
                    (side * (x_s + 0.010), cy - py * w_s, cz - pz * w_s),
                    (side * (x_s - 0.012), cy - py * w_s * 1.15, cz - pz * w_s * 1.15),
                    (side * (x_s - 0.012), cy + py * w_s * 1.15, cz + pz * w_s * 1.15),
                ])
            mb.loft_solid(spoke_rings, 'Strada_Rim', cap_start_mat='Strada_Rim', cap_end_mat='Strada_Rim', smooth=False)
        lx, ly, lz = side * 0.074, 0.044 * math.cos(base), 0.044 * math.sin(base)
        mb.bar((lx - side * 0.005, ly, lz), (lx + side * 0.010, ly, lz), 0.0065, 'Strada_Rim', segs=6)

    obj = mb.to_object(name, mats, col, sharp_angle_deg=44)
    obj.location = (side * half_track, ay, radius)
    return obj


def build_caliper(name, side, ay, radius, half_track, disc_radius, front, mats, col):
    """Build stationary monobloc caliper sharing exact axle origin with wheel_<corner>."""
    mb = MeshBuilder()
    # Position caliper radially around the rotor (behind hub on front axle, ahead on rear axle)
    # and strictly inside x_local = side * 0.036 so wheel spokes never intersect it.
    ang = math.radians(156.0 if front else 36.0)
    r_mid = disc_radius - 0.018
    cy, cz = r_mid * math.cos(ang), r_mid * math.sin(ang)
    tilt = math.atan2(cz, cy)

    # Main outer + inner caliper cheeks straddling the rotor (-0.022..+0.010)
    mb.box(side * -0.006, cy, cz, 0.054, 0.072, 0.148, 'Strada_Caliper', bevel=0.014, rot_x=tilt)
    mb.box(side * 0.018, cy, cz, 0.014, 0.062, 0.128, 'Strada_Caliper', bevel=0.006, rot_x=tilt)
    for dz in (-0.038, 0.0, 0.038):
        py = cy - dz * math.sin(tilt)
        pz = cz + dz * math.cos(tilt)
        mb.box(side * 0.024, py, pz, 0.008, 0.032, 0.026, 'Strada_Caliper', bevel=0.004, rot_x=tilt)

    obj = mb.to_object(name, mats, col, sharp_angle_deg=42)
    obj.location = (side * half_track, ay, radius)
    return obj


def strip_opaque_alpha_mode(glb_path: Path):
    """Remove unnecessary `alphaMode` from opaque materials so generic viewers render cleanly."""
    raw = glb_path.read_bytes()
    jlen = struct.unpack_from('<I', raw, 12)[0]
    doc = json.loads(raw[20:20 + jlen])
    for mat in doc.get('materials', []):
        if mat.get('name') != 'Strada_Glass':
            mat.pop('alphaMode', None)
    js = json.dumps(doc, separators=(',', ':')).encode('utf-8')
    js += b' ' * (-len(js) % 4)
    binary = raw[20 + jlen:]
    glb_path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 20 + len(js) + len(binary), len(js), b'JSON') + js + binary)


def build_and_export(maps_dir: Path, out_glb: Path, out_blend: Path):
    body = load_and_normalize_body(SRC_GLB)
    mats = make_materials(maps_dir)

    scene = bpy.context.scene
    scene.name = 'Strada_V8'
    col = scene.collection

    body = split_glass_and_trim(body, mats)
    body, exhaust_tips_bl, chmsl_bl = build_optics_and_exhaust(body, mats, col)
    cabin = build_exterior_cabin(mats, col)

    wheels = [
        build_wheel('wheel_FL', -1, FRONT_AXLE_Y, FRONT_RADIUS, FRONT_WIDTH, FRONT_HALF_TRACK, 0.195, mats, col),
        build_wheel('wheel_FR', +1, FRONT_AXLE_Y, FRONT_RADIUS, FRONT_WIDTH, FRONT_HALF_TRACK, 0.195, mats, col),
        build_wheel('wheel_RL', -1, REAR_AXLE_Y, REAR_RADIUS, REAR_WIDTH, REAR_HALF_TRACK, 0.185, mats, col),
        build_wheel('wheel_RR', +1, REAR_AXLE_Y, REAR_RADIUS, REAR_WIDTH, REAR_HALF_TRACK, 0.185, mats, col),
    ]
    calipers = [
        build_caliper('caliper_FL', -1, FRONT_AXLE_Y, FRONT_RADIUS, FRONT_HALF_TRACK, 0.195, True, mats, col),
        build_caliper('caliper_FR', +1, FRONT_AXLE_Y, FRONT_RADIUS, FRONT_HALF_TRACK, 0.195, True, mats, col),
        build_caliper('caliper_RL', -1, REAR_AXLE_Y, REAR_RADIUS, REAR_HALF_TRACK, 0.185, False, mats, col),
        build_caliper('caliper_RR', +1, REAR_AXLE_Y, REAR_RADIUS, REAR_HALF_TRACK, 0.185, False, mats, col),
    ]

    export_objs = [body, cabin] + wheels + calipers
    for o in export_objs:
        compact_materials(o)

    # Bake BVH vertex AO (`Color` -> `COLOR_0`) across all parts; keep glass & lamps bright 1.0.
    bright_slots = {'Strada_Glass', 'Strada_Headlamp_Lens', 'Strada_Tail_Lamp', 'Strada_Reverse_Lamp'}
    bake_vertex_ao(body, num_rays=24, max_dist=1.2, exclude_mat_names={'Strada_Glass'}, unoccluded_mat_names=bright_slots)
    bake_vertex_ao(cabin, num_rays=20, max_dist=0.75)
    for w in wheels:
        bake_vertex_ao(w, num_rays=20, max_dist=0.50)
    for cp in calipers:
        bake_vertex_ao(cp, num_rays=16, max_dist=0.35)

    bpy.ops.file.pack_all()
    for sc in bpy.data.scenes:
        for vl in sc.view_layers:
            for o in sc.objects:
                o.select_set(o in export_objs, view_layer=vl)
    bpy.context.view_layer.objects.active = body

    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_vertex_color='NAME',
        export_vertex_color_name='Color',
        export_all_vertex_colors=False,
        export_image_format='AUTO',
    )
    strip_opaque_alpha_mode(out_glb)

    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out_blend))

    # Measure game-frame coordinates (+X right, +Y up, -Z forward: game=(bl.x, bl.z, -bl.y)).
    def to_game(v):
        return (round(v.x, 4), round(v.z, 4), round(-v.y, 4))

    body_pts = [to_game(v.co) for v in body.data.vertices]
    bmin = [min(p[i] for p in body_pts) for i in range(3)]
    bmax = [max(p[i] for p in body_pts) for i in range(3)]
    wheel_layout = {
        'frontAxleZ': round(-FRONT_AXLE_Y, 4),
        'rearAxleZ': round(-REAR_AXLE_Y, 4),
        'frontHalfTrack': FRONT_HALF_TRACK,
        'halfTrack': REAR_HALF_TRACK,
        'frontWheelRadius': FRONT_RADIUS,
        'wheelRadius': REAR_RADIUS,
        'wheelCenterY': REAR_RADIUS,
    }
    summary = {
        'WHEEL_LAYOUT': wheel_layout,
        'body_bounds_game': {'min': bmin, 'max': bmax},
        'exhaustTips_game': [list(to_game(Vector(p))) for p in exhaust_tips_bl],
        'chmsl_game': list(to_game(Vector(chmsl_bl))),
        'tris': sum(len(o.data.polygons) for o in export_objs),
        'glb_bytes_raw': out_glb.stat().st_size,
        'blend_bytes': out_blend.stat().st_size,
    }
    print('STRADA_BUILD_SUMMARY ' + json.dumps(summary))
    return summary


if __name__ == '__main__':
    args = parse_args()
    build_and_export(Path(args.maps_dir).resolve(), Path(args.out_glb).resolve(), Path(args.blend).resolve())
