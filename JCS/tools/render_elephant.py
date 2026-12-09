"""Render the Elephant STL facing 8 directions, in the style of the other piece renders.

Run inside Blender (blender -b -P JCS/tools/render_elephant.py, or through a Blender
socket add-on). Writes elephant-0.png .. elephant-7.png to OUT: heading k faces
k*45 degrees on the board, 0 = right (east), counting anticlockwise as seen from above.
Style (assets/README.md): orthographic, 25 degrees up, toon shading, black Freestyle
outline, transparent background. Convert to WebP afterwards.
"""
import math
import os

import bpy
from mathutils import Vector

REPO = os.environ.get("JCS_REPO", "/home/mihai/personal/OnlineBoardGamers-Server")
STL = os.path.join(REPO, "JCS/assets/Elephant.STL")
OUT = os.environ.get("JCS_OUT", "/tmp/elephant-renders")
# The STL trunk points at -Y (towards the camera); +90 degrees turns it east.
FACE_EAST = float(os.environ.get("JCS_FACE_EAST", "90"))
SIZE = 600

# Clear objects only: resetting factory settings would also stop a Blender socket add-on.
for obj in list(bpy.data.objects):
	bpy.data.objects.remove(obj, do_unlink=True)
scene = bpy.context.scene
bpy.ops.wm.stl_import(filepath=STL)
piece = bpy.context.selected_objects[0]

# Centre on the origin, standing on z=0, about 2 units long.
bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
piece.location = (0, 0, 0)
piece.scale *= 2 / max(piece.dimensions)
bpy.context.view_layer.update()
piece.location.z -= min((piece.matrix_world @ Vector(c)).z for c in piece.bound_box)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

# Toon grey: diffuse -> shader-to-RGB -> 3 flat steps.
mat = bpy.data.materials.new("elephant")
mat.use_nodes = True
nodes, links = mat.node_tree.nodes, mat.node_tree.links
nodes.clear()
diffuse = nodes.new("ShaderNodeBsdfDiffuse")
diffuse.inputs["Color"].default_value = (0.42, 0.42, 0.44, 1)
to_rgb = nodes.new("ShaderNodeShaderToRGB")
ramp = nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.interpolation = "CONSTANT"
stops = ramp.color_ramp.elements
stops[0].position, stops[0].color = 0.0, (0.20, 0.20, 0.21, 1)
stops[1].position, stops[1].color = 0.35, (0.36, 0.36, 0.37, 1)
mid = stops.new(0.12)
mid.color = (0.27, 0.27, 0.28, 1)
emit = nodes.new("ShaderNodeEmission")
out = nodes.new("ShaderNodeOutputMaterial")
links.new(diffuse.outputs[0], to_rgb.inputs[0])
links.new(to_rgb.outputs["Color"], ramp.inputs["Fac"])
links.new(ramp.outputs["Color"], emit.inputs["Color"])
links.new(emit.outputs[0], out.inputs["Surface"])
piece.data.materials.clear()
piece.data.materials.append(mat)

sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 4
sun.rotation_euler = (math.radians(40), math.radians(15), math.radians(-30))
scene.collection.objects.link(sun)

# Orthographic camera looking from the south, 25 degrees up.
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.type = "ORTHO"
cam.data.ortho_scale = 2.6
elev = math.radians(25)
cam.location = (0, -10 * math.cos(elev), 10 * math.sin(elev) + 0.4)
cam.rotation_euler = (math.radians(90) - elev, 0, 0)
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items} else "BLENDER_EEVEE"
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = SIZE
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "Standard"
scene.render.use_freestyle = True
scene.render.line_thickness_mode = "ABSOLUTE"
scene.render.line_thickness = 2.5
lineset = scene.view_layers[0].freestyle_settings.linesets[0] if scene.view_layers[0].freestyle_settings.linesets else scene.view_layers[0].freestyle_settings.linesets.new("outline")
lineset.linestyle = lineset.linestyle or bpy.data.linestyles.new("outline")
lineset.linestyle.color = (0.05, 0.05, 0.05)
lineset.linestyle.thickness = 3.5

os.makedirs(OUT, exist_ok=True)
only = os.environ.get("JCS_ONLY")
for k in range(8):
	if only is not None and str(k) not in only.split(","):
		continue
	# Camera looks north (+Y), so board east is screen right; yaw anticlockwise from above.
	piece.rotation_euler = (0, 0, math.radians(FACE_EAST + k * 45))
	scene.render.filepath = os.path.join(OUT, f"elephant-{k}.png")
	bpy.ops.render.render(write_still=True)
print("rendered to", OUT)
