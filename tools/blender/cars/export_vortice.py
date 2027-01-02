"""Bake and pack the approved delivery scene, leaving the .blend untouched.

From the repo root with Blender 5.3 and the project's npm dependencies:
blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P tools/blender/cars/export_vortice.py -- source-car/vortice_05_delivery.blend \
  --output source-car/check/vortice.glb --compare src/assets/cars/vortice.glb

For delivery, omit --compare and set --output to src/assets/cars/vortice.glb.
"""
import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils.bvhtree import BVHTree
import numpy as np


ROOT = Path(__file__).resolve().parents[3]
CREDIT = 'Vortice V10. Adapted from SDC PERFORMANCE™️, https://sketchfab.com/models/df69d51ba10146f79c8c765810ca2132 under CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . Redesigned bodywork, cabin, powertrain, optics, wheels and rig. Reduced and baked for Slop Drift.'
MATERIALS = {'VRT_' + m for m in (
    'Paint Trim Rubber Mirror Leather Metal Glass Backing Dipped Cover Tail Main Left '
    'Reverse Right Mesh Copper Caliper Alloy Tyre Disc'
).split()}
AO_RECEIVERS = {'VRT_' + m for m in (
    'Paint Alloy Tyre Disc Caliper Trim Rubber Leather Metal Backing Mesh Copper'
).split()}
AO_SAMPLES = 64
TO_GAME = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], dtype=np.float32)
# Track half-width, tyre radius and signed longitudinal offset in game metres.
AXLES = {'F': (.865, .3323326, -1.35), 'R': (.875, .3532526, 1.35)}
CORNERS = ('FL', 'FR', 'RL', 'RR')
ROLLING = tuple(prefix + key for key in CORNERS for prefix in ('wheel_', 'caliper_'))
HINGE = (0, 1.09441006, .564044595)
MAX_BYTES = 1_800_000
MAX_TRIANGLES = 200_000


def require(ok, message):
    if not ok:
        raise ValueError(message)


def field(collection, name, width=3, dtype=np.float32):
    values = np.empty(len(collection) * width, dtype)
    collection.foreach_get(name, values)
    return values.reshape(-1, width)


def extract(objects):
    """Preserve split corner normals. Deduplicate vertices only within each material."""
    groups = defaultdict(lambda: defaultdict(list))
    filtered = 0
    for obj in objects:
        wing = obj.name.startswith('VRT_Wing_')
        if obj.type != 'MESH' or (obj.hide_render and not wing):
            continue
        mesh = obj.data
        require(not obj.modifiers and obj.parent, f'{obj.name} needs a parent and applied modifiers')
        group = obj.parent.name
        # The cockpit has its own glass. Hide exterior glazing with the cabin in that view.
        if obj.name in ('VRT_Windscreen', 'VRT_Window_L', 'VRT_Window_R'):
            group = 'VRT_ExteriorCabin'
        if wing:
            group = 'VRT_Wing'
        world = np.array(obj.matrix_world, dtype=np.float32)
        require(np.allclose(world[:3, :3], np.eye(3), atol=1e-5), f'Apply transforms to {obj.name}')
        points = field(mesh.vertices, 'co') + world[:3, 3]
        require(np.isfinite(points).all(), f'Invalid positions in {obj.name}')
        faces = field(mesh.loop_triangles, 'vertices', 3, np.int32)
        corners = field(mesh.loop_triangles, 'loops', 3, np.int32)
        normals = field(mesh.corner_normals, 'vector')
        slots = field(mesh.loop_triangles, 'material_index', 1, np.int32).ravel()
        a, b, c = points[faces].transpose(1, 0, 2)
        cross = np.cross(b - a, c - a)
        area2 = np.linalg.norm(cross, axis=1)
        valid = area2 > 2.1e-10
        filtered += int(np.count_nonzero(~valid))
        for slot in np.unique(slots):
            mask = valid & (slots == slot)
            if not mask.any():
                continue
            mat = mesh.materials[slot].name
            require(mat in MATERIALS, f'Unknown material {mat} in {obj.name}')
            pos = points[faces[mask]].reshape(-1, 3)
            n = normals[corners[mask]].reshape(-1, 3).copy()
            fallback = np.repeat(cross[mask] / area2[mask, None], 3, axis=0)
            zero = np.linalg.norm(n, axis=1) < .1
            n[zero] = fallback[zero]
            n /= np.linalg.norm(n, axis=1)[:, None]
            require(np.isfinite(n).all(), f'Invalid normals in {obj.name}')
            target = group
            if group == 'Bonnet':
                target = 'Bonnet_Panel' if mat == 'VRT_Paint' else 'Bonnet_Trim'
            groups[target][mat].append(np.concatenate((pos, n), axis=1))
    print(f'Removed {filtered} near-zero triangles')
    return groups


