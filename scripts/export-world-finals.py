"""Export the archived World Finals track from a factory-startup Blender.

blender --background --factory-startup --python-exit-code 1 --python scripts/export-world-finals.py

Source CAD is Z-up in mm, start at +Y and finish at -Y. Blender's Y-up
export gives glTF (X - 73.5, Z - 805, 1750 - Y) * 0.001 in metres. The
positive-X CAD lane is at glTF X=0; the other lane is at X=-0.147 m.
Only the web GLB is written; never open or save the source Blender file.
"""

import json
import math
import struct
from pathlib import Path

import bpy
import numpy as np


VIEWER = Path(__file__).resolve().parents[1]
ARCHIVE = VIEWER.parent / 'work' / 'track'
STEP = 'Race Track World Finals 2022.step'
OUTPUT = VIEWER / 'public' / 'assets' / 'world-finals.glb'
ORIGIN_MM = np.array((73.5, 1750.0, 805.0))
DECK_Y_MM = (-20000.0, 4000.0)
LANE_MM = 147.0
DECK_SRGB = (0.850, 0.873, 0.893)


def linear(rgb):
    rgb = np.asarray(rgb)
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)


def srgb(rgb):
    return np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - 0.055)


def pbr(name, colour, roughness, metal=0.0, image=None, emission=None, strength=1.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.use_backface_culling = True
    tree = material.node_tree
    bsdf = next(node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED')
    rgba = (*linear(colour), 1.0)
    material.diffuse_color = rgba
    bsdf.inputs['Base Color'].default_value = rgba
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metal
    if image:
        node = tree.nodes.new('ShaderNodeTexImage')
        node.image = image
        node.extension = 'EXTEND'
        tree.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
        if emission:
            tree.links.new(node.outputs['Color'], bsdf.inputs['Emission Color'])
    elif emission:
        bsdf.inputs['Emission Color'].default_value = (*linear(emission), 1.0)
    if emission:
        bsdf.inputs['Emission Strength'].default_value = strength
    return material


def artwork(filename, max_edge, ground=None, pad=False):
    """Make compact, opaque inlaid graphics; transparent ink reveals the substrate."""
    source = bpy.data.images.load(str(ARCHIVE / filename))
    width, height = source.size
    scale = min(1.0, max_edge / max(width, height))
    width, height = round(width * scale), round(height * scale)
    if (width, height) != tuple(source.size):
        source.scale(width, height)
    if ground is None:
        source.pack()
        return source

    pixels = np.empty((height, width, 4), dtype=np.float32)
    source.pixels.foreach_get(pixels.ravel())  # Byte Blender images expose sRGB here.
    alpha = pixels[:, :, 3:4]
    pixels[:, :, :3] = srgb(linear(pixels[:, :, :3]) * alpha + linear(ground) * (1 - alpha))
    pixels[:, :, 3] = 1
    bpy.data.images.remove(source)
    if pad:
        # A plain edge lets the texture clamp to its base coat outside the painted area.
        bordered = np.empty((height + 8, width + 8, 4), dtype=np.float32)
        bordered[:] = (*ground, 1)
        bordered[4:-4, 4:-4] = pixels
        pixels = bordered
        height, width = pixels.shape[:2]
    image = bpy.data.images.new(filename, width, height, alpha=False)
    image.pixels.foreach_set(pixels.ravel())
    image.pack()
    return image


def mesh_object(parent, name, verts_mm, faces, materials, *, source, normals=None, uvs=None,
                slots=None, simplify=None):
    mesh = bpy.data.meshes.new(name)
    xyz = (np.asarray(verts_mm, dtype=np.float64) - ORIGIN_MM) * 0.001
    mesh.from_pydata(xyz.tolist(), [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj['cad_source'] = source
    for mat in materials:
        mesh.materials.append(mat)
    if slots is not None:
        mesh.polygons.foreach_set('material_index', slots)
    if uvs is not None:
        mesh.uv_layers.new(name='Archive graphics').uv.foreach_set('vector', uvs.ravel())
    if simplify:
        modifier = obj.modifiers.new('Web tessellation budget', 'DECIMATE')
        modifier.ratio = simplify
        modifier.use_collapse_triangulate = True
        with bpy.context.temp_override(object=obj):
            bpy.ops.object.modifier_apply(modifier=modifier.name)
        mesh = obj.data
        mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), dtype=bool))
        mesh.set_sharp_from_angle(angle=math.radians(35))
    elif normals is not None:
        mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), dtype=bool))
        mesh.normals_split_custom_set(normals)
    return obj


