"""Build the realistic cast without altering the authored body or face surfaces.

Run from the repository root with Blender 5.2:
  blender --background --factory-startup --python blender/build_realistic_characters.py
Optional source names after -- limit the build to selected actors. Downloaded
FBXs and original textures live in .tmp/character-repair/rocketbox; the generated
GLBs embed optimized 1024px textures and need no external image or network files.
"""
import bpy
import json
import math
import re
import struct
import tempfile
import sys
from pathlib import Path
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / '.tmp/character-repair/rocketbox'
OUT = ROOT / 'src/client/public/models/realistic'
EXPORT_TEMP = ROOT / '.tmp/character-repair/export-temp'
EXPORT_TEMP.mkdir(parents=True, exist_ok=True)
tempfile.tempdir = str(EXPORT_TEMP)

# Retain the authored mouth weights and hierarchy underneath Head. The rest
# surface stays identical; jaw, teeth, tongue and lips can now move together.
MOUTH_BONES = {
    'MJaw': 'jaw', 'MBottomLip': 'lip_lower', 'MTongue': 'tongue',
    'LMouthBottom': 'lip_lower_l', 'RMouthBottom': 'lip_lower_r',
    'MUpperLip': 'lip_upper', 'LUpperlip': 'lip_upper_l', 'RUpperlip': 'lip_upper_r',
    'LMouthCorner': 'mouth_corner_l', 'RMouthCorner': 'mouth_corner_r',
}
def imported(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    objects = set(bpy.data.objects) - before
    rig = next(o for o in objects if o.type == 'ARMATURE')
    rig.animation_data_clear()
    for p in rig.pose.bones:
        p.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    return rig, objects

def canonical_reference(gender):
    source = sorted((ROOT / f'src/client/public/models/{gender}-characters').glob('*.glb'))[0]
    rig, objects = imported(source)
    reference = {}
    for bone in rig.data.bones:
        global_matrix = rig.matrix_world @ bone.matrix_local
        reference[bone.name] = {
            'matrix': global_matrix,
            'head': rig.matrix_world @ bone.head_local,
            'tail': rig.matrix_world @ bone.tail_local,
            'parent': bone.parent.name if bone.parent else None,
        }
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)
    return reference

def remap_intact(obj, rig):
    world = obj.matrix_world.copy()
    old_points = [world @ v.co for v in obj.data.vertices]
    group_names = {g.index:canonical(g.name) for g in obj.vertex_groups}
    surface_vertices = {index for polygon in obj.data.polygons for index in polygon.vertices}
    weights = []
    for vertex in obj.data.vertices:
        mapped = {}
        for group in vertex.groups:
            name = group_names.get(group.group)
            if name and name in rig.data.bones:
                mapped[name] = mapped.get(name, 0) + group.weight
        if not mapped:
            if vertex.index in surface_vertices:
                raise RuntimeError(f'Unweighted surface vertex {obj.name}:{vertex.index}')
            # A few source FBXs contain isolated, unused hair vertices. They
            # do not form a rendered surface and are discarded on glTF export.
            mapped['Head'] = 1
        weights.append(mapped)
    # This only bakes the existing object matrix. No anatomical retargeting,
    # vertex fitting, smoothing, head replacement, or shape change occurs.
    obj.data.transform(world)
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    obj.vertex_groups.clear()
    groups = {}
    for index, mapped in enumerate(weights):
        total = sum(mapped.values())
        for name, weight in mapped.items():
            if name not in groups:
                groups[name] = obj.vertex_groups.new(name=name)
            groups[name].add([index], weight / total, 'REPLACE')
    for modifier in list(obj.modifiers):
        if modifier.type == 'ARMATURE':
            obj.modifiers.remove(modifier)
    obj.parent = rig
    obj.matrix_parent_inverse = Matrix.Identity(4)
    modifier = obj.modifiers.new('Character skeleton', 'ARMATURE')
    modifier.object = rig
    obj.data.update()
    bpy.context.view_layer.update()
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    delta = max(((evaluated.matrix_world @ v.co) - old_points[v.index]).length for v in evaluated.data.vertices)
    if delta > 0.00001:
        raise RuntimeError(f'Bind surface moved by {delta}: {obj.name}')
    print('EXACT_BIND_GEOMETRY', obj.name, 'max error', delta, flush=True)

