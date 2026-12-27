"""Vortice V10 form study. All dimensions are in metres.

Run with Blender 5.3 --background --factory-startup --python tools/blender/cars/build_vortice.py
Append -- preview or -- studio for the shape-review frames. Through the bridge,
use runpy.run_path(..., run_name='__main__') to build a separate live scene.
"""

from math import cos, sin, pi, sqrt, exp
from pathlib import Path
import sys

import bpy
import bmesh
from mathutils import Vector


ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'generated_images' / 'phase2-shape'
STUDY = 'Vortice V10 | Proportions'
AXLES = ((-1.31, .834, .327, .245), (1.31, .810, .348, .305))
# The driver uses the animated suit's helmet dimensions at 96% scale.
HELMET = (-.354, .125, .936)
STEERING = (-.354, -.359, .727)
FRONT, REAR = -2.106, 2.056
SILL = .117
ARCH_CLEARANCE = .027


def point(x, station, height):
  # The game faces -Z. Its vertical axis becomes Blender's Z.
  return Vector((x, -station, height))


def mix(a, b, t):
  return a + (b - a) * t


def ease(a, b, x):
  t = min(1, max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)


def steps(n, a=0, b=1):
  return [mix(a, b, i / n) for i in range(n + 1)]


def fair(keys):
  """Fit a natural cubic through a short series of measured stations."""
  n = len(keys)
  x, h = zip(*keys)
  length = [b - a for a, b in zip(x, x[1:])]
  slope = [(b - a) / d for a, b, d in zip(h, h[1:], length)]
  upper, curv = [0.] * n, [0.] * n
  for i in range(1, n - 1):
    k = length[i - 1]
    pivot = 2 * (k + length[i]) - k * upper[i - 1]
    upper[i] = length[i] / pivot
    curv[i] = (6 * (slope[i] - slope[i - 1]) - k * curv[i - 1]) / pivot
  for i in range(n - 2, 0, -1):
    curv[i] -= upper[i] * curv[i + 1]

  def at(s):
    i = 0
    while i < n - 2 and x[i + 1] < s:
      i += 1
    b = (s - x[i]) / length[i]
    a = 1 - b
    correction = (a**3 - a) * curv[i] + (b**3 - b) * curv[i + 1]
    return mix(h[i], h[i + 1], b) + correction * length[i]**2 / 6

  return at


def spline(control, segments=3):
  """A uniform cubic B-spline section. Closely paired points define a return."""
  p = [control[0]] * 2 + control + [control[-1]] * 2
  result = []
  for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
    for t in steps(segments)[:-1]:
      result.append((a*(1-t)**3 + b*(4-6*t*t+3*t**3) +
                     c*(1+3*t+3*t*t-3*t**3) + d*t**3) / 6)
  return result + [control[-1]]