def group(name, parent=None, **extras):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    for key, value in extras.items():
        obj[key] = value
    return obj


class Cad:
    def __init__(self):
        self.data = np.load(ARCHIVE / Path(STEP).with_suffix('.npz'))
        meta = json.loads((ARCHIVE / Path(STEP).with_suffix('.json')).read_text(encoding='utf-8'))
        self.paths = {part['id']: ' / '.join(part['path']) for part in meta}
        self.cache = {}

    def extract(self, part, face_ids=None):
        if part not in self.cache:
            self.cache[part] = tuple(self.data[f'{key}{part}'] for key in ('v', 't', 'f', 'n'))
        verts, triangles, faces, normals = self.cache[part]
        normals = normals.reshape(-1, 3, 3)
        if face_ids is not None:
            mask = np.isin(faces, face_ids)
            triangles, faces, normals = triangles[mask], faces[mask], normals[mask]
        used, local = np.unique(triangles.ravel(), return_inverse=True)
        return verts[used], local.reshape(-1, 3), faces, normals.reshape(-1, 3)

    def object(self, parent, name, part, face_ids, base, *, paint=(), simplify=None, clip=False):
        xyz, triangles, faces, normals = self.extract(part, face_ids)
        if clip:
            # The straight rear span of each 1 mm thread extends past the track in the CAD.
            xyz[:, 1] = np.clip(xyz[:, 1], *DECK_Y_MM)
        materials = [base]
        slots = np.zeros(len(faces), dtype=np.int32)
        uvs = None
        for face_group, material, projection in paint:
            mask = np.isin(faces, face_group)
            slots[mask] = len(materials)
            materials.append(material)
            if projection is not None:
                if uvs is None:
                    uvs = np.full((len(faces), 3, 2), 0.5, dtype=np.float32)
                uvs[mask] = projection(xyz[triangles[mask]])
        return mesh_object(parent, name, xyz, triangles.tolist(), materials,
                           source=f'{STEP} | {self.paths[part]} [{part}]',
                           normals=normals, uvs=uvs, slots=slots, simplify=simplify)


def project(axis, bounds_x, vertical, bounds_y, image=None, reverse=False):
    def uv(xyz):
        u = (xyz[..., axis] - bounds_x[0]) / (bounds_x[1] - bounds_x[0])
        v = (xyz[..., vertical] - bounds_y[0]) / (bounds_y[1] - bounds_y[0])
        if reverse:
            u = 1 - u
        if image:
            size = np.array(image.size)
            return (np.stack((u, v), axis=-1) * (size - 8) + 4) / size
        return np.stack((u, v), axis=-1)
    return uv