def mesh_subset(obj, selected, label):
    """Copy only selected polygons, preserving positions, normals, UVs, weights."""
    source = obj.data
    polygons = [p for p in source.polygons if p.index in selected]
    vertex_indices = sorted({v for p in polygons for v in p.vertices})
    lookup = {old:new for new, old in enumerate(vertex_indices)}
    mesh = bpy.data.meshes.new(label)
    mesh.from_pydata([source.vertices[i].co for i in vertex_indices], [],
                     [[lookup[i] for i in p.vertices] for p in polygons])
    for material in source.materials:
        mesh.materials.append(material)
    loops = [i for p in polygons for i in p.loop_indices]
    for new, old in zip(mesh.polygons, polygons):
        new.material_index = old.material_index
        new.use_smooth = old.use_smooth
    for uv in source.uv_layers:
        target = mesh.uv_layers.new(name=uv.name)
        for i, old in enumerate(loops):
            target.data[i].uv = uv.data[old].uv
    mesh.normals_split_custom_set([source.corner_normals[i].vector for i in loops])
    clone = bpy.data.objects.new(label, mesh)
    bpy.context.collection.objects.link(clone)
    clone.parent = obj.parent
    clone.matrix_world = obj.matrix_world.copy()
    for group in obj.vertex_groups:
        new = clone.vertex_groups.new(name=group.name)
        for old_index in vertex_indices:
            for weight in source.vertices[old_index].groups:
                if weight.group == group.index:
                    new.add([lookup[old_index]], weight.weight, 'REPLACE')
    for modifier in obj.modifiers:
        if modifier.type == 'ARMATURE':
            mod = clone.modifiers.new(modifier.name, 'ARMATURE')
            mod.object = modifier.object
    mesh.update()
    return clone


def canonical(name):
    name = name.removeprefix('Bip01 ')
    if name in MOUTH_BONES:
        return MOUTH_BONES[name]
    main = {'Pelvis':'pelvis','Spine':'spine_01','Spine1':'spine_02','Spine2':'spine_03','Neck':'neck_01','Head':'Head'}
    if name in main:
        return main[name]
    match = re.fullmatch(r'([LR]) (Clavicle|UpperArm|Forearm|Hand|Thigh|Calf|Foot|Toe0)', name)
    if match:
        side, part = match.groups()
        return {'Clavicle':'clavicle','UpperArm':'upperarm','Forearm':'lowerarm','Hand':'hand',
                'Thigh':'thigh','Calf':'calf','Foot':'foot','Toe0':'ball'}[part] + '_' + side.lower()
    match = re.fullmatch(r'([LR]) Finger([0-4])([12]?)', name)
    if match:
        side, finger, segment = match.groups()
        return f'{("thumb","index","middle","ring","pinky")[int(finger)]}_{int(segment or "0")+1:02d}_{side.lower()}'
    # Unanimated face controls still follow Head, including the eyes and brows.
    return 'Head'


def load_source(name):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=str(SOURCE/name/'Export'/f'{name}.fbx'))
    objects = set(bpy.data.objects) - before
    rig = next(o for o in objects if o.type == 'ARMATURE')
    rig.animation_data_clear()
    for p in rig.pose.bones:
        p.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    meshes = [o for o in objects if o.type == 'MESH' and len(o.vertex_groups)]
    # A single rigid facing correction preserves all geometry and proportions.
    eye = sum((rig.matrix_world @ rig.data.bones[n].head_local for n in ('Bip01 LEye','Bip01 REye')), Vector()) / 2
    head = rig.matrix_world @ rig.data.bones['Bip01 Head'].head_local
    forward = eye - head
    rotation = Matrix.Rotation(-math.pi / 2 - math.atan2(forward.y, forward.x), 4, 'Z')
    worlds = {o:rotation @ o.matrix_world for o in meshes}
    rig.matrix_world = rotation @ rig.matrix_world
    for o, world in worlds.items():
        o.matrix_world = world
    bpy.context.view_layer.update()
    return rig, meshes, objects

def new_rig(source, reference):
    positions = {}
    for bone in source.data.bones:
        name = canonical(bone.name)
        if name != 'Head' or bone.name == 'Bip01 Head':
            positions[name] = source.matrix_world @ bone.head_local
    positions['root'] = Vector((0,0,0))
    scale = positions['Head'].z / reference['Head']['head'].z
    for side in ('l','r'):
        for finger in ('thumb','index','middle','ring','pinky'):
            positions[f'{finger}_04_leaf_{side}'] = positions[f'{finger}_03_{side}'] + (positions[f'{finger}_03_{side}'] - positions[f'{finger}_02_{side}']) * .7
        positions[f'ball_leaf_{side}'] = positions[f'ball_{side}'] + (reference[f'ball_leaf_{side}']['head'] - reference[f'ball_{side}']['head']) * scale
    arm = bpy.data.armatures.new('Canonical anatomy')
    rig = bpy.data.objects.new('Character skeleton', arm)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, data in reference.items():
        bone = arm.edit_bones.new(name)
        matrix = data['matrix'].to_quaternion().to_matrix().to_4x4()
        matrix.translation = positions[name]
        bone.matrix = matrix
        bone.length = max(.005, (data['tail'] - data['head']).length * scale)
        bone.use_connect = False
        bone.use_deform = True
    for name, data in reference.items():
        if data['parent']:
            arm.edit_bones[name].parent = arm.edit_bones[data['parent']]
    for source_name, target in MOUTH_BONES.items():
        original = source.data.bones['Bip01 ' + source_name]
        world = source.matrix_world @ original.matrix_local
        bone = arm.edit_bones.new(target)
        matrix = world.to_quaternion().to_matrix().to_4x4()
        matrix.translation = world.translation
        bone.matrix = matrix
        bone.length = max(.005, (source.matrix_world @ original.tail_local - world.translation).length)
        bone.use_deform = True
    for source_name, target in MOUTH_BONES.items():
        original = source.data.bones['Bip01 ' + source_name]
        arm.edit_bones[target].parent = arm.edit_bones[canonical(original.parent.name)]
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig

