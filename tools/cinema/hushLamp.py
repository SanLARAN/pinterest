"""Ribbed HUSH lamp. Frame zero is the cold lens, 24 the lit one."""
import os
exec(compile(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'base.py'),encoding='utf-8-sig').read(),'base.py','exec'))
sc.render.resolution_y=round(W/3.5)
sc.render.film_transparent=True
sc.render.image_settings.color_mode='RGBA'
sc.view_settings.look='AgX - High Contrast'
cy.max_bounces=10;cy.glossy_bounces=4;cy.transmission_bounces=7
cy.sample_clamp_indirect=14;cy.sample_clamp_direct=80
cam.data.type='ORTHO';cam.data.ortho_scale=3.56;cam.data.dof.use_dof=False
view((0,-10,.295),(0,0,-.006),10,77,8)
sky.inputs[1].default_value=.35
def metal(label,col,rough=.27):
    m=mat(label,col,rough,.89)
    dirt=tex(m,63,(1.8,1,7),4,.45)
    return weather(m,dirt,tuple(q*.51 for q in col),col,.00041,.25,(rough-.08,rough+.14))
brass=metal('Aged brass',(.32,.23,.123))
steel=metal('Machined chrome',(.55,.53,.49),.25)
alloy=metal('Black nickel',(.205,.198,.154),.29)
black=metal('Black undercoat',(.033,.035,.038))
seal=mat('EPDM',(.007,.009,.009),.58,.08)
groove=mat('Phillips recess',(.002,.003,.003),.84)
def lens(label,color,trans,rough=.125):
    m=mat(label,color,rough,.08,0,trans,1.51)
    shader(m).inputs['Coat Weight'].default_value=.31
    shader(m).inputs['Coat Roughness'].default_value=.095
    return m
rim=lens('Pressed glass, return',(.005,.174,.039),.33,.16)
glass=lens('Moulded green lens',(.013,.5,.18),.64)
reflect=mat('Elliptic silver',(.54,.91,.73),.16,.83)
lightbox=mat('Green after the filter',(.014,.83,.25),.29,.21,.23)
wire=mat('Filament',(.29,1,.28),.19,.12,3.8)
# Follow each step in the turned brass bezel around a pillowed rectangular path.
def loop(x,z,r,d):
    points=[]
    for j in range(4):
        for k in range(17):
            t=(j+k/16)*pi/2
            points.append(((x-r)*(1 if j in [0,3] else -1)+r*cos(t),-d,(z-r)*(1 if j<2 else -1)+r*sin(t)))
    return points
def moulding(name,profile,m):
    vs=[];fs=[]
    for offset,d in profile:
        ps=loop(1.75-offset,.478-offset,max(.052,.15-offset*.64),d)
        n=len(ps);j=len(vs)
        if j:
            for i in range(n):
                b=(i+1)%n
                fs.append((j-n+i,j-n+b,j+b,j+i))
        vs+=ps
    return mesh(name,vs,fs,m,smo=True)
moulding('Cast steel',[(.004,-.11),(0,-.04),(0,.045),(.003,.060),(.012,.073),(.018,.075),(.065,.075),(.09,.065),(.103,.016)],alloy)
moulding('Highlights',[(.009,.070),(.016,.077),(.018,.079),(.029,.079),(.033,.077)],steel)
moulding('Powder coat',[(.034,.077),(.039,.08),(.073,.081),(.085,.075),(.105,.05)],black)
moulding('Chamfer',[(.071,.08),(.076,.083),(.080,.083),(.096,.062)],steel)
moulding('Rubber gasket',[(.089,.072),(.095,.075),(.107,.075),(.113,.066),(.122,.044)],seal)
moulding('Green return',[(.111,.040),(.113,.09),(.12,.102),(.135,.113),(.15,.115),(.165,.102),(.177,.066)],rim)
moulding('Inner silver line',[(.151,.103),(.157,.106),(.161,.105),(.167,.081)],reflect)
# A stronger centre, with a darker edge where the reflector turns into the gasket.
N=raw(lightbox)
dist=N('ShaderNodeVectorMath');dist.operation='DISTANCE'
link(lightbox,N('ShaderNodeTexCoord').outputs['Generated'],dist,0)
link(lightbox,(.5,0,.5),dist,1)
link(lightbox,ramp(lightbox,dist.outputs[1],(.051,1,.34),(.005,.084,.013),.04,.62),shader(lightbox),'Emission Color')
box((0,.091,0),(3.225,.12,.665),lightbox,.05)
# One convex Fresnel cell for each flute. A microprism on the back bounces light towards the ridges.
def flutes():
    vs=[];fs=[]
    nx,nz=41,9
    dx=3.194/nx;dz=.652/nz
    for ix in range(nx):
        for iz in range(nz):
            x=(ix+.5-nx*.5)*dx;z=(iz+.5-nz*.5)*dz
            if abs(x)>1.55 and abs(z)>.26:
                ball((x,-.045,z),(.054,.046,.048),rim)
                continue
            base=len(vs)
            for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]:vs.append((x+i*dx*.49,-.023,z+j*dz*.49))
            fs.append(tuple(base+k for k in [3,2,1,0]))
            for r,d in [(1,.088),(.93,.101),(.70,.114),(.40,.121),(.12,.124)]:
                q=len(vs)
                for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]:
                    vs.append((x+i*dx*.50*r,-d+.011*j*r+.005*i*r,z+j*dz*.50*r))
                for k in range(4):
                    b=(k+1)%4;fs.append((q-4+k,q-4+b,q+b,q+k))
            fs.append(tuple(q+k for k in range(4)))
            ball((x,.008,z),(.032,.026,.031),reflect,level=1)
    return mesh('Convex prisms',vs,fs,glass)
flutes()
for k in [0]:
    tube([(k*.864+.003*n,.0004,.018*sin(n*.66)) for n in range(-65,66)],.009,wire,res=2)
F=(pi/2,0,0)
for i in [-1,1]:
    x=1.69*i
    cyl((x,-.08,0),.043,.01,seal,rot=F,n=40)
    cyl((x,-.089,0),.033,.014,steel,rot=F,n=32,bev=.0045)
    for k in range(2):box((x,-.096,0),(.049,.002,.009),groove,.0008,rot=(0,k*pi/2+.63*i,0))
for i in [-1,1]:
    light((i*1.95,-.47,.07),(i*1.15,0,0),(.75,.91,1),2,.15,h=.94)
light((-.37,-.81,1.67),(0,0,0),(.88,.96,1),23,4.2,h=.44)
light((.92,-.62,-1.34),(0,0,.24),(1,.81,.62),10,3.8,h=.19)
light((-.5,-2.16,.26),(0,0,0),(1,.94,.78),5,1.82,h=.17)
light((-.39,-1.13,.94),(0,0,0),(.88,.95,1),3.7,3.4,h=.083)
points=[]
for k in [0]:
    points.append(light((k*.91,-.007,.054),None,(.089,1,.31),.65,.115,'POINT'))
def anim(i):
    f=i/24
    shader(lightbox).inputs['Emission Strength'].default_value=.21+f*8.15
    shader(wire).inputs['Emission Strength'].default_value=.67+f*32
    shader(rim).inputs['Emission Strength'].default_value=.13+f*.67
    for p in points:p.data.energy=.024+1.14*f
    for m in [lightbox,wire,rim]:shader(m).inputs['Emission Strength'].keyframe_insert('default_value',frame=i)
    for p in points:p.data.keyframe_insert('energy',frame=i)
sc.frame_start=0;sc.frame_end=24
do_render()
sc.frame_set(24)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(job+'.blend'),compress=True)