class Surface:
  def __init__(self):
    self.vertices = []
    self.faces = []
    self.materials = []
    self.weld = {}

  def vertex(self, p):
    key = tuple(round(v, 6) for v in p)
    if key not in self.weld:
      self.weld[key] = len(self.vertices)
      self.vertices.append(p)
    return self.weld[key]

  def face(self, points, mat=0):
    indices = tuple(dict.fromkeys(self.vertex(p) for p in points))
    if len(indices) > 2:
      self.faces.append(indices)
      self.materials.append(mat)

  def join(self, a, b, mat=0):
    for p, q, r, s in zip(a, a[1:], b, b[1:]):
      self.face((p, q, s, r), mat)

  def lathe(self, profile, mat, count=80):
    prev = None
    for theta in steps(count, 0, 2*pi):
      row = [point(x, r * cos(theta), r * sin(theta)) for x, r in profile]
      if prev:
        self.join(prev, row, mat)
      prev = row

  def build(self, scene, name, materials, origin=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(self.vertices, [], self.faces)
    for m in materials:
      mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index', self.materials)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.000014)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    for face in bm.faces:
      face.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    if origin is not None:
      obj.location = origin
    return obj


def clay(name, grey, roughness):
  mat = bpy.data.materials.new('VRT Study | ' + name)
  mat.use_nodes = True
  bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
  mat.diffuse_color = bsdf.inputs['Base Color'].default_value = (grey, grey, grey, 1)
  bsdf.inputs['Roughness'].default_value = roughness
  return mat


def package(scene, materials):
  for index, (y, x, radius, width) in enumerate(AXLES):
    for side in [-1, 1]:
      name = 'wheel_' + ('R' if index else 'F') + ('L' if side < 0 else 'R')
      wheel = Surface()
      half = width / 2
      bead = .2413
      wall = [(half-.012, bead), (half-.010, bead+.009), (half-.003, bead+.017),
              (half, mix(bead, radius, .54)), (half-.005, radius-.019),
              (half-.012, radius-.007), (half-.021, radius-.0015), (half-.036, radius)]
      wheel.lathe([(-x, r) for x, r in wall] + list(reversed(wall)), 0)
      hub = [(-half+.012, bead), (-half+.012, 0), (half-.049, 0),
             (half-.049, .056), (half-.052, .082), (half-.027, .20),
             (half-.021, .222), (half-.020, .229), (half-.011, .233),
             (half-.010, .238), (half-.012, bead)]
      wheel.lathe([(side*u, h) for u, h in hub], 1)
      wheel.build(scene, name, materials, point(side*x, y, radius))
  # Keep the eye, helmet and wheel package available without showing a dummy in the study.
  for name, pos, scale in [
    ('Driver head envelope', HELMET, (.124, .160, .137)),
    ('Steering envelope', STEERING, (.179, .059, .179)),
  ]:
    guide = bpy.data.objects.new(name, None)
    scene.collection.objects.link(guide)
    guide.location = point(*pos)
    guide.empty_display_type = 'SPHERE'
    guide.empty_display_size = 1
    guide.scale = scale
    guide.hide_viewport = guide.hide_render = True


# The front shoulder arcs over the wheel before the door sinks into the intake.
WIDTH = fair([(FRONT,.796),(-2.014,.879),(-1.83,.936),(-1.51,.965),(-1.26,.968),
              (-.96,.945),(-.48,.914),(.01,.903),(.47,.92),(.92,.97),
              (1.33,.981),(1.67,.954),(1.935,.908),(REAR,.792)])
CREST = fair([(FRONT,.492),(-1.87,.602),(-1.55,.715),(-1.29,.768),(-1.0,.766),
              (-.58,.747),(.0,.780),(.55,.854),(1.12,.918),(1.55,.927),(REAR,.893)])
SPINE = fair([(FRONT,.414),(-1.86,.544),(-1.45,.706),(-1.13,.767),(-.12,.759),
              (.76,.808),(1.28,.842),(1.8,.844),(REAR,.859)])


def skin(y, side):
  w, z, c = WIDTH(y), CREST(y), SPINE(y)
  nose = ease(-1.10, FRONT, y)
  tail = ease(1.1, REAR, y)
  pinch = ease(-.96, .35, y) * ease(.95, .31, y)
  # The nose tip advances further than the cheek, leaving the wheel corners swept back.
  def top(f, h):
    return point(side*w*f, y + (.142*tail-.155*nose)*(1-.68*f*f-.32*f**8), h)

  ridge = .46 + .145*ease(FRONT, -1.2, y)
  hood = spline([top(0,c), top(.075,c), top(.28,c-.003),
                 top(ridge-.02,c-.020), top(ridge,c-.021),
                 top(ridge+.018,c-.019), top(.729,z-.038),
                 top(.79,z-.003), top(.808,z), top(.904,z-.01),
                 top(.974,z-.041), top(.978,z-.047)])
  # The raised haunch overtakes the lower door blade just behind the driver.
  belt = z - .072
  rake = ease(-.89,.61,y) * ease(.969,.688,y)
  arch = min(abs(y-y0) for y0, *_ in AXLES)
  lip = ease(.51, .35, arch)

  def flank(dx, h, recess=0):
    # Progressively sweep the outer inlet edge up towards the haunch.
    k = y - (h-.49)*.56
    throat = ease(-.43,.40,k)*ease(.62,.445,k)
    return point(side*(w-dx-recess*throat), y, h)

  edge = .165 + .018 * pinch + .073*tail
  rise = .132*rake + .052*tail
  upper = belt - .089
  lower = .242 + rise
  points = [
    hood[-1], flank(.011*w,z-.058), flank(.006,belt),
    flank(.005,belt-.007), flank(.012+pinch*.038,belt-.043),
    flank(.021+pinch*.044,belt-.078,.003), flank(.024+pinch*.046,belt-.089,.022),
    flank(.021+pinch*.050,mix(lower,upper,.765),.136),
    flank(.018+pinch*.062,mix(lower,upper,.32),.151),
    flank(.019+pinch*.06,lower+.011,.166), flank(.024+pinch*.054,lower,.165),
    flank(.021+pinch*.025,.222+rise,.034), flank(.019,.214+rise,.008),
    flank(.022,.21+rise), flank(.027,edge+.017), flank(.023,edge+.015),
    flank(.005,edge+.006), flank(.006,SILL+.015+tail*.086),
    flank(.014,SILL+tail*.081), flank(.028,SILL+tail*.079),
  ]
  for p in points[1:]:
    p.x += side*lip*.008
  return hood, spline(points)


def stations():
  result = []
  start = FRONT
  for y, _, r, _ in AXLES:
    a = r + ARCH_CLEARANCE
    left, right = y-a, y+a
    result += [(v, 0) for v in steps(round((left-start)/.035),start,left)[:-1]]
    result.append((left, 0))
    result += [(y-a*cos(t), r+a*sin(t)) for t in steps(48,0,pi)]
    result.append((right, 0))
    start = right
  return result + [(v, 0) for v in steps(12,start,REAR)]


def trim_at(flank, h):
  if h == 0:
    return flank
  result = [flank[0]]
  for a, b in zip(flank, flank[1:]):
    if b.z <= h:
      result.append(mix(a,b,(a.z-h)/(a.z-b.z)))
      break
    result.append(b)
  return result


def cap(surface, hood, flank, sign, side):
  prev = hood
  corner = hood[-1]
  for p in flank[1:]:
    t = (corner.z-p.z)/(corner.z-flank[-1].z)
    row = []
    for q in hood:
      f = q.x / corner.x
      core = (1-f*f)
      if sign < 0:
        brow = ease(.032,.342,t)
        chin = ease(.698,.924,t)
        crease = ease(.365+.12*t,.425+.12*t,f)*ease(.94,.77,f)
        depth = (.046*brow-.027*chin+.028*ease(.94,1,t))*core + .126*crease*ease(.135,.304,t)*ease(.835,.727,t)
        h = mix(q.z,flank[-1].z,t) + .029*crease*sin(t*pi)
      else:
        diffuser = ease(.696,.933,t)
        cut = ease(.15,.267,t)*ease(.568,.424,t)
        shoulder = ease(.33,.594,f)*ease(.99,.909,f)
        depth = -(.122*cut + .137*diffuser + .04*ease(.03,.24,t))*core
        depth += .027*shoulder*ease(.48,.69,t)
        h = mix(q.z,flank[-1].z,t) - .052*core*sin(pi*t) + .049*shoulder*sin(1.47*pi*t)*core
      row.append(Vector((p.x*f,q.y-depth,h)))
    row[-1] = p
    surface.join(prev,row)
    prev = row
  surface.face(prev + [point(0, -flank[-1].y, flank[-1].z)])


def body(scene, paint, liner):
  shell = Surface()
  for side in [-1,1]:
    prev = None
    for y, h in stations():
      hood, flank = skin(y, side)
      edge = trim_at(flank, h)
      root = edge[-1]
      sill = flank[-1]
      # A returned lip, a recessed vault and an opaque belly make the wheel opening legible.
      inner = .488 if y < 0 else .55
      rise = .017*ease(.327,.531,h) if y < 0 else 0
      vault = [root, root+Vector((-side*.009,0,0)), point(side*min(.895, abs(root.x)-.016),y,root.z+rise),
               point(side*min(.748, abs(root.x)-.023),y,root.z+rise), point(inner*side,y,root.z),
               point(inner*side,y,sill.z), point(0,y,sill.z)]
      if prev:
        oldhood, oldedge, oldvault = prev
        shell.join(oldhood,hood)
        length = min(len(edge),len(oldedge))
        shell.join(oldedge[:length],edge[:length])
        if len(edge) > length:
          for a, b in zip(edge[length-1:],edge[length:]):
            shell.face((oldedge[-1],a,b))
        elif len(oldedge) > length:
          for a,b in zip(oldedge[length-1:],oldedge[length:]):
            shell.face((edge[-1],a,b))
        shell.join(oldvault,vault,1)
      if y == FRONT or y == REAR:
        cap(shell,hood,flank,-1 if y==FRONT else 1,side)
      prev = hood, edge, vault
  return shell.build(scene,'VRT | Main volume',[paint,liner])

ROOF = fair([(-1.45,.651),(-1.28,.751),(-1.0,.871),(-.57,1.04),(-.33,1.132),
             (-.08,1.165),(.24,1.151),(.54,1.106),(.92,1.013),(1.44,.918),(1.93,.78)])
CROWN = fair([(-1.45,.718),(-1.1,.684),(-.55,.594),(-.10,.567),
              (.39,.553),(.97,.638),(1.49,.71),(1.93,.77)])
BELT = fair([(-1.45,.638),(-.93,.72),(-.62,.731),(-.08,.764),
             (.48,.806),(.91,.865),(1.54,.915),(1.93,.88)])


def canopy(scene, paint, glass):
  shell = Surface()
  # Vary the station of the two glass edges across the width for a swept screen.
  def section(y, u, side):
    high = ROOF(y)
    waist = .785 + .027*ease(.39,1.3,y)
    low = min(high-.108, BELT(y)-.026)
    crown = CROWN(y)
    if u <= 1:
      x = crown*u
      h = high - .024*u*u - .022*u**10
      h -= .048 * ease(.43,.8,y)*ease(1.8,1.24,y)*ease(.99,.8,u)
    else:
      t = u-1
      x = mix(crown,waist,t) + .012*sin(pi*t)
      h = mix(high-.046,low,t) + .012*sin(pi*t)
    return point(x*side, y, h)

  def limits(u):
    if u <= 1:
      return [-1.45,-1.267+.168*u**2,-.347+.09*u**2,.399-.033*u**2,
              1.413+.032*u**2,1.93]
    t=u-1
    return [-1.45,-1.099,-.257-.836*t, .366+.439*t,1.445,1.93]

  for side in [-1,1]:
    prev = None
    us = steps(24,0,1) + steps(3,1,1.094)[1:] + steps(14,1.094,1.84)[1:] + steps(3,1.84,2)[1:]
    for u in us:
      limits_at_u = limits(u)
      rows = []
      for i,(a,b,n) in enumerate(zip(limits_at_u,limits_at_u[1:],[9,19,22,25,10])):
        row = [section(y,u,side) for y in steps(n,a,b)]
        rows.append(row)
        if prev:
          is_window = ((u<=1 and i==1) or (1.094<u<=1.84 and i==2) or
                       (u<=.83 and i==3))
          shell.join(prev[i],row,int(is_window))
      prev=rows
    bottom = [p for row in prev for p in row[:-1]]+[prev[-1][-1]]
    shell.join(bottom,[Vector((.563*side,p.y,.586)) for p in bottom])
  return shell.build(scene, 'VRT | Canopy', [paint,glass])


def light(scene, name, source, target, size, width, power):
  data = bpy.data.lights.new('VRT | '+name,'AREA')
  data.energy = power
  data.shape = 'RECTANGLE'
  data.size = size
  data.size_y = width
  obj = bpy.data.objects.new(data.name,data)
  obj.location = point(*source)
  obj.rotation_euler = (point(*target)-obj.location).to_track_quat('-Z','Y').to_euler()
  scene.collection.objects.link(obj)


def studio(scene):
  scene.world = bpy.data.worlds.new('VRT | Neutral')
  scene.world.use_nodes = True
  sky = next(n for n in scene.world.node_tree.nodes if n.type=='BACKGROUND')
  sky.inputs[0].default_value = (.44,.44,.44,1)
  sky.inputs[1].default_value = .23
  ground = Surface()
  ground.face([point(x,y,-.0003) for x,y in [(-300,-300),(-300,300),(300,300),(300,-300)]])
  ground.build(scene,'VRT | Studio floor',[clay('Floor',.265,.82)])
  light(scene,'Softbox',(-3.1,-2.65,4.8),(0,-.34,.33),4.75,1.4,525)
  light(scene,'Ribbon',(2.87,2.7,3.6),(0,.48,.45),6.1,.92,550)
  light(scene,'Crown',(-.1,.28,5.5),(0,.15,.59),1.78,4.4,190)
  light(scene,'Bounce',(1.73,-5.2,2.15),(0,-1.6,.34),4.15,1.76,172)
  camera = bpy.data.cameras.new('VRT | Portrait')
  scene.camera = bpy.data.objects.new(camera.name,camera)
  scene.collection.objects.link(scene.camera)
  scene.render.engine = 'CYCLES'
  try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
  except TypeError:
    pass
  scene.render.resolution_x,scene.render.resolution_y = 1600,900
  scene.render.image_settings.file_format = 'PNG'
  scene.cycles.max_bounces = 3
  scene.cycles.samples = 16
  scene.cycles.use_denoising = True


VIEWS = {
  'front-three-quarter': ((-5.3,-6.6,2.28),58,.53,-.304),
  'rear-three-quarter': ((5.38,6.72,2.37),59,.55,.28),
  'side': ((-8,0,.99),5.21,.58,0),
  'front': ((0,-8.7,.91),2.79,.58,0),
  'rear': ((0,8.7,.91),2.79,.58,0),
  'low-front': ((4.11,-6.73,.588),58,.566,-.38),
}


def aim(scene,key):
  eye,lens,height,y = VIEWS[key]
  camera = scene.camera
  camera.location = point(*eye)
  camera.rotation_euler = (point(0,y,height)-camera.location).to_track_quat('-Z','Y').to_euler()
  if lens<10:
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = lens
  else:
    camera.data.type = 'PERSP'
    camera.data.lens = lens


def build():
  OUT.mkdir(exist_ok=True,parents=True)
  scene = bpy.data.scenes.new(STUDY)
  scene.unit_settings.system = 'METRIC'
  scene.unit_settings.scale_length = 1
  paint = clay('Clay',.242,.256)
  glass = clay('Glazing volume',.035,.303)
  tyre = clay('Rolling envelope',.042,.6)
  alloy = clay('Wheel blank',.14,.292)
  liner = clay('Vault',.027,.68)
  package(scene,[tyre,alloy])
  body(scene,paint,liner)
  canopy(scene,paint,glass)
  studio(scene)
  aim(scene,'front-three-quarter')
  bpy.context.window.scene = scene
  bpy.context.view_layer.update()
  for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
      view = area.spaces.active
      view.region_3d.view_distance = 6.05
      view.region_3d.view_location = (0,0,.59)
      view.region_3d.view_rotation = scene.camera.rotation_euler.to_quaternion()
      view.overlay.show_overlays = False
      view.shading.color_type = 'MATERIAL'
  return scene


def render(scene,mode):
  preview = mode == 'preview'
  scene.render.resolution_percentage = 41 if preview else 100
  scene.cycles.samples = 2 if preview else 9
  for key in VIEWS:
    aim(scene,key)
    scene.render.filepath = str(OUT/('preview-'*preview+key+'.png'))
    bpy.ops.render.render(write_still=True,scene=scene.name)


if __name__=='__main__':
  study = build()
  bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'vortice-shape.blend'),copy=True,compress=True)
  if '--' in sys.argv and bpy.app.background:
    render(study,sys.argv[-1])
