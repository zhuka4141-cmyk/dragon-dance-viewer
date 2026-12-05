import bpy, json, os, sys
from pathlib import Path
from mathutils import Vector

out = Path(__file__).resolve().parents[1] / 'public' / 'assets'
out.mkdir(parents=True, exist_ok=True)
s = bpy.context.scene
# Blender world axes: lateral X, tail +Y, up Z.
parts = [
 ('shell','Main body',(0,0,.012)), ('nose','Nose and front wing',(0,-.045,.009)),
 ('tail','Rear wing',(0,.047,.024)), ('rear-wheel-l','Left rear wheel',(.044,0,0)),
 ('rear-wheel-r','Right rear wheel',(-.044,0,0)), ('rear-cap-l','Left rear wheel cover',(.077,0,0)),
 ('rear-cap-r','Right rear wheel cover',(-.077,0,0)), ('front-cap-l','Left front wheel cover',(.077,0,0)),
 ('front-cap-r','Right front wheel cover',(-.077,0,0)), ('front-wheel-l','Left front wheel',(.044,0,0)),
 ('front-wheel-r','Right front wheel',(-.044,0,0)), ('front-axle','Front axle and carriers',(0,-.024,-.017)),
 ('rear-axle','Rear axle and carriers',(0,.019,-.017)), ('helmet','Driver helmet',(0,0,.079)),
 ('halo','Cockpit and halo',(0,0,.052)), ('tether','Tether guide',(0,-.012,-.037)),
 # Follow the shell bore axis and clear the displaced rear wing by 15 mm.
 ('co2','CO₂ cartridge',(0,.108,.012)),
]
meshes = [o for o in s.objects if o.type == 'MESH' and not o.name.startswith('Studio')]
assert len(meshes) == len(parts)
objects = list(zip(meshes, parts))
mode = sys.argv[-1]

def center(exploded):
    pts = [o.matrix_world @ Vector(v) for o in meshes for v in o.bound_box]
    return Vector([(min(v[i] for v in pts)+max(v[i] for v in pts))/2 for i in range(3)])

if mode in ('render','proof','exploded','overlay'):
    cam = s.camera
    cam.data.type = 'ORTHO'
    s.cycles.samples = {'proof': 12, 'overlay': 40}.get(mode, 64)
    s.cycles.use_denoising = True
    s.render.resolution_x, s.render.resolution_y = 1920, 1200
    s.render.resolution_percentage = 45 if mode == 'proof' else 100
    s.render.image_settings.file_format = 'WEBP'
    s.render.image_settings.quality = 94
    if mode == 'overlay':
        s.render.film_transparent = True
        s.render.image_settings.color_mode = 'RGBA'
        s.objects['Studio shadow surface'].hide_render = True
    views = [(True, 'exploded')] if mode == 'exploded' else [(False, 'assembly'), (True, 'exploded')]
    for exploded, name in views:
        if exploded:
            s.objects['Studio shadow surface'].location.z -= .04
            for o, (_,_,offset) in objects:
                o.location += Vector(offset)
            bpy.context.view_layer.update()
        c = center(exploded)
        cam.location = c + Vector((.45,-.66,.86) if exploded else (.55,-.58,.51))
        cam.rotation_euler = (c-cam.location).to_track_quat('-Z','Y').to_euler()
        cam.data.ortho_scale = .54 if exploded else .33
        suffix = {'proof': '.proof', 'overlay': '-transparent'}.get(mode, '')
        s.render.filepath = str(out / (name + suffix + '.webp'))
        bpy.ops.render.render(write_still=True)
elif mode == 'export':
    s.cycles.samples = 4
    bpy.context.scene.render.bake.margin = 8
    for o in meshes:
        targets = []
        for slot in o.material_slots:
            mat = slot.material
            if not mat or not mat.use_nodes:
                continue
            bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf and bsdf.inputs['Base Color'].is_linked and bsdf.inputs['Base Color'].links[0].from_node.type != 'TEX_IMAGE':
                slot.material = mat.copy()
                targets.append(slot.material)
        if not targets:
            continue
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        layer = o.data.uv_layers.new(name='Web baked')
        uv_name = layer.name
        o.data.uv_layers.active = layer
        layer.active_render = True
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(island_margin=.004)
        bpy.ops.object.mode_set(mode='OBJECT')
        size = 2048 if o == meshes[0] else 1024
        img = bpy.data.images.new('Web ' + o.name, width=size, height=size, alpha=False)
        rewires = []
        for mat in {slot.material for slot in o.material_slots if slot.material}:
            tree = mat.node_tree
            n = tree.nodes.new('ShaderNodeTexImage')
            n.image = img
            tree.nodes.active = n
            if mat in targets:
                rewires.append((tree,n))
        print('Baking',o.name,flush=True)
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, uv_layer=uv_name)
        img.pack()
        for tree,n in rewires:
            bsdf = next(x for x in tree.nodes if x.type=='BSDF_PRINCIPLED')
            tree.links.new(n.outputs['Color'], bsdf.inputs['Base Color'])
            uv = tree.nodes.new('ShaderNodeUVMap')
            uv.uv_map = uv_name
            tree.links.new(uv.outputs[0],n.inputs['Vector'])
    c = center(False)
    bpy.ops.object.select_all(action='DESELECT')
    manifest = []
    for o,(id,label,(x,y,z)) in objects:
        o.name = id
        o.location -= c
        o.select_set(True)
        manifest.append(dict(id=id,name=label,offset=[x,z,-y]))
    bpy.ops.export_scene.gltf(filepath=str(out/'dragon.glb'), use_selection=True, export_animations=False, export_meshopt_compression_enable=True)
    (out/'parts.json').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf-8')
else:
    raise ValueError(mode)