def occluders(name, groups):
    # Keep fender shading off spinning wheels and the optional wing's shadow off the deck.
    parts = [name]
    if name in ('body', 'VRT_ExteriorCabin', 'VRT_Engine'):
        parts = ['body', 'VRT_ExteriorCabin', 'VRT_Engine']
    if name == 'VRT_Wing':
        parts += ['body', 'Bonnet_Panel', 'Bonnet_Trim']
    if name.startswith('Bonnet_'):
        parts = ['Bonnet_Panel', 'Bonnet_Trim']
    points = np.concatenate([chunk[:, :3] for part in parts for mat, chunks in groups[part].items()
                             if mat not in ('VRT_Glass', 'VRT_Cover') for chunk in chunks])
    faces = np.arange(len(points)).reshape(-1, 3)
    return BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)


def ambient(tree, points, normals, indices, group):
    """Cosine-weighted hemisphere with a finite-distance falloff. No random sampling."""
    radius = .104 if group in ROLLING else .215
    polar = (np.arange(AO_SAMPLES) + .5) / AO_SAMPLES
    theta = np.arange(AO_SAMPLES) * math.pi * (3. - math.sqrt(5.))
    rays = np.stack((np.sqrt(polar) * np.cos(theta), np.sqrt(polar) * np.sin(theta),
                     np.sqrt(1 - polar)), axis=-1).astype(np.float32)
    axis = np.choose((np.abs(normals[:, 2]) > .97)[:, None], (np.array([0., 0., 1.]), np.array([0., 1., 0.])))
    tangents = np.cross(axis, normals)
    tangents /= np.linalg.norm(tangents, axis=1)[:, None]
    basis = np.stack((tangents, np.cross(normals, tangents), normals), axis=1).astype(np.float32)
    values = np.zeros(len(points), np.float32)
    cast = tree.ray_cast
    for start in range(0, len(points), 512):
        batch = slice(start, start + 512)
        origins = (points[batch] + .00065 * normals[batch]).tolist()
        directions = (rays @ basis[batch]).tolist()
        for j, (origin, samples) in enumerate(zip(origins, directions)):
            occlusion = 0.
            for direction in samples:
                distance = cast(origin, direction, radius)[3]
                if distance is not None:
                    occlusion += (1. - distance / radius) ** 2
            values[start + j] = max(.025, 1. - occlusion / AO_SAMPLES)
    # Smooth only across short edges with similar normals.
    a = indices.ravel()
    b = np.roll(indices.reshape(-1, 3), -1, axis=1).ravel()
    w = np.maximum(0, 1. - np.linalg.norm(points[a] - points[b], axis=1) / .045)
    w *= np.clip((np.einsum('ij,ij->i', normals[a], normals[b]) - .63) * 2.7, 0, 1)
    norm = np.bincount(a, w, minlength=len(points)) + np.bincount(b, w, minlength=len(points))
    avg = np.bincount(a, w * values[b], minlength=len(points)) + np.bincount(b, w * values[a], minlength=len(points))
    return (values * 3 + avg) / (3 + norm)


