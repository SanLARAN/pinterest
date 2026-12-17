import bpy,sys,os,math,random,time
from math import sin,cos,pi,sqrt,tan,atan2,exp
from mathutils import Vector as V, Euler,noise
from pathlib import Path
from random import uniform as U,random as R,choice as pick
os.chdir(os.path.dirname(os.path.abspath(__file__)))
random.seed(353)
args=sys.argv[sys.argv.index('--')+1:]
job=args[0]; W=int(args[1]); S=int(args[2]); seq=args[3:]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
sc.render.engine='CYCLES'
p=bpy.context.preferences.addons['cycles'].preferences
p.compute_device_type='OPTIX';p.get_devices()
for d in p.devices:d.use=(d.type=='OPTIX')
cy=sc.cycles;cy.device='GPU';cy.samples=S
cy.use_adaptive_sampling=False
cy.use_denoising=True
cy.denoiser='OPTIX'
cy.max_bounces=5;cy.diffuse_bounces=1;cy.glossy_bounces=2;cy.transmission_bounces=4
cy.volume_bounces=0;cy.transparent_max_bounces=4
cy.caustics_reflective=False;cy.caustics_refractive=False
cy.sample_clamp_indirect=2.1;cy.sample_clamp_direct=9
cy.use_animated_seed=False
sc.render.threads_mode='FIXED';sc.render.threads=7
sc.render.use_persistent_data=True
sc.render.resolution_x=W; sc.render.resolution_y=round(W*804/1920/2)*2;sc.render.resolution_percentage=100
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGB'
sc.render.image_settings.compression=8
sc.render.fps=24
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast'
sc.view_settings.exposure=0
world=sc.world=bpy.data.worlds.new('Night')
world.use_nodes=True
sky=world.node_tree.nodes.get('Background');sky.inputs[0].default_value=(.105,.19,.3,1);sky.inputs[1].default_value=.21
cam=bpy.data.objects.new('ARRI',bpy.data.cameras.new('Prime'))
sc.collection.objects.link(cam);sc.camera=cam;cam.data.clip_start=.017;cam.data.clip_end=370;cam.data.dof.use_dof=True
cam.data.dof.aperture_blades=9;cam.data.dof.aperture_ratio=1.38
def look(ob,target,roll=0):
    q=(V(target)-ob.location).to_track_quat('-Z','Y')
    ob.rotation_euler=(q@Euler((0,0,roll)).to_quaternion()).to_euler()
def view(loc,to,focus,mm,f,roll=0):
    cam.location=loc;look(cam,to,roll);cam.data.lens=mm
    cam.data.dof.focus_distance=(V(focus)-V(loc)).dot((V(to)-V(loc)).normalized()) if isinstance(focus,(list,tuple,V)) else focus
    cam.data.dof.aperture_fstop=f
def ob(name,data,mat=None,par=None):
    a=bpy.data.objects.new(name,data);sc.collection.objects.link(a)
    if mat and not data.materials:data.materials.append(mat)
    if par:a.parent=par
    return a
def grp(name,pt=(0,0,0),rot=(0,0,0),par=None):
    a=ob(name,None,None,par);a.location=pt;a.rotation_euler=rot;return a
def mesh(name,vs,fs,m,par=None,smo=False):
    me=bpy.data.meshes.new(name);me.from_pydata(vs,[],fs);me.update()
    if smo:me.polygons.foreach_set('use_smooth',[True]*len(fs))
    return ob(name,me,m,par)
def bevel(a,w,n=3):
    if w:
        b=a.modifiers.new('Machined','BEVEL');b.width=w;b.segments=n;b.harden_normals=True
        b=a.modifiers.new('Weighted','WEIGHTED_NORMAL');b.keep_sharp=True
    return a
def box(pt,size,m,bev=0,par=None,rot=(0,0,0)):
    x,y,z=[s*.5 for s in size]
    vs=[(-x,-y,-z),(x,-y,-z),(x,y,-z),(-x,y,-z),(-x,-y,z),(x,-y,z),(x,y,z),(-x,y,z)]
    a=mesh('Housing',vs,[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],m,par)
    a.location=pt;a.rotation_euler=rot
    return bevel(a,bev)
def cyl(pt,r,h,m,par=None,rot=(0,0,0),bev=0,n=28,r2=None):
    vs=[(cos(i*2*pi/n)*rr,sin(i*2*pi/n)*rr,z) for z,rr in [(-h/2,r),(h/2,r if r2 is None else r2)] for i in range(n)]
    fs=[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]+[tuple(reversed(range(n))),tuple(range(n,2*n))]
    a=mesh('Lathe',vs,fs,m,par);a.location=pt;a.rotation_euler=rot
    return bevel(a,bev,2)
def rod(p,q,r,m,par=None,r2=None,n=9):
    d=V(q)-V(p)
    return cyl((V(p)+V(q))/2,r,d.length,m,par,d.to_track_quat('Z','Y').to_euler(),0,n,r2)
