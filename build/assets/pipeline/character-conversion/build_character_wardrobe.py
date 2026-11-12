"""Build the game's dressed cast with Blender 5.2 in background mode.

Run from the repository root:
  blender --background --factory-startup --python blender/build_character_wardrobe.py
Sources and licenses: character-wardrobe-SOURCES.txt. Original downloads are kept
in .tmp/character-sources; the shipped GLBs are self-contained and need no CDN.
"""

import bpy
import bmesh
import json
import math
import struct
import sys
from pathlib import Path
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / '.tmp/character-sources'
FANTASY = SOURCES / 'fantasy-standard/Modular Character Outfits - Fantasy[Standard]/Exports/glTF (Godot-Unreal)/Outfits'
OUTPUT = ROOT / 'src/client/public/models/wardrobe'

# source outfit, source head, height, torso width, head width, jaw, glasses/beard.
CAST = [
 ('male','01_Ellis_tailored_suit','men-Suit',1,1.88,.96,1.02,.10,'glasses'),
 ('male','02_Malik_hoodie','men-Hoodie',6,1.74,1.10,1.10,.08,''),
 ('male','03_Rowan_casual','men-Casual',3,1.83,.94,.94,-.05,''),
 ('male','04_Victor_workwear','men-Worker',10,1.76,1.06,1.08,.13,'beard'),
 ('male','05_Jules_punk','men-Punk',4,1.75,.88,.96,-.08,''),
 ('male','06_Oscar_farmer','men-Farmer',7,1.69,1.09,1.06,.10,'glasses'),
 ('male','07_Dante_traveler','Male_Ranger',9,1.91,1.00,.98,.02,'beard'),
 ('male','08_Soren_linen','Male_Peasant',8,1.72,.96,.98,-.06,'glasses'),
 ('female','01_Ava_evening_dress','women-Casual',1,1.78,.95,.97,-.02,''),
 ('female','02_Lena_casual','women-Formal',2,1.71,1.03,1.10,.04,'glasses'),
 ('female','03_Zoe_punk','women-Punk',3,1.82,.93,.95,-.05,''),
 ('female','04_Nora_suit','women-Suit',4,1.87,1.01,1.02,.04,'glasses'),
 ('female','05_Ivy_workwear','women-Worker',5,1.76,1.08,1.04,.07,''),
 ('female','06_Mira_traveler','Female_Ranger',4,1.92,.97,.99,-.02,''),
 ('female','07_Alma_linen','Female_Peasant',2,1.67,1.08,1.08,.06,'glasses'),
 ('female','08_Tess_field_vest','Female_Ranger_mix',3,1.81,1.00,1.04,.02,''),
]