def running_surface(parent, cad, deck):
    cad.object(parent, 'Rennbahn | 24 m deck extrusion', 0, range(1, 6), deck)
    xyz, _, _, _ = cad.extract(0, [0])
    lo, hi = xyz.min(0), xyz.max(0)
    assert np.allclose(lo, (-155, DECK_Y_MM[0], 805))
    assert np.allclose(hi, (155, DECK_Y_MM[1], 805))

    def ink(name, file):
        return pbr(name, DECK_SRGB, 0.41, image=artwork(file, 1536, DECK_SRGB))

    start = ink('START | printed race line', 'Racetrack Start Graphics.png')
    finish = ink('FINISH | printed race line', 'Racetrack Finish Graphics.png')
    denford = ink('Denford | printed lane branding', 'Racetrack Denford Logo.png')
    # Subdivide the one CAD top face at UV seams (no raised decal or depth fighting).
    xs = (lo[0], 0, hi[0])
    ys = (lo[1], -18005, -17963, 1575, 1618, 2820, 3540, hi[1])
    verts = [(x, y, lo[2]) for y in ys for x in xs]
    polygons, slots, uvs = [], [], []
    lookup = {1: (2, project(0, (lo[0], hi[0]), 1, (ys[2], ys[1]), reverse=True)),
              3: (1, project(0, (lo[0], hi[0]), 1, (ys[4], ys[3]), reverse=True))}
    for row in range(len(ys) - 1):
        for col in range(2):
            i = row * len(xs) + col
            face = (i, i + 1, i + 4, i + 3)
            polygons.append(face)
            slot, transform = lookup.get(row, (0, None))
            if row == 5:
                lane = LANE_MM * (col - 0.5)
                slot = 3
                lateral = ((lane + 60, lane - 60) if col == 1 else (lane - 60, lane + 60))
                transform = project(1, ys[5:7], 0, lateral, reverse=(col == 0))
            slots.append(slot)
            uvs.extend(transform(np.asarray([verts[index] for index in face])) if transform else [(0.5, 0.5)] * 4)
    return mesh_object(parent, 'Rennbahn | original deck top and archive markings', verts,
                       polygons, (deck, start, finish, denford), slots=np.asarray(slots, np.int32),
                       uvs=np.asarray(uvs, np.float32), source=f'{STEP} | Rennbahn face 0')


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = 'F1 in Schools | World Finals 2022'
    scene.unit_settings.system = 'METRIC'
    cad = Cad()
    root = group('World Finals 2022 | archive track', cad_source=STEP,
                 cad_origin_mm=ORIGIN_MM.tolist(), travel='+Z glTF = -Y STEP',
                 deck_length_m=24.0, lane_spacing_m=0.147)
    deck = pbr('Track | satin frost laminate', DECK_SRGB, 0.41)
    red = pbr('Track | vermilion powder coat', (0.73, 0.055, 0.080), 0.35, 0.15)
    silver = pbr('Track | anodised aluminium', (0.64, 0.67, 0.70), 0.32, 0.65)
    skirt = pbr('Track | graphite fabric skirt', (0.13, 0.15, 0.18), 0.78)
    nylon = pbr('Track | smoke nylon thread', (0.45, 0.49, 0.53), 0.53)
    chassis = pbr('Timing hardware | graphite enclosure', (0.18, 0.205, 0.24), 0.49, 0.25)
    rubber = pbr('Timing hardware | black polymer and cables', (0.075, 0.085, 0.10), 0.54)
    lens = pbr('Timing lamp | red signal lens', (0.71, 0.10, 0.14), 0.26,
               emission=(1, 0.13, 0.16), strength=0.9)

    track = group('Rennbahn | dual running lanes', root)
    running_surface(track, cad, deck)
    cad.object(track, 'Rennbahn | right outer guard', 0, range(6, 14), red)
    cad.object(track, 'Rennbahn | centre divider', 0, range(14, 26), silver,
               paint=(([20, 21, 25], chassis, None),))
    cad.object(track, 'Rennbahn | left outer guard', 0, range(26, 34), red)
    for side, part, faces in [('right', 2, range(252, 799)), ('left', 3, range(799, 1346))]:
        cad.object(track, f'Nylon Schnur | {side} tether', part, None, nylon, clip=True)
        cad.object(track, f'Rennbahn | {side} fabric skirt', 0, faces, skirt, simplify=0.016)

    panel = (0.12, 0.14, 0.17)
    start = group('Start Gate | timing gantry', root, cameraOccluder=True)
    start_image = artwork('Start Gate Front Side Graphics.png', 1536, panel, pad=True)
    lcd = artwork('Start Gate Display Graphics.png', 768)
    start_graphic = pbr('Start Gate | archive face livery', panel, 0.45, image=start_image)
    display = pbr('Start Gate | backlit timing display', panel, 0.43, image=lcd,
                  emission=(1, 1, 1), strength=0.38)
    cad.object(start, 'Rennbahn | Start Gate formed shell and mounts', 0, range(34, 76), red,
               paint=((list(range(34, 38)) + list(range(49, 58)) + list(range(65, 76)), chassis, None),))
    cad.object(start, 'Rennbahn | Start Gate front fascia and display', 0,
               list(range(76, 182)) + list(range(246, 252)), chassis,
               paint=(([85], start_graphic, project(0, (-151.25, 151.25), 2, (887, 1104), start_image, True)),
                      ([250], display, project(0, (-80, 80), 2, (963.01, 1052.44), reverse=True)),
                      ([92, 96], rubber, None)))
    for side, faces in [('right', range(182, 192)), ('left', range(192, 202))]:
        cad.object(start, f'Rennbahn | Start Gate {side} cable loom', 0, faces, rubber, simplify=0.012)

    finish = group('Finish Gate | timing gantry', root, cameraOccluder=True)
    finish_image = artwork('Finish Gate Front Graphics.png', 1536, panel, pad=True)
    finish_graphic = pbr('Finish Gate | archive face livery', panel, 0.45, image=finish_image)
    cad.object(finish, 'Rennbahn | Finish Gate formed shell and mounts', 0, range(218, 246), chassis)
    cad.object(finish, 'Rennbahn | Finish Gate front fascia', 0, range(202, 218), chassis,
               paint=(([206], finish_graphic, project(0, (-141, 141), 2, (940, 986), finish_image, True)),))
    for parent, ids in [(start, (4, 5, 1, 6, 7)), (finish, (10, 8, 11))]:
        for number, part in enumerate(ids, 1):
            cad.object(parent, f'Lampe | signal {number:02}', part, None, rubber,
                       paint=(([3, 4, 5], lens, None),), simplify=0.35)

    launch = group('Startblock | paired launch equipment', root, cameraOccluder=True)
    lid = (0.40, 0.43, 0.47)
    lid_image = artwork('Launch Block Graphics.png', 1024, lid, pad=True)
    painted_lid = pbr('Startblock | printed brushed lid', lid, 0.44, 0.32, image=lid_image)
    lid_base = pbr('Startblock | brushed lid body', lid, 0.44, 0.32)
    for side, part, offset in [('right', 9, 0), ('left', 12, -LANE_MM)]:
        cad.object(launch, f'Startblock | {side} launch box', part, None, rubber,
                   paint=((range(0, 118), chassis, None), (range(336, 443), lid_base, None),
                          (range(443, 650), silver, None),
                          ([346], painted_lid, project(0, (48.5 + offset, 95 + offset),
                                                       1, (2014, 1924), lid_image, True))), simplify=0.11)
    cad.data.close()
    assert len(bpy.data.objects) > 20
    return root