spheres={}
def ball(pt,size,m,par=None,rot=(0,0,0),level=2):
    if (level,m) not in spheres:
        import bmesh
        bm=bmesh.new();bmesh.ops.create_icosphere(bm,subdivisions=level,radius=1)
        for f in bm.faces:f.smooth=True
        me=bpy.data.meshes.new('Pearl');bm.to_mesh(me);bm.free();spheres[level,m]=me
    a=ob('Bead',spheres[level,m],m,par);a.location=pt;a.scale=size;a.rotation_euler=rot
    return a
def tube(ps,rad,m,par=None,closed=False,res=1):
    a=bpy.data.curves.new('Line','CURVE');a.dimensions='3D';a.bevel_resolution=res;a.bevel_depth=rad
    sp=a.splines.new('POLY');sp.points.add(len(ps)-1)
    for v,p in zip(sp.points,ps):
        v.co=(*p[:3],1);v.radius=p[3] if len(p)>3 else 1
    sp.use_cyclic_u=closed
    return ob('Line',a,m,par)
def ring(pt,r,rad,m,par=None,rot=(0,0,0),n=40):
    a=tube([(r*cos(i*2*pi/n),r*sin(i*2*pi/n),0) for i in range(n)],rad,m,par,True)
    a.location=pt;a.rotation_euler=rot;return a
def light(pt,to,col,pow,size,ty='AREA',h=0):
    l=bpy.data.lights.new('Source',ty);l.energy=pow;l.color=col
    if ty=='AREA':
        l.shape='RECTANGLE' if h else 'DISK';l.size=size
        if h:l.size_y=h
    elif ty in ('POINT','SPOT'):l.shadow_soft_size=size
    a=ob('Practical',l);a.location=pt
    if to:look(a,to)
    return a
def mat(name,c,rough=.45,met=0,glow=0,trans=0,ior=1.48):
    m=bpy.data.materials.new(name);m.use_nodes=True
    s=m.node_tree.nodes.get('Principled BSDF')
    s.inputs['Base Color'].default_value=(*c,1);s.inputs['Metallic'].default_value=met;s.inputs['Roughness'].default_value=rough
    s.inputs['IOR'].default_value=ior;s.inputs['Transmission Weight'].default_value=trans
    s.inputs['Emission Color'].default_value=(*c,1);s.inputs['Emission Strength'].default_value=glow
    return m
def shader(m):
    return m.node_tree.nodes.get('Principled BSDF')
def raw(m):return m.node_tree.nodes.new
def link(m,v,a,k):
    if hasattr(v,'is_output'):m.node_tree.links.new(v,a.inputs[k])
    else:a.inputs[k].default_value=v
def tex(m,scale,stretch=(1,1,1),detail=4,distort=.2):
    N=raw(m);co=N('ShaderNodeTexCoord');vec=N('ShaderNodeVectorMath');vec.operation='MULTIPLY'
    link(m,co.outputs['Object'],vec,0);link(m,stretch,vec,1)
    t=N('ShaderNodeTexNoise');link(m,vec.outputs[0],t,0)
    for k,v in [('Scale',scale),('Detail',detail),('Roughness',.62),('Distortion',distort)]:link(m,v,t,k)
    return t.outputs[0]
def ramp(m,v,lo,hi,p0=.22,p1=.78):
    n=raw(m)('ShaderNodeValToRGB');link(m,v,n,0)
    for e,c,u in zip(n.color_ramp.elements,[lo,hi],[p0,p1]):
        e.position=u;e.color=(*c,1)
    return n.outputs[0]
def weather(m,v,base,hi,depth=0,strength=.3,rough=None):
    link(m,ramp(m,v,base,hi),shader(m),'Base Color')
    if rough:link(m,ramp(m,v,[rough[0]]*3,[rough[1]]*3,.32,.71),shader(m),'Roughness')
    if depth:bump(m,v,depth,strength)
    return m
def bump(m,v,depth,strength):
    n=raw(m)('ShaderNodeBump');link(m,v,n,'Height');link(m,depth,n,'Distance');link(m,strength,n,'Strength')
    link(m,n.outputs[0],shader(m),'Normal')
def smooth(t):
    t=min(1,max(0,t));return t*t*(3-2*t)
def do_render():
    frames=[int(i) for i in seq] if seq[0]!='all' else list(range(int(seq[1]),int(seq[2])+1))
    Path(job).mkdir(exist_ok=True)
    if seq[0]=='all':
        anim(frames[len(frames)//2])
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(job+'.blend'),compress=True)
    for i in frames:
        start=time.time()
        sc.frame_set(i);anim(i)
        sc.render.filepath=os.path.abspath(job+'/%04d.png'%i)
        bpy.ops.render.render(write_still=True)
        print('FRAME',i,round(time.time()-start,3),flush=True)
