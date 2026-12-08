# Shrinks a rigged character GLB for the web: decimates the skinned mesh to a
# triangle budget (vertex groups survive), downsizes the textures and re-exports
# with WebP images. Animation is procedural in the game, so none is needed.
#   blender -b --factory-startup -P tools/blender/optimize_glb.py -- <in.glb> <out.glb> [tris=24000] [tex=1024]
import bpy, sys, os

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT = argv[0], argv[1]
TRIS = int(argv[2]) if len(argv) > 2 else 24000
TEX = int(argv[3]) if len(argv) > 3 else 1024

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

for ob in [o for o in bpy.data.objects if o.type == "MESH"]:
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris > TRIS:
        m = ob.modifiers.new("dec", "DECIMATE")
        m.ratio = TRIS / tris
        m.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = ob
        # the armature modifier must stay last, so the decimate goes first
        while ob.modifiers[0] != m:
            bpy.ops.object.modifier_move_up(modifier=m.name)
        bpy.ops.object.modifier_apply(modifier=m.name)
    print(f"[opt] {ob.name}: {tris} -> {sum(len(p.vertices) - 2 for p in ob.data.polygons)} tris")

for img in bpy.data.images:
    if img.size[0] > TEX:
        # normal and roughness maps carry less visible detail than the colour map
        side = TEX if "normal" not in img.name.lower() and "rough" not in img.name.lower() else TEX // 2
        img.scale(side, side)
        print(f"[opt] {img.name} -> {side}px")

# print bone heads so the game can tell which way the character faces
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
for b in arm.data.bones:
    if any(k in b.name for k in ("Foot", "Toe", "Arm", "Hips", "Head")):
        h = arm.matrix_world @ b.head_local
        print(f"[bone] {b.name} {h.x:.3f} {h.y:.3f} {h.z:.3f}")

os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format="GLB", export_image_format="WEBP", export_image_quality=82,
    export_animations=False, export_skins=True, export_apply=False, export_yup=True,
)
print("[opt] wrote", OUT, os.path.getsize(OUT) // 1024, "KB")
