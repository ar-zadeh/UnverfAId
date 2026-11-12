import bpy
import json
from pathlib import Path

ROOT = Path('G:/AIagainstHumanity')
bpy.ops.import_scene.gltf(filepath=str(ROOT / 'Universal Base Characters[Standard]/Base Characters/Godot - UE/Superhero_Male_FullBody.gltf'))
report = []
for obj in bpy.context.scene.objects:
    item = {'name': obj.name, 'type': obj.type, 'location': list(obj.location), 'dimensions': list(obj.dimensions)}
    if obj.type == 'MESH':
        item['materials'] = [m.name for m in obj.data.materials]
        item['vertices'] = len(obj.data.vertices)
        item['groups'] = [g.name for g in obj.vertex_groups]
        coords = [obj.matrix_world @ v.co for v in obj.data.vertices]
        item['bounds'] = [[min(c[i] for c in coords), max(c[i] for c in coords)] for i in range(3)]
        item['slices'] = []
        for z in [0.1, 0.3, 0.5, 0.7, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8]:
            points = [c for c in coords if abs(c.z - z) < 0.025]
            if points:
                item['slices'].append({'z':z,'count':len(points),'bounds':[[min(c[i] for c in points),max(c[i] for c in points)] for i in range(3)]})
    report.append(item)
(ROOT / 'blender/character-inspection.json').write_text(json.dumps(report, indent=2))
for area in bpy.context.screen.areas:
    if area.type == 'CONSOLE':
        area.type = 'VIEW_3D'
        area.spaces.active.region_3d.view_distance = 3.5
        area.spaces.active.region_3d.view_location = (0,0,1)