def verify_export(path):
    """Check the written GLB, not only the Blender-space design dimensions."""
    with path.open('rb') as binary:
        magic, version, length, json_length, chunk = struct.unpack('<4sIII4s', binary.read(20))
        assert (magic, version, length, chunk) == (b'glTF', 2, path.stat().st_size, b'JSON')
        gltf = json.loads(binary.read(json_length))
    assert all('bufferView' in image and 'uri' not in image for image in gltf['images'])
    assert not gltf.get('extensionsRequired'), 'The web GLB must not require a separate decoder.'
    nodes = {node['name']: node for node in gltf['nodes']}

    def bounds(name):
        node = nodes[name]
        assert not any(key in node for key in ('matrix', 'rotation', 'translation', 'scale'))
        primitives = gltf['meshes'][node['mesh']]['primitives']
        accessors = [gltf['accessors'][prim['attributes']['POSITION']] for prim in primitives]
        return np.min([acc['min'] for acc in accessors], axis=0), np.max([acc['max'] for acc in accessors], axis=0)

    top = bounds('Rennbahn | original deck top and archive markings')
    assert np.allclose(top, [(-0.2285, 0, -2.25), (0.0815, 0, 21.75)], atol=1e-6)
    assert np.allclose(bounds('Rennbahn | right outer guard'),
                       [(0.06, 0, -2.25), (0.087, 0.025, 21.75)], atol=1e-6)
    for side, centre in [('right', 0), ('left', -0.147)]:
        thread_min, thread_max = bounds(f'Nylon Schnur | {side} tether')
        assert abs((thread_min[0] + thread_max[0]) / 2 - centre) < 1e-6
        launch_min, launch_max = bounds(f'Startblock | {side} launch box')
        assert launch_min[1] >= -1e-6 and launch_max[2] < -0.13
    start_min, start_max = bounds('Rennbahn | Start Gate formed shell and mounts')
    assert 0.48 < start_min[2] < start_max[2] < 0.70
    finish_min, finish_max = bounds('Rennbahn | Finish Gate formed shell and mounts')
    assert 19.7 < finish_min[2] < finish_max[2] < 20.0
    mesh_names = [name for name, node in nodes.items() if 'mesh' in node]
    lo, hi = zip(*(bounds(name) for name in mesh_names))
    triangles = sum(gltf['accessors'][prim['indices']]['count'] // 3
                    for mesh in gltf['meshes'] for prim in mesh['primitives'])
    assert len(gltf['images']) == 7 and triangles < 90000 and length < 7_000_000
    print(f'PASS: {len(mesh_names)} meshes, {triangles:,} tris, {len(gltf["images"])} embedded graphics, {length:,} bytes')
    print(f'glTF bounds in metres: {np.min(lo, axis=0).round(6)} to {np.max(hi, axis=0).round(6)}')
    print(f'glTF deck top: {top[0].round(6)} to {top[1].round(6)}; guard top Y=0.025 m')


if __name__ == '__main__':
    build()
    result = bpy.ops.export_scene.gltf(filepath=str(OUTPUT), export_format='GLB', export_yup=True,
                                       export_extras=True, export_animations=False,
                                       export_cameras=False, export_lights=False)
    assert result == {'FINISHED'}
    verify_export(OUTPUT)