def build(objects):
    groups = extract(objects)
    doc = dict(asset=dict(version='2.0', generator='Slop Drift', copyright=CREDIT), scene=0,
               scenes=[dict(nodes=[])], nodes=[], meshes=[], materials=[], buffers=[], bufferViews=[], accessors=[])
    binary = bytearray()
    indices = {}
    materials = {}
    origins = {}

    def node(name, parent=None, offset=(0, 0, 0)):
        index = len(doc['nodes'])
        indices[name] = index
        item = dict(name=name)
        doc['nodes'].append(item)
        if parent:
            doc['nodes'][indices[parent]].setdefault('children', []).append(index)
        else:
            doc['scenes'][0]['nodes'].append(index)
        origins[name] = np.array(offset, dtype=np.float32)
        if np.any(origins[name]):
            item['translation'] = (TO_GAME @ origins[name]).tolist()
        return item

    def accessor(values, kind):
        v = np.ascontiguousarray(values)
        types = {'float32': 5126, 'uint32': 5125, 'uint16': 5123, 'uint8': 5121}
        item = dict(bufferView=len(doc['bufferViews']), componentType=types[str(v.dtype)], count=len(v),
                    type='SCALAR' if v.ndim == 1 else 'VEC' + str(v.shape[-1]))
        if kind == 'POSITION':
            item.update(min=v.min(0).tolist(), max=v.max(0).tolist())
        if kind == 'COLOR_0':
            item['normalized'] = True
        doc['bufferViews'].append(dict(buffer=0, byteOffset=len(binary), byteLength=v.nbytes,
                                       target=34963 if kind == 'indices' else 34962))
        doc['accessors'].append(item)
        binary.extend(v.tobytes())
        binary.extend(bytes((-len(binary)) % 4))
        return len(doc['accessors']) - 1

    def material(name):
        if name not in materials:
            source = bpy.data.materials[name]
            rgb = [.3564, .0080, .00368, 1.] if name == 'VRT_Paint' else list(source.diffuse_color)
            pbr = dict(baseColorFactor=rgb, metallicFactor=source.metallic, roughnessFactor=source.roughness)
            item = dict(name=name, pbrMetallicRoughness=pbr)
            if rgb[3] < 1.:
                item['alphaMode'] = 'BLEND'
            materials[name] = len(doc['materials'])
            doc['materials'].append(item)
        return materials[name]

    node('body')['extras'] = dict(attribution=CREDIT)
    node('Bonnet', 'body', objects['Bonnet'].matrix_world.translation)
    # Keep lid vertices in body coordinates so procedural wraps align across the shut line.
    node('Bonnet_Panel', 'Bonnet', -origins['Bonnet'])
    node('Bonnet_Trim', 'Bonnet', -origins['Bonnet'])
    node('VRT_Wing', 'body')
    node('VRT_Engine', 'body')
    node('VRT_ExteriorCabin')
    for name in ROLLING:
        node(name, offset=objects[name].matrix_world.translation)

    missing = (indices.keys() - {'Bonnet'}) ^ groups.keys()
    require(not missing, f'Unexpected or missing geometry groups: {missing}')
    triangles = 0
    for name, slots in groups.items():
        print('Baking', name, flush=True)
        tree = occluders(name, groups)
        doc['nodes'][indices[name]]['mesh'] = len(doc['meshes'])
        primitives = []
        doc['meshes'].append(dict(name=name + '_Geometry', primitives=primitives))
        for mat, chunks in slots.items():
            vertices, idx = np.unique(np.concatenate(chunks), axis=0, return_inverse=True)
            idx = idx.ravel()
            positions, normals = vertices[:, :3], vertices[:, 3:]
            origin = origins[name] if name in ROLLING else np.zeros(3, np.float32)
            attr = {'POSITION': accessor((positions - origin) @ TO_GAME.T, 'POSITION'),
                    'NORMAL': accessor(normals @ TO_GAME.T, 'NORMAL')}
            if mat in AO_RECEIVERS:
                ao = ambient(tree, positions, normals, idx, name)
                colors = np.full((len(positions), 4), 255, np.uint8)
                colors[:, :3] = np.rint(ao[:, None] * 255).astype(np.uint8)
                attr['COLOR_0'] = accessor(colors, 'COLOR_0')
            index_data = idx.astype(np.uint16 if len(vertices) < 65535 else np.uint32)
            primitives.append(dict(attributes=attr, indices=accessor(index_data, 'indices'), material=material(mat)))
            triangles += len(idx) // 3
        del tree

    def chunk(label, data):
        return struct.pack('<I4s', len(data), label) + data

    doc['buffers'].append(dict(byteLength=len(binary)))
    header = json.dumps(doc, separators=(',', ':'), allow_nan=False).encode('utf-8')
    header += b' ' * ((-len(header)) % 4)
    data = chunk(b'JSON', header) + chunk(b'BIN\0', binary)
    return struct.pack('<4sII', b'glTF', 2, len(data) + 12) + data, triangles