def image(path, color=True):
    cache = SOURCE / 'texture-cache'
    cache.mkdir(parents=True, exist_ok=True)
    is_opacity = '_opacity_' in path.stem
    extension = '.jpg' if color and not is_opacity else '.png'
    target = cache / (path.stem + '-1024' + extension)
    if not target.exists() or target.stat().st_mtime < path.stat().st_mtime:
        img = bpy.data.images.load(str(path), check_existing=False)
        img.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
        ratio = min(1, 1024 / max(img.size))
        if ratio < 1:
            img.scale(round(img.size[0] * ratio), round(img.size[1] * ratio))
        img.filepath_raw = str(target)
        img.file_format = 'JPEG' if extension == '.jpg' else 'PNG'
        img.save(quality=90)
        bpy.data.images.remove(img)
    img = bpy.data.images.load(str(target), check_existing=False)
    img.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
    img.pack()
    return img

def materials(meshes, source):
    directory = SOURCE/source/'Textures'
    for material in {m for o in meshes for m in o.data.materials if m}:
        stem = material.name.split('.')[0]
        material.use_nodes = True
        tree = material.node_tree
        tree.nodes.clear()
        output = tree.nodes.new('ShaderNodeOutputMaterial')
        principled = tree.nodes.new('ShaderNodeBsdfPrincipled')
        tree.links.new(principled.outputs['BSDF'], output.inputs['Surface'])
        principled.inputs['Metallic'].default_value = 0
        principled.inputs['Roughness'].default_value = .72 if stem.endswith('_body') else .63
        principled.inputs['Specular IOR Level'].default_value = .3
        color_path = directory/f'{stem}_color.tga'
        if not color_path.exists():
            color_path = directory/f'{stem}_opacity_color.tga'
        color = tree.nodes.new('ShaderNodeTexImage')
        color.image = image(color_path)
        tree.links.new(color.outputs['Color'], principled.inputs['Base Color'])
        if '_opacity_' in color_path.stem:
            tree.links.new(color.outputs['Alpha'], principled.inputs['Alpha'])
            material.surface_render_method = 'DITHERED'
            material.use_backface_culling = False
            principled.inputs['Roughness'].default_value = .95
            if stem.endswith('_glasses'):
                principled.inputs['Roughness'].default_value = .25
        else:
            normal_path = directory/f'{stem}_normal.tga'
            if normal_path.exists():
                normal = tree.nodes.new('ShaderNodeTexImage')
                normal.image = image(normal_path, False)
                normal_map = tree.nodes.new('ShaderNodeNormalMap')
                normal_map.inputs['Strength'].default_value = .65
                tree.links.new(normal.outputs['Color'], normal_map.inputs['Color'])
                tree.links.new(normal_map.outputs['Normal'], principled.inputs['Normal'])
        # The old specular color maps are not metalness or roughness maps.
        # Leave them out rather than incorrectly treating skin/cloth as metal.
        if source in ('Male_Adult_04', 'Female_Party_02') and stem.endswith(('_head', '_opacity')):
            # These curly hair cards share the head material. Suppress the
            # plastic specular bands while retaining their authored normals.
            principled.inputs['Roughness'].default_value = 1
            principled.inputs['Specular IOR Level'].default_value = 0

def eye_faces(mesh):
    eyes = {g.index for g in mesh.vertex_groups if g.name in ('Bip01 LEye','Bip01 REye')}
    verts = {v.index for v in mesh.data.vertices if sum(g.weight for g in v.groups if g.group in eyes) > .5}
    return {p.index for p in mesh.data.polygons if all(i in verts for i in p.vertices)}

