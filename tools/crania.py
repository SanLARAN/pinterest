"""Blender 5.3, from the project root. Optional -- output.blend after --python.
One Blender object per moving part. Units are metres, +Z in the game is -Y here.
"""
import bpy
import bmesh
import json
import math
import sys
from pathlib import Path
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
materials = []
for name, rgb in [('Cavity', (.011,.008,.009)), ('Tendon', (.15,.047,.03)),
                  ('Antler', (.52,.45,.32)), ('Ember', (1,.009,.002))]:
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb,1)
    materials.append(mat)
data = {}
bone, dark, eye, flesh = 8, 6, 9, 7


def start():
    global vertices, faces, kinds
    vertices, faces, kinds = [], [], []


def bridge(rings, k):
    # The six-handed rig has a stricter 4096 vertex budget. Its finger
    # joints take priority. Use a triangular cross section on cheek spines.
    if key=='crawler':
        n=7 if len(rings[0])==10 else 4 if k in (eye,dark) else 3
        rings=[[ring[j*len(ring)//n] for j in range(n)] for ring in rings]
    n = len(rings[0])
    top = len(vertices)
    for i, ring in enumerate(rings):
        base = len(vertices)
        vertices.extend((x,-z,y) for x,y,z in ring)
        if i:
            for j in range(n):
                a, b = base+j, base+(j+1)%n
                faces.append((a-n,b-n,b,a))
                kinds.append(k)
    if key=='crawler' and n<7:
        # The first end is buried in the jaw. Seal the visible ends of sockets.
        if k in (eye,dark):
            faces.append(tuple(range(base,base+n)))
            kinds.append(k)
        return
    faces.extend((tuple(reversed(range(top,top+n))), tuple(range(base,base+n))))
    kinds.extend((k,k))


def loft(sections, k=bone, n=10):
    # z, height of centre, half width, half height. Lower cheekbones
    # taper in towards the palate.
    rings = []
    for z, y, w, h in sections:
        ring = []
        for j in range(n):
            angle = math.tau*j/n
            c, s = math.cos(angle), math.sin(angle)
            ring.append((c*w*(1+.19*s), y+s*h, z))
        rings.append(ring)
    bridge(rings,k)


def tine(points, radii, k=bone, n=5):
    path = list(map(Vector, points))
    rings = []
    axis = Vector((0,0,1))
    for i, (p,r) in enumerate(zip(path,radii)):
        tangent = (path[min(len(path)-1,i+1)]-path[max(0,i-1)]).normalized()
        if abs(axis.dot(tangent))>.965:
            axis=Vector((1,0,0))
        v = tangent.cross(axis).normalized()
        axis = v.cross(tangent).normalized()
        ring = []
        for j in range(n):
            a = math.tau*j/n
            ring.append(p+(axis*math.cos(a)+v*math.sin(a))*r)
        rings.append(ring)
    bridge(rings,k)


def build(name, x, anchor=(0,0,0)):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    assert not mesh.validate(), name
    for m in materials:
        mesh.materials.append(m)
    for f,k in zip(mesh.polygons,kinds):
        f.material_index = k-6
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.calc_loop_triangles()
    ob = bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(ob)
    ob.location=(x,-anchor[2],anchor[1])
    for f in mesh.polygons:
        f.use_smooth=True
    # Keep only sharp creases on the sonar. Tiny triangulation edges should
    # not turn a dense skull into a solid white rectangle on a distant ping.
    around={}
    for f in mesh.polygons:
        for e in f.edge_keys:
            around.setdefault(e,[]).append(f.normal)
    hidden={e for e,ns in around.items() if len(ns)==2 and ns[0].dot(ns[1])>.23}
    indices=[]
    for f in mesh.loop_triangles:
        ids = list(f.vertices)
        flags = sum(1<<j for j in range(3) if tuple(sorted((ids[j],ids[(j+1)%3]))) not in around
                    or tuple(sorted((ids[j],ids[(j+1)%3]))) in hidden)
        indices.extend([*ids,(f.material_index+6)*8+flags])
    data[name]=[ [round(c*10000) for v in mesh.vertices for c in (v.co.x,v.co.z,-v.co.y)],indices ]
    print(name,len(mesh.loop_triangles),'triangles')
    return ob


def orbit(s,x,y,z,r):
    tine([(s*x,y,z-.045),(s*x,y,z-.014),(s*x,y,z)], [r*.7,r,r*.79],dark,7)
    tine([(s*x,y,z),(s*x,y,z+.013)], [.017,.011],eye,6)
    tine([(s*(x+.066),y-.003,z-.087),(s*(x+.051),y+.043,z),
          (s*x,y+.059,z+.011),(s*(x-.046),y+.034,z+.014)], [.033,.041,.033,.014])


for i,key in enumerate(('listener','crawler','howler')):
    x = (i-1)*1.6
    start()
    if i == 0:
        loft([(-.222,.088,.05,.058),(-.14,.097,.149,.154),(-.05,.08,.167,.164),
              (.04,.036,.105,.116),(.12,.008,.078,.073),(.25,-.032,.053,.054),
              (.36,-.055,.065,.044),(.411,-.066,.034,.029)])
        for s in (-1,1):
            orbit(s,.096,.073,.092,.057)
            # Curved beams, a brow tine, bifurcation and a broken tip.
            a=(.135*s,.31,-.126)
            b=(.293*s,.455,-.152)
            c=(.401*s,.617,-.21)
            d=(.51*s,.91,-.157)
            tine([(.083*s,.157,-.087),a,b,c,(.438*s,.77,-.195),d,
                  (.608*s,1.076,-.26),(.661*s,1.19+.062*s,-.225)],
                 [.059,.042,.034,.028,.024,.021,.014,.002],n=7)
            for path,rs in [
                ([a,(.174*s,.414,.055),(.235*s,.55,.145)],[.028,.018,.002]),
                ([b,(.259*s,.598,-.033),(.22*s,.783,.016)],[.025,.014,.002]),
                ([c,(.52*s,.678,-.33),(.639*s,.747,-.38),(.699*s,.839,-.379)],[.022,.016,.009,.002]),
                ([d,(.414*s,1.02,-.099),(.4*s,1.176,.035)],[.017,.012,.002]),
                ([d,(.641*s,.935,-.046),(.749*s,1.025,.006)],[.02,.011,.002]),
                ([(.114*s,.055,-.075),(.17*s,-.025,.011),(.098*s,-.049,.135)],[.036,.025,.014])]:
                tine(path,rs)
            tine([(.047*s,-.037,.343),(.042*s,-.045,.39)],[.017,.012],dark)
    elif i == 1:
        loft([(-.19,.04,.06,.05),(-.091,.056,.179,.137),(.028,.03,.212,.158),
              (.117,.008,.158,.121),(.193,-.06,.107,.041),(.223,-.08,.068,.025)])
        for s in (-1,1):
            orbit(s,.092,.012,.188,.066)
            for j in (0,2):
                tine([(.14*s,.055-j*.038,.015),(.236*s,.024-j*.045,.133),
                      ((.232-j*.022)*s,-.044-j*.065,.202),(.16*s,-.121-j*.064,.29)],
                     [.025,.024,.016,.0018],n=4)
            tine([(.055*s,.132,.068),(.11*s,.186,-.014),(.17*s,.241,-.166)],[.024,.018,.002])
    else:
        loft([(-.18,.027,.077,.063),(-.091,.055,.209,.179),(.026,.061,.231,.187),
              (.177,.037,.155,.13),(.295,-.01,.118,.074),(.389,-.05,.079,.047)],n=12)
        for s in (-1,1):
            orbit(s,.08,.1,.237,.045)
            orbit(s,.14,.053,.204,.031)
            for j in range(5):
                z=.153-j*.059
                tine([(.122*s,-.059,z),(.239*s,.02,z-.008),(.201*s,.173,z-.035),
                      (.112*s,.244+j*.014,z-.06),(.037*s,.237+j*.025,z-.081)],
                     [.023,.033,.031,.023,.009], n=4)
    for s in (-1,1):
        for j in (range(0,6,2) if i==1 else range(6)):
            w=(.073,.122,.151)[i]*(1-j*.081)
            z=(.114,.088,.132)[i]+j*(.048,.025,.046)[i]
            y=(-.048,-.086,-.063)[i]-j*.007
            tine([(w*s,y,z),(.96*w*s,y-.029,z+.014),(.87*w*s,y-.056-(j%2)*.025,z+.018)],
                 [.014,.012,.0015],n=3)
    head=build(key+'Head',x)
    start()
    for s in (-1,1):
        r=(.096,.158,.169)[i]
        length=(.429,.278,.454)[i]
        tine([(r*s,.04,.024),(r*1.03*s,-.044,.092),(.87*r*s,-.093,length*.59),
              (.56*r*s,-.107,length*.92),(0,-.093,length)], [.039,.035,.023,.021,.016],n=6)
        for j in (range(0,6,2) if i==1 else range(6)):
            w=r*(.99-.097*j)
            z=length*(.31+.118*j)
            tine([(s*w,-.08,z),(s*w*.86,-.031+(j%2)*.024,z+.021)],[.014,.0016],n=4)
    tine([(0,-.037,.017),(0,-.06,.116),(0,-.073,.203),(.018,-.115,.268)],[.04,.053,.032,.006],flesh)
    axis=[(0,-.06,-.02),(0,-.1,.01),(0,-.1,-.02)][i]
    jaw=build(key+'Jaw',x,axis)
    jaw.parent=head
    jaw.location.x=0
    jaw.rotation_euler.x=.25

# Chest and pelvis use their own animation pivots. Keep the rig origin at
# the waist in the game and lay out the shells for inspection in the file.
for i, key in enumerate(('listener','howler')):
    x = -1.6 if not i else 1.6
    scale = 1 if not i else 1.94
    start()
    sections = [(0,.157,.109),(.15,.128,.097),(.36,.119,.084),
                (.51,.147,.105),(.76,.216,.13),(.887,.248,.142),(.979,.122,.091)]
    rings = []
    for y,w,d in sections:
        ring=[]
        for j in range(12):
            a=math.tau*j/12
            ring.append((scale*w*math.cos(a),y,scale*d*math.sin(a)+y*.058))
        rings.append(ring)
    bridge(rings,flesh)
    for s in (-1,1):
        for j in range(5):
            h=.416+j*.103
            w=(.145+j*.024)*scale
            r=.014*scale
            tine([(s*.033,h+.061,-w*.49),(s*w*.86,h+.032,-w*.34),
                  (s*w*1.1,h-.049,w*.16),(s*w*.78,h-.081,w*.653),
                  (s*w*.248,h-.034,w*.92)],[r,r*1.24,r,r*.79,r*.36],bone,4)
        tine([(s*.061,.951,.095),(s*.212*scale,.926,.115),(s*.29*scale,.91,.066)],
             [.027*scale,.047*scale,.063*scale],flesh)
    for j in range(6):
        y=.193+j*.126
        tine([(0,y,-.066*scale),(0,y+.024,-.14*scale),(.009,y+.09,-.215*scale)],
             [.044*scale,.036*scale,.003],bone,4)
    if i:
        a=math.pi/2-.42
        vertices=[(x0,y0*math.cos(a)-z0*math.sin(a),z0*math.cos(a)+y0*math.sin(a)) for x0,y0,z0 in vertices]
    build(key+'Chest',x,(0,-1.31 if not i else -.66,-.24 if not i else -1.12))
    start()
    loft([(-.146,.09,.037,.023),(-.082,.041,.19,.103),(.017,.013,.21,.103),
          (.086,-.021,.17,.086),(.125,-.04,.082,.046)],flesh)
    vertices=[(x0*scale,y0*scale,z0*scale) for x0,y0,z0 in vertices]
    build(key+'Pelvis',x,(0,-1.38 if not i else -.82,-.24 if not i else -1.27))

out = Path('src/game/crania.js')
with out.open('w',encoding='utf8',newline='\n') as f:
    f.write('// Generated from tools/crania.py in Blender. 0.1 mm vertices, then triangle indices and edge flags.\n')
    f.write('export const crania = {\n')
    for key, arrays in data.items():
        f.write('  '+key+': [\n')
        for arr in arrays:
            f.write('    [\n')
            for j in range(0,len(arr),24):
                f.write('      '+','.join(map(str,arr[j:j+24]))+',\n')
            f.write('    ],\n')
        f.write('  ],\n')
    f.write('};\n')
if '--' in sys.argv:
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(sys.argv[sys.argv.index('--')+1]).resolve()))