def validate(data, expected_triangles):
    """Check the packed file that will reach the player, including the armature-free hierarchy."""
    require(len(data) <= MAX_BYTES, f'File over budget at {len(data)} bytes')
    magic, version, size, length, label = struct.unpack_from('<4sIII4s', data)
    require((magic, version, size, label) == (b'glTF', 2, len(data), b'JSON'), 'Invalid GLB header')
    doc = json.loads(data[20:20 + length])
    size, label = struct.unpack_from('<I4s', data, 20 + length)
    require(label == b'BIN\0' and size + length + 28 == len(data), 'Truncated geometry')
    require('EXT_meshopt_compression' in doc['extensionsRequired'], 'Missing meshopt compression')
    nodes = {item['name']: item for item in doc['nodes']}
    names = lambda ids: {doc['nodes'][i]['name'] for i in ids}
    hierarchy = {'body': {'Bonnet', 'VRT_Wing', 'VRT_Engine'}, 'Bonnet': {'Bonnet_Panel', 'Bonnet_Trim'}}
    roots = {'body', 'VRT_ExteriorCabin', *ROLLING}
    require(names(doc['scenes'][0]['nodes']) == roots, 'Bad scene roots')
    require(len(nodes) == len(doc['nodes']) and nodes.keys() == roots.union(*hierarchy.values()), 'Bad node names')
    require(nodes['body']['extras']['attribution'] == CREDIT, 'Missing CC BY credit')
    mats = [m['name'] for m in doc['materials']]
    require(len(mats) == len(MATERIALS) and set(mats) == MATERIALS, f'Material mismatch: {set(mats) ^ MATERIALS}')

    def check(actual, target, label):
        require(np.allclose(actual, target, rtol=0., atol=.001), f'Wrong {label}: {actual} vs {target}')

    check(nodes['Bonnet']['translation'], HINGE, 'hinge')
    for name in hierarchy['Bonnet']:
        check(nodes[name]['translation'], np.negative(HINGE), name)
    for name in ROLLING:
        half, radius, z = AXLES[name[-2]]
        check(nodes[name]['translation'], [-half if name.endswith('L') else half, radius, z], name)

    triangles = 0
    calls = 0
    seen = set()
    for name, item in nodes.items():
        require(names(item.get('children', [])) == hierarchy.get(name, set()), f'Wrong children on {name}')
        if name == 'Bonnet':
            continue
        for prim in doc['meshes'][item['mesh']]['primitives']:
            mat = mats[prim['material']]
            seen.add((name, mat))
            attrs = {key: doc['accessors'][index] for key, index in prim['attributes'].items()}
            pos, normal = attrs['POSITION'], attrs['NORMAL']
            require(pos['componentType'] == 5126, 'CarDamage needs float positions')
            require(normal['componentType'] == 5122 and normal['normalized'], 'Check -vn 12 for vortice.glb')
            require(mat not in AO_RECEIVERS or 'COLOR_0' in attrs, f'Missing AO on {name}/{mat}')
            count = doc['accessors'][prim['indices']]['count']
            require(count and count % 3 == 0 and prim.get('mode', 4) == 4, f'Bad triangles on {name}')
            triangles += count // 3
            calls += 1
            if mat == 'VRT_Tyre':
                radius = AXLES[name[-2]][1]
                check(pos['min'][1:], [-radius, -radius], name + ' tyre minima')
                check(pos['max'][1:], [radius, radius], name + ' tyre maxima')
            if mat == 'VRT_Paint' or name in ROLLING:
                offset = item.get('translation', [0])[0]
                require(max(abs(offset + pos[key][0]) for key in ('min', 'max')) <= 1.025,
                        f'Width exceeds 2.05 m on {name}/{mat}')
    require(all(('wheel_' + k, 'VRT_Tyre') in seen for k in CORNERS), 'Missing tyres')
    require(0 < triangles == expected_triangles <= MAX_TRIANGLES, f'Unexpected triangle count: {triangles}')
    print(f'{triangles} triangles, {len(mats)} materials, {calls} primitives, {len(data)} bytes')
    print('SHA256', hashlib.sha256(data).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--compare', type=Path, help='Require a byte-for-byte match against this GLB')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    source, output = args.source.resolve(strict=True), args.output.resolve()
    reference = args.compare.resolve(strict=True) if args.compare else None
    require(source.suffix.lower() == '.blend' and output.suffix.lower() == '.glb', 'Expected a .blend and a .glb')
    require(output != reference, 'Use a separate destination for comparison')
    require(bpy.app.background and not bpy.context.preferences.filepaths.use_scripts_auto_execute,
            'Run with --background --factory-startup --disable-autoexec')
    bpy.ops.wm.open_mainfile(filepath=str(source), use_scripts=False, load_ui=False)
    require(not bpy.data.libraries and not bpy.data.texts, 'Use the self-contained delivery scene')
    objects = bpy.context.scene.objects
    for name in ('body', 'Bonnet', 'VRT_ExteriorCabin', 'VRT_Engine', *ROLLING):
        require(name in objects and objects[name].type == 'EMPTY', f'Missing rig root {name}')

    raw, count = build(objects)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as folder:
        # The compressor selects 12-bit normals by basename, even for test builds.
        temp = Path(folder) / 'vortice.glb'
        temp.write_bytes(raw)
        subprocess.run(['node', str(ROOT / 'tools/compress_glb.mjs'), str(temp)], cwd=ROOT, check=True)
        data = temp.read_bytes()
        validate(data, count)
        if reference:
            require(data == reference.read_bytes(), f'Byte mismatch against {reference}')
            print('Byte-identical to', reference)
        temp.replace(output)
    print('Wrote', output)


if __name__ == '__main__':
    main()