def patch_metadata(path, name, gender, eyes, height):
    raw = path.read_bytes()
    old_size = struct.unpack_from('<I', raw, 12)[0]
    doc = json.loads(raw[20:20+old_size])
    doc['scenes'][doc.get('scene',0)]['extras'] = {
        'characterHeight':HEIGHTS.get(name, round(height, 4)), 'voice':gender,
        'sourceHeight':round(height, 4),
        'actor':name, 'intactAuthorMesh':True, 'eyePosition':[eyes.x, eyes.z, -eyes.y],
        'source':'Microsoft Rocketbox',
        'speakingRig':1,
    }
    for material in doc.get('materials',[]):
        if '_opacity' in material.get('name',''):
            material['alphaMode'] = 'BLEND'
            material.pop('alphaCutoff', None)
            material['doubleSided'] = True
            material.setdefault('pbrMetallicRoughness', {})['roughnessFactor'] = .95
            material.setdefault('extras', {})['blendCutoff'] = .02
        elif '_glasses' in material.get('name',''):
            material['alphaMode'] = 'BLEND'
            material['doubleSided'] = True
        if name in ('Male_Adult_04', 'Female_Party_02') and any(part in material.get('name', '') for part in ('_head', '_opacity')):
            material.setdefault('pbrMetallicRoughness', {})['roughnessFactor'] = 1
            material.setdefault('extensions', {}).setdefault('KHR_materials_specular', {})['specularFactor'] = 0
            if 'KHR_materials_specular' not in doc.setdefault('extensionsUsed', []):
                doc['extensionsUsed'].append('KHR_materials_specular')
    data = json.dumps(doc, separators=(',',':')).encode()
    data += b' ' * (-len(data) % 4)
    tail = raw[20+old_size:]
    path.write_bytes(struct.pack('<III',0x46546c67,2,20+len(data)+len(tail)) + struct.pack('<II',len(data),0x4e4f534a) + data + tail)

def build(gender, source, filename):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    reference = canonical_reference(gender)
    old, meshes, imported = load_source(source)
    eyes = sum((old.matrix_world @ old.data.bones[n].head_local for n in ('Bip01 LEye','Bip01 REye')), Vector()) / 2
    heights = [(obj.matrix_world @ vertex.co).z for obj in meshes for vertex in obj.data.vertices]
    height = max(heights) - min(heights)
    rig = new_rig(old, reference)
    materials(meshes, source)
    source_helpers = imported - set(meshes)
    result = []
    for mesh in meshes:
        selected_eyes = eye_faces(mesh)
        remap_intact(mesh, rig)
        if selected_eyes:
            other_faces = {p.index for p in mesh.data.polygons} - selected_eyes
            result += [mesh_subset(mesh, selected_eyes, 'Eyes'), mesh_subset(mesh, other_faces, source+' Body')]
            bpy.data.objects.remove(mesh, do_unlink=True)
            print('EYES_SPLIT', source, len(selected_eyes), flush=True)
        else:
            result.append(mesh)
    # Keep the original armature alive until every mesh has baked its original
    # world matrix and rebound. Parent deletion can otherwise invalidate a
    # cached source transform before a mesh is measured or remapped.
    for obj in source_helpers:
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in result+[rig]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    destination = OUT/f'{gender}-characters'/filename
    destination.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(destination), export_format='GLB', use_selection=True,
        export_animations=False, export_skins=True, export_all_influences=False,
        export_yup=True, export_extras=True)
    patch_metadata(destination, source, gender, eyes, height)
    print('REALISTIC_EXPORTED', destination, destination.stat().st_size, flush=True)

HEIGHTS = {
    'Business_Male_01':1.84, 'Male_Adult_03':1.76, 'Male_Adult_04':1.91,
    'Male_Adult_05':1.78, 'Male_Adult_10':1.82, 'Male_Adult_12':1.88,
    'Male_Adult_13':1.73, 'Male_Adult_17':1.86,
    'Business_Female_01':1.76, 'Business_Female_02':1.65,
    'Female_Adult_03':1.72, 'Female_Adult_04':1.79, 'Female_Adult_06':1.69,
    'Female_Adult_08':1.74, 'Female_Adult_14':1.67, 'Female_Party_02':1.81,
}

CAST = [
    ('male', 'Business_Male_01'),
    ('male', 'Male_Adult_03'),
    ('male', 'Male_Adult_04'),
    ('male', 'Male_Adult_05'),
    ('male', 'Male_Adult_10'),
    ('male', 'Male_Adult_12'),
    ('male', 'Male_Adult_13'),
    ('male', 'Male_Adult_17'),
    ('female', 'Business_Female_01'),
    ('female', 'Business_Female_02'),
    ('female', 'Female_Adult_03'),
    ('female', 'Female_Adult_04'),
    ('female', 'Female_Adult_06'),
    ('female', 'Female_Adult_08'),
    ('female', 'Female_Adult_14'),
    ('female', 'Female_Party_02'),
]

if __name__ == '__main__':
    requested = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    for gender, source in CAST:
        if not requested or source in requested:
            build(gender, source, source + '.glb')
