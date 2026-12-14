"""Build Strada V8 from smooth cross-sections in the original SF90 scan's axle frame.
Blender axes are X right, Y forward, Z up. The exported model faces -Z in Three.js.
Reference: Ferrari SF90 Stradale press kit pp. 9–11, exterior and cabin design.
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
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DEFAULT_MAPS = HERE / 'strada_maps'
DEFAULT_OUT_GLB = REPO / 'src' / 'assets' / 'cars' / 'strada.glb'
DEFAULT_OUT_BLEND = HERE / 'strada.blend'

# Reuse watertight MeshBuilder from build_tokyo_sedan.py without duplicating geometry primitives.
_sedan_spec = importlib.util.spec_from_file_location('tokyo_sedan', str(HERE / 'build_tokyo_sedan.py'))
_sedan_mod = importlib.util.module_from_spec(_sedan_spec)
_sedan_spec.loader.exec_module(_sedan_mod)
MeshBuilder = _sedan_mod.MeshBuilder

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
    pbr('Strada_Grille', (1, 1, 1), metal=0.37, rough=0.46, base_map='grille.jpg')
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


# Stations in the original scan's axle frame. Each row gives longitudinal
# position, half width, centreline height, canopy half width and shoulder height.
# Interpolate a common grid so glass, arch lips and paint use the same boundaries.
SECTIONS = [
    (-2.02, .865, .831, .48, .818), (-1.91, .927, .844, .47, .856),
    (-1.68, .968, .838, .45, .877), (-1.32, .986, .90, .45, .903),
    (-1.05, .975, .962, .47, .895), (-.79, .952, 1.050, .51, .846),
    (-.60, .922, 1.127, .55, .804), (-.43, .903, 1.164, .57, .77),
    (-.21, .897, 1.175, .582, .747), (.03, .898, 1.154, .59, .737),
    (.21, .901, 1.103, .604, .738), (.48, .912, .990, .636, .753),
    (.80, .931, .829, .67, .791), (.98, .948, .778, .646, .826),
    (1.26, .966, .727, .558, .847), (1.5, .964, .679, .502, .822),
    (1.77, .949, .578, .49, .748), (2.04, .906, .518, .45, .638),
    (2.23, .843, .457, .41, .558), (2.34, .79, .411, .39, .513),
]


def section(y):
    for i, (a, b) in enumerate(zip(SECTIONS, SECTIONS[1:])):
        if y <= b[0]:
            l = SECTIONS[max(0, i-1)]
            r = SECTIONS[min(i+2, len(SECTIONS)-1)]
            t = (y-a[0]) / (b[0]-a[0])
            def cubic(j):
                ma = (b[j]-l[j]) / (b[0]-l[0]) * (b[0]-a[0])
                mb = (r[j]-a[j]) / (r[0]-a[0]) * (b[0]-a[0])
                return a[j] + (b[j]-a[j])*t*t*(3-2*t) + t*(1-t)*((1-t)*ma-t*mb)
            return [cubic(j) for j in range(1, 5)]
    return SECTIONS[-1][1:]


def build_shell(mats, col):
    mb = MeshBuilder()
    paint, black, carbon = 'Strada_Paint', 'Strada_DarkTrim', 'Strada_Carbon'
    glass, piano, grille = 'Strada_Glass', 'Strada_LampHousing', 'Strada_Grille'
    white, red = 'Strada_Headlamp_Lens', 'Strada_Tail_Lamp'
    exhaust = []
    rows = set()
    for a, b in zip(SECTIONS, SECTIONS[1:]):
        rows.update(a[0]+(b[0]-a[0])*i/4 for i in range(4))
    rows.add(2.34)
    for axle, radius in [(FRONT_AXLE_Y, .394), (REAR_AXLE_Y, .407)]:
        rows.update(axle + radius * math.cos(math.pi*i/28) for i in range(29))
        for side in [-1, 1]:
            rows.add(axle + side*(radius+.012))
    rows = sorted(rows)

    def ring(y):
        width, height, top, shoulder = section(y)
        # Sweep the nose back into the wheelarches. The tail has a tighter return.
        sweep = -.395*max(0, (y-1.73)/.61)**1.6 + .135*max(0, (-y-1.72)/.30)**1.5
        def p(x, z):
            return (x, y+sweep*x*x, z)
        crown = min(.052, max(.012, (height-shoulder)*.15))
        sill = min(.775, width*.83)
        waist = min(shoulder, height-.055)
        if y > .8:
            waist += .12 * min(1, (y-.8)/.36) * max(0, 1-abs(y-1.32)/.76)
        pts = [p(top*u, height-crown*u*u) for u in [0,.25,.5,.72,.88,1]]
        pts += [p(top+.024, height-crown-.008),
                p((top+sill)*.5+.021, (height-crown+waist)*.5),
                p(sill, waist), p(sill+.024, waist-.009),
                p((sill+width)*.5, (shoulder+waist)*.5+.006),
                p(width-.072, shoulder), p(width-.035, shoulder-.014)]
        # Keep the arch circular even through the side's hollow lower scallop.
        axle, r, wheel = (FRONT_AXLE_Y, .394, FRONT_RADIUS) if y>0 else (REAR_AXLE_Y, .407, REAR_RADIUS)
        dy = abs(y-axle)
        edge = .142 + .129*max(0, (-y-1.70)/.32)
        if dy <= r+1e-6:
            edge = wheel + math.sqrt(max(0, r*r-dy*dy))
        flare = max(0, min(1, (r+.11-dy)/.11))
        z = shoulder-.035
        for u, inset in [(0,.012),(.10,0),(.27,.003),(.50,.025),(.76,.055),(.94,.036),(1,.025)]:
            pts.append(p(width-inset*(1-flare*.9), z+(edge-z)*u))
        # Taper the liner down on the inboard side so it stays under the low bonnet.
        liner_z = max(.14, edge - .002 - (.06*flare if y > 0 else 0))
        pts += [p(width-.055, edge-.002), p(.635,liner_z)]
        return pts

    shapes = [ring(y) for y in rows]
    for side in [-1, 1]:
        def reflect(p):
            return (p[0]*side, p[1], p[2])
        def panel(points, mat, normal):
            pts = [reflect(p) for p in points]
            uv = None
            if mat == grille:
                uv = [(p[0]*7.5,p[2]*8.5) for p in pts]
            mb.add_oriented_face(pts, mat, reflect(normal), uv_coords=uv)
        def line(points, radius, mat):
            mb.tube_path([reflect(p) for p in points], radius, mat, segs=6)
        for i, (a,b) in enumerate(zip(shapes, shapes[1:])):
            y = (rows[i]+rows[i+1])/2
            for j in range(len(a)-1):
                mat = paint
                if j < 5:
                    if .03 < y < .98 or -1.68 < y < -.60:
                        mat = glass
                elif j < 9 and -.64 < y < .98:
                    mat = glass if 6 <= j <= 7 and -.50 < y < .795 else piano
                    if j == 5 and y < .795:
                        mat = paint
                elif j >= 19:
                    mat = black
                elif j == 18 and abs(y) < .85:
                    mat = carbon
                pts = [a[j],a[j+1],b[j+1],b[j]]
                mb._raw_face(pts if side>0 else list(reversed([reflect(v) for v in pts])),mat)
            panel([a[-1],b[-1],(.635,rows[i+1],.14),(.635,rows[i],.14)],black,(1,0,0))
        for shape, direction in [(shapes[0],-1),(shapes[-1],1)]:
            # Wrap a vertical fascia across the swept end of each half-shell.
            for j in range(14):
                a,b = shape[j:j+2]
                panel([a,b,(*b[:2],shape[-2][2]),(*a[:2],shape[-2][2])],paint,(0,direction,0))
        # Glazing seals, intake above the door cut and contoured side skirts.
        for j, end in [(5,.03),(8,.86)]:
            line([a[j] for y,a in zip(rows,shapes) if -.57 <= y <= end],.008,black)
        line([a[5] for y,a in zip(rows,shapes) if -1.68 <= y <= -.59],.012,piano)
        for y in [-.5,.68]:
            a = ring(y)
            line([(x+.002,v,z) for x,v,z in a[13:19]],.003,black)
        line([(section(y)[0]-.033,y,.178) for y in [-.5,-.3,.15,.45,.68]],.0035,black)
        line([(.918,-.36,.662),(.909,-.245,.655)],.009,piano)
        mb.box(side*.87,.0,.135,.135,1.756,.038,carbon,bevel=.012)
        panel([(.951,-.798,.69),(.937,-.60,.57),(.914,-.18,.698),(.956,-.78,.821)],piano,(1,0,0))
        line([(.964,-.80,.814),(.93,-.5,.762),(.914,-.18,.698)],.014,paint)
        mb.bar((side*.773,.50,.753),(side*.972,.46,.835),.019,black)
        mb.lathe((side*.914,.46,.85),(side*1.106,.46,.866),
                 [(0,.018),(.25,.043),(.72,.043),(.94,.029),(1,.012)], paint, segs=12)
        mb.box(side*1.010,.426,.854,.148,.022,.053,'Strada_Exhaust_Tip',bevel=.009,rot_z=side*.13)

        def nose(x, z, depth=.009):
            return (x,2.34-.395*x*x+depth,z)
        # Air inlets and signature C-shaped light strips. Follow the nose sweep.
        for inner,outer in [(0,.37),(.454,.765)]:
            for i in range(8):
                def band(t):
                    x = inner + (outer-inner)*t
                    if inner == 0:
                        return [nose(x,.161+.030*t*t),nose(x*.87,.267+.048*t*t)]
                    return [nose(x,.169+.058*t*t),nose(x-.045*(1-t),.36-.020*t)]
                panel(band(i/8)+band((i+1)/8)[::-1],grille,(0,1,0))
        for i in range(12):
            x = .78*i/12
            panel([nose(x,.14,.036),nose(x+.065,.14,.036),nose(x+.065,.14,-.15),nose(x,.14,-.15)],carbon,(0,0,1))
        line([nose(i*.065,.145,.032) for i in range(13)],.014,carbon)
        for i in range(12):
            def lamp(t):
                x = .435+.326*t
                return [nose(x,.396+.025*t),nose(x,.425+.055*t)]
            panel(lamp(i/12)+lamp((i+1)/12)[::-1],piano,(0,1,0))
        line([nose(.45+.038*i,.425+.006*i,.018) for i in range(9)]+
             [nose(.754,.418,.018),nose(.742,.404,.018),nose(.61,.397,.018)],.0075,white)
        for x in [.576,.615,.654]:
            mb.bar(reflect(nose(x,.424,.012)),reflect(nose(x,.424,.022)),.010,white,segs=10)
        # Bonnet shut line follows the loft so it cannot float over the front deck.
        line([a[3] for y,a in zip(rows,shapes) if .98 <= y <= 2.04][::4],.0016,black)

        def tail(x,z,depth=.008):
            return (x,-2.02+.135*x*x-depth,z)
        # Four rounded rectangles on a gloss black band, above high exhausts.
        for i in range(16):
            x = i*.052
            for lo,hi,mat in [(.625,.785,piano),(.228+.048*x,.358+.092*x,carbon),(.386+.095*x,.574+.035*x,grille)]:
                panel([tail(x,lo),tail(x+.052,lo),tail(x+.052,hi),tail(x,hi)],mat,(0,-1,0))
        def rounded(u):
            return math.copysign(abs(u)**.54,u)
        for cx in [.478,.697]:
            line([tail(cx+.084*rounded(math.cos(a)),.705+.041*rounded(math.sin(a)),.022)
                  for a in [math.tau*i/24 for i in range(25)]],.0105,red)
        line([tail(.359,.685,.016),tail(.315,.685,.016)],.008,'Strada_Reverse_Lamp')
        # Thick trailing edge returns into the rear deck.
        for i in range(12):
            def lip(x):
                return [tail(x,.802,.012),tail(x,.843,.025),tail(x,.854,-.092)]
            a,b = lip(.066*i),lip(.066*(i+1))
            panel([a[0],b[0],b[1],a[1]],paint,(0,-1,0))
            panel([a[1],b[1],b[2],a[2]],carbon,(0,0,1))
        mb.box(side*.38,-1.85,.226,.76,.35,.048,carbon,bevel=.012,rot_x=-.21)
        for x in [.19,.42,.645,.795]:
            mb.box(side*x,-1.854+.1*x*x,.199,.014,.418,.135,carbon,bevel=.005,rot_x=-.12)
        end = (side*.239,-2.078,.528)
        exhaust.append(end)
        mb.hollow_pipe((side*.239,-1.943,.528),end,.075,.063,'Strada_Exhaust_Tip','Strada_Exhaust_Bore',segs=32)
        mb.bar((side*.239,-2.038,.528),(side*.239,-2.043,.528),.063,'Strada_Exhaust_Bore',segs=24)
    mb.box(0,0,.139,1.14,3.99,.018,carbon,bevel=.004)
    mb.box(0,-2.04,.459,.292,.028,.10,black,bevel=.009)
    mb.box(0,-2.056,.459,.266,.008,.073,'Strada_Exhaust_Tip',bevel=.003)
    # Dark bulkheads behind the clear front and rear screens close the tub.
    mb.box(0,.845,.688,1.45,.27,.105,black,bevel=.024)
    mb.box(0,-.736,.70,1.32,.087,.465,black,bevel=.026)
    body = mb.to_object('body',mats,col,sharp_angle_deg=38)
    project_carbon_uvs_obj(body)
    return body, exhaust, (0,-2.06,.84)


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
    mb.box(0.0, 0.64, 0.700, 1.36, 0.34, 0.12, I, bevel=0.04)
    mb.box(0.0, 0.61, 0.766, 1.32, 0.28, 0.04, A, bevel=0.014)
    mb.box(-0.36, 0.50, 0.82, 0.36, 0.18, 0.09, A, bevel=0.03)     # driver binnacle hood
    mb.box(-0.36, 0.43, 0.80, 0.30, 0.02, 0.07, C, bevel=0.005)     # gauge cluster bezel
    mb.box(0.0, 0.50, 0.69, 0.22, 0.16, 0.24, C, bevel=0.02)        # center stack
    mb.box(0.0, 0.10, 0.45, 0.20, 0.86, 0.16, C, bevel=0.025)       # carbon center bridge tunnel
    mb.box(0.0, -0.22, 0.54, 0.17, 0.32, 0.04, A, bevel=0.015)      # center armrest

    # F1-inspired flat-bottom steering wheel + carbon shift paddles (left-hand drive)
    cx, cy, cz, tilt = -0.36, 0.33, 0.74, 0.34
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
            mb.box(sx + e * 0.18, -0.45, 0.72, 0.070, 0.12, 0.46, E, bevel=0.025, rot_x=0.22)
        mb.box(sx, -0.46, 0.71, 0.34, 0.09, 0.54, A, bevel=0.035, rot_x=0.22)
        mb.box(sx, -0.52, 0.71, 0.38, 0.04, 0.52, C, bevel=0.015, rot_x=0.22)     # carbon seat back shell
        mb.box(sx, -0.52, .985, 0.23, 0.10, 0.15, A, bevel=0.035, rot_x=0.22)    # headrest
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
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = make_materials(maps_dir)

    scene = bpy.context.scene
    scene.name = 'Strada_V8'
    col = scene.collection

    body, exhaust_tips_bl, chmsl_bl = build_shell(mats, col)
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