def import_asset(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    objects = set(bpy.data.objects) - before
    rig = next(o for o in objects if o.type == 'ARMATURE')
    rig.animation_data_clear()
    for bone in rig.pose.bones:
        bone.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    return rig, objects


def bind(obj, rig):
    world = obj.matrix_world.copy()
    obj.parent = rig
    obj.matrix_world = world
    for mod in list(obj.modifiers):
        if mod.type == 'ARMATURE':
            obj.modifiers.remove(mod)
    mod = obj.modifiers.new('Character skeleton', 'ARMATURE')
    mod.object = rig


def trim_head(obj):
    """Keep only the actual head/neck; covered bodies cause clothing clipping."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    below = [v for v in bm.verts if (obj.matrix_world @ v.co).z < 1.505]
    bmesh.ops.delete(bm, geom=below, context='VERTS')
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def canonical_name(name):
    mapping = {'Root':'root','Body':'pelvis','Hips':'pelvis','Abdomen':'spine_01',
               'Torso':'spine_02','Chest':'spine_03','Neck':'neck_01','Head':'Head'}
    if name in mapping:
        return mapping[name]
    if '.' not in name:
        return None
    part, side = name.rsplit('.', 1)
    if side not in ('L','R'):
        return None
    target = {'Shoulder':'clavicle','UpperArm':'upperarm','LowerArm':'lowerarm',
              'Wrist':'hand','UpperLeg':'thigh','LowerLeg':'calf','Foot':'foot','PT':'ball'}.get(part)
    if target:
        return target+'_'+side.lower()
    for finger in ('Index','Middle','Ring','Pinky','Thumb'):
        if part.startswith(finger):
            index = int(part[len(finger):])
            return f'{finger.lower()}_{index:02d}_'+('leaf_' if index==4 else '')+side.lower()
    return None


def segment_end(rig, bone):
    """Use anatomical children, not the tiny control-bone tails of the old pack."""
    ends = {'Body':'Chest','Hips':'Abdomen','Abdomen':'Torso','Torso':'Chest',
            'Chest':'Neck','Neck':'Head','Shoulder':'UpperArm','UpperArm':'LowerArm',
            'LowerArm':'Wrist','UpperLeg':'LowerLeg','LowerLeg':'Foot',
            'pelvis':'spine_01','spine_01':'spine_02','spine_02':'spine_03',
            'spine_03':'neck_01','neck_01':'Head','clavicle':'upperarm',
            'upperarm':'lowerarm','lowerarm':'hand','thigh':'calf','calf':'foot'}
    if '.' in bone.name:
        part, side = bone.name.rsplit('.', 1)
        end = ends.get(part)
        child = rig.data.bones.get(f'{end}.{side}') if end else None
    elif bone.name.endswith(('_l','_r')):
        part, side = bone.name.rsplit('_', 1)
        end = ends.get(part)
        child = rig.data.bones.get(f'{end}_{side}') if end else None
    else:
        child = rig.data.bones.get(ends.get(bone.name,''))
    return rig.matrix_world @ (child.head_local if child else bone.tail_local)


def retarget_clothes(obj, old, target):
    """Fit each weighted garment segment to the canonical bind skeleton.

    Shortest-arc rotation preserves garment roll. Only segment length is scaled,
    so a longer arm doesn't also inflate a sleeve. Runtime uses the unchanged
    canonical joint axes for reactions, voting and the existing fall animation.
    """
    transforms = {}
    names = {}
    for group in obj.vertex_groups:
        name = canonical_name(group.name)
        bone = old.data.bones.get(group.name)
        dest = target.data.bones.get(name or '')
        if not bone or not dest:
            continue
        start = old.matrix_world @ bone.head_local
        end = segment_end(old,bone)
        new_start = target.matrix_world @ dest.head_local
        new_end = segment_end(target,dest)
        axis, new_axis = end-start, new_end-new_start
        # Wrist/finger controls in the legacy rig are tiny. Preserve hand shape
        # with a translated hand attachment instead of scaling by control length.
        # Body is a pelvis control, not a spine segment: translating its weights
        # preserves hip volume instead of compressing a torso-length control.
        stretch = bone.name.split('.')[0] in ('Hips','Abdomen','Torso','Chest','Neck','Shoulder','UpperArm','LowerArm','UpperLeg','LowerLeg')
        if stretch and axis.length > .02 and new_axis.length > .02:
            ratio = new_axis.length / axis.length
            unit = axis.normalized()
            rotation = unit.rotation_difference(new_axis.normalized())
        else:
            ratio,unit,rotation = 1, Vector((0,0,1)), None
        transforms[group.index] = (start,new_start,unit,ratio,rotation)
        names[group.index] = name
    matrix = obj.matrix_world.copy()
    weights = []
    for vertex in obj.data.vertices:
        point = matrix @ vertex.co
        result, total, mapped = Vector(), 0, {}
        for weight in vertex.groups:
            if weight.group not in transforms:
                continue
            start,dest,unit,ratio,rotation = transforms[weight.group]
            offset = point-start
            offset += unit*(offset.dot(unit)*(ratio-1))
            if rotation:
                offset = rotation @ offset
            result += (dest+offset)*weight.weight
            total += weight.weight
            name = names[weight.group]
            mapped[name] = mapped.get(name,0)+weight.weight
        vertex.co = result/total if total else point
        weights.append(mapped)
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    obj.vertex_groups.clear()
    groups = {}
    for index, mapped in enumerate(weights):
        for name, weight in mapped.items():
            if name not in groups:
                groups[name] = obj.vertex_groups.new(name=name)
            groups[name].add([index],weight,'REPLACE')
    bind(obj,target)
    obj.data.update()


def solid_material(name, color, metallic=0):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color,1)
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color,1)
    bsdf.inputs['Roughness'].default_value = .58
    bsdf.inputs['Metallic'].default_value = metallic
    return material


def tube(name, points, radius, material, rig):
    curve = bpy.data.curves.new(name,'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = 2
    spline = curve.splines.new('POLY')
    spline.points.add(len(points)-1)
    for p,co in zip(spline.points,points):
        p.co = (*co,1)
    obj=bpy.data.objects.new(name,curve)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(material)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active=obj
    bpy.ops.object.convert(target='MESH')
    obj=bpy.context.object
    group=obj.vertex_groups.new(name='Head')
    group.add(list(range(len(obj.data.vertices))),1,'REPLACE')
    bind(obj,rig)
    return obj


def spectacles(rig):
    material=solid_material('Eyeglasses | antique graphite',(.065,.050,.035),.65)
    result=[]
    for x in (-.032,.032):
        points=[(x+.026*math.cos(i*math.tau/40),-.101,1.699+.018*math.sin(i*math.tau/40)) for i in range(41)]
        result.append(tube('Spectacles | frame',points,.0023,material,rig))
    result.append(tube('Spectacles | bridge',[(-.006,-.103,1.701),(0,-.111,1.707),(.006,-.103,1.701)],.0019,material,rig))
    for side in (-1,1):
        result.append(tube('Spectacles | temple',[(side*.058,-.10,1.70),(side*.075,-.04,1.70),(side*.075,.015,1.69)],.0018,material,rig))
    return result


def facial_hair(rig):
    source=ROOT/'Universal Base Characters[Standard]/Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)/Hair_Beard.gltf'
    old,objects=import_asset(source)
    kept=[]
    for obj in objects:
        if obj.type=='MESH' and not obj.hide_render:
            bind(obj,rig)
            kept.append(obj)
    for obj in objects-set(kept):
        bpy.data.objects.remove(obj,do_unlink=True)
    return kept


def patch_scene_metadata(path, metadata):
    source=path.read_bytes()
    length=struct.unpack_from('<I',source,12)[0]
    doc=json.loads(source[20:20+length])
    doc['scenes'][doc.get('scene',0)]['extras']=metadata
    encoded=json.dumps(doc,separators=(',',':')).encode()
    encoded+=b' '*((-len(encoded))%4)
    binary=source[20+length:]
    path.write_bytes(struct.pack('<III',0x46546C67,2,20+len(encoded)+len(binary))+struct.pack('<II',len(encoded),0x4E4F534A)+encoded+binary)


def build_actor(spec):
    gender,filename,outfit,head_number,height,width,head_width,jaw,accessory=spec
    bpy.ops.wm.read_factory_settings(use_empty=True)
    heads=sorted((ROOT/f'src/client/public/models/{gender}-characters').glob('*.glb'))
    rig,base_objects=import_asset(heads[head_number-1])
    head_objects=[]
    for obj in base_objects:
        if obj.type!='MESH' or obj.hide_render:
            continue
        if any(s in obj.name.lower() for s in ('hair','eyes','eyebrow')):
            head_objects.append(obj)
        elif 'superhero_male' in obj.name.lower() or 'superhero_female' in obj.name.lower():
            trim_head(obj)
            head_objects.append(obj)
    for obj in base_objects-set(head_objects)-{rig}:
        bpy.data.objects.remove(obj,do_unlink=True)
    clothing=[]
    modern=outfit.startswith(('men-','women-'))
    if modern:
        old,objects=import_asset(SOURCES/'modern'/f'{outfit}.glb')
        for obj in objects:
            if obj.type=='MESH' and not obj.hide_render and not obj.name.endswith('_Head'):
                retarget_clothes(obj,old,rig)
                bm=bmesh.new()
                bm.from_mesh(obj.data)
                bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.00001)
                for face in bm.faces:
                    face.smooth=True
                for edge in bm.edges:
                    edge.smooth=len(edge.link_faces)==2 and edge.calc_face_angle(0)<math.radians(55)
                bm.to_mesh(obj.data)
                bm.free()
                obj.data.update()
                clothing.append(obj)
        for obj in objects-set(clothing):
            bpy.data.objects.remove(obj,do_unlink=True)
    else:
        new,objects=import_asset(FANTASY/f'{outfit.replace("_mix", "")}.gltf')
        for obj in objects:
            if obj.type=='MESH' and not obj.hide_render:
                # Shoulder armor distracts from the social game. Keep cloth and
                # leather silhouettes; only the dedicated traveler wears a hood.
                if 'Pauldr' in obj.name or ('_mix' in outfit and any(s in obj.name for s in ('Hood','Bracer'))):
                    continue
                clothing.append(obj)
        if '_mix' in outfit:
            # Roll the field vest hem up, leaving a different waist silhouette.
            for obj in clothing:
                if 'Body' in obj.name and 'Belt' not in obj.name:
                    for v in obj.data.vertices:
                        if v.co.z<.95:
                            v.co.z=.95+(v.co.z-.95)*.48
        for obj in head_objects:
            bind(obj,new)
        bpy.data.objects.remove(rig,do_unlink=True)
        rig=new
        for obj in objects-set(clothing)-{rig}:
            bpy.data.objects.remove(obj,do_unlink=True)
    objects=head_objects+clothing
    if accessory=='glasses':
        objects+=spectacles(rig)
    elif accessory=='beard':
        objects+=facial_hair(rig)
    # Different head/jaw proportions change faces as well as hairstyles. Apply
    # the same head deformation to brows, eyes, hair and accessories.
    for obj in objects:
        matrix=obj.matrix_world.copy()
        inverse=matrix.inverted()
        is_head=obj in head_objects or obj.name.startswith(('Spectacles','Hair_Beard'))
        for v in obj.data.vertices:
            p=matrix@v.co
            if is_head and p.z>1.51:
                lower=max(0,1-abs(p.z-1.64)/.09)
                p.x*=head_width*(1+jaw*lower)
                p.z=1.60+(p.z-1.60)*(1+(head_width-1)*.35)
            elif not is_head:
                p.x*=width
                p.y*=1+(width-1)*.55
            v.co=inverse@p
        obj.data.update()
    # Move joint locations with body widths while preserving the authored rolls.
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True)
    bpy.context.view_layer.objects.active=rig
    bpy.ops.object.mode_set(mode='EDIT')
    for bone in rig.data.edit_bones:
        for point in (bone.head,bone.tail):
            if point.z<1.53:
                point.x*=width
                point.y*=1+(width-1)*.55
    bpy.ops.object.mode_set(mode='OBJECT')
    for obj in objects:
        obj.name=filename+' | '+obj.name
    rig.name=filename+' | skeleton'
    # Texture resizing is an export optimization, not an artistic repaint.
    # Pack at 512px, sufficient for the table's screen size, and avoid the 4K
    # source maps multiplying across sixteen seats.
    used_materials={m for o in objects for m in o.data.materials if m}
    for material in used_materials:
        if not material.use_nodes:
            continue
        for node in material.node_tree.nodes:
            if node.type=='TEX_IMAGE' and node.image and max(node.image.size)>512:
                img=node.image
                ratio=512/max(img.size)
                img.scale(round(img.size[0]*ratio),round(img.size[1]*ratio))
                img.pack()
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects+[rig]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active=rig
    destination=OUTPUT/f'{gender}-characters'/f'{filename}.glb'
    destination.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(destination),export_format='GLB',use_selection=True,
        export_animations=False,export_skins=True,export_all_influences=False,
        export_yup=True,export_extras=True)
    patch_scene_metadata(destination,{'characterHeight':height,'wardrobe':outfit,'actor':filename,'voice':gender})
    print('CAST_EXPORTED',filename,destination.stat().st_size,flush=True)


if __name__=='__main__':
    selected=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    for spec in CAST:
        if not selected or spec[1] in selected:
            build_actor(spec)
