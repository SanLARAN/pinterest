"""HUSH / BIO HAZARD. 144 frames at 24 fps. Neon on enamel, spring contacts and a failing transformer.
blender -b --python bio.py -- Bio 1600 24 all 0 143
Use 'save' instead of 'all 0 143' to bake the animation curves into a .blend file.
"""
import os
exec(compile(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'base.py'),encoding='utf-8-sig').read(),'base.py','exec'))
sc.render.resolution_y=W//2
if job=='Matte':
    sc.render.film_transparent=True
    sc.render.image_settings.color_mode='RGBA'
sky.inputs[1].default_value=.006
cy.sample_clamp_direct=38
cy.sample_clamp_indirect=7
sc.view_settings.look='AgX - High Contrast'
random.seed(1712)
def patina(name,dark,high,k=.003,stretch=(1,1,1),metal=.82):
    m=mat(name,high,.28,metal)
    return weather(m,tex(m,18,stretch,6,.45),dark,high,k,.49,(.16,.54))
steel=patina('Cold steel',(.045,.054,.058),(.87,.86,.75),.002,(3,3,.6))
frame=patina('Blueblack alloy',(.001,.002,.003),(.091,.118,.15))
ox=patina('Copper',(.071,.011,.003),(.52,.252,.10),.004)
old=patina('Worn enamel',(.003,.004,.004),(.044,.045,.045),.002,(2,1,.41),.45)
rubber=mat('Insulation',(.005,.007,.011),.61)
ceramic=mat('Ceramic',(.256,.228,.176),.42)
water=mat('Rain',(.57,.71,.76),.094,.72,0,.26)
black=mat('Backing',(.002,.003,.004),.65,.21)
F=(pi/2,0,0)
box((0,.19,.05),(2.43,.07,1.08),black,.03)
for h in [.352,.062,-.36]:
    box((0,.045,h),(2.37,.099,.085),frame,.009)
for i in [-1,1]:
    box((i*.85,.097,.025),(.062,.066,1.097),ox,.006)
# Single-piece channels under shallow raised faces.
font=bpy.data.fonts.load('C:/Windows/Fonts/impact.ttf')
def title(ch,x,material,y,depth,edge):
    c=bpy.data.curves.new(ch,'FONT');c.font=font;c.body=ch;c.align_x='CENTER';c.align_y='CENTER'
    c.extrude=depth;c.bevel_depth=edge;c.bevel_resolution=4;c.resolution_u=18
    a=ob(ch,c,material);a.location=(x,y,.218);a.rotation_euler=F
    bpy.context.view_layer.objects.active=a;a.select_set(True);bpy.ops.object.convert(target='MESH');a.select_set(False)
    # Normalize cap height so H and S share the same baseline
    vs=[v.co for v in a.data.vertices]
    x0=min(v.x for v in vs);x1=max(v.x for v in vs)
    y0=min(v.y for v in vs);y1=max(v.y for v in vs)
    for v in vs:
        v.x=(v.x-(x0+x1)*.5)*(.505 if material==steel else .559)/(x1-x0)
        v.y=(v.y-(y0+y1)*.5)*(.723 if material==steel else .751)/(y1-y0)
    return a
for j,ch in enumerate('HUSH'):
    x=(j-1.5)*.599
    title(ch,x,frame,-.042,.073,.017)
    title(ch,x,steel,-.123,.019,.009)
    for col in [-1,1]:
        a=x+col*.207
        for z in ([.531,-.078] if ch=='H' else [.505] if ch=='U' else []):
            cyl((a,-.151,z),.014,.012,ox,rot=F,n=6,bev=.001)
            box((a,-.158,z),(.016,.002,.004),rubber,rot=(0,U(0,6),0))
    for k in range(104):
        u=U(-.257,.257);z=U(-.126,.562)
        if abs(u)<.149 and (ch!='H' or abs(z-.2)>.061):continue
        if ch=='S' or (ch=='U' and z<.04):continue
        r=U(.00043,.0043)
        ball((x+u,-.152,z),(r,.62*r,r*U(1,2.1)),water,level=1)
box((0,-.055,-.384),(2.459,.085,.401),old,.037)
for z in [-.563,-.216]:
    box((0,-.11,z),(2.399,.025,.014),steel,.004)
for s in [-1,1]:
    for k in range(3):
        tilt=U(.031,.091)
        tube([(s*(1.09+.13*sin(pi*t)+.079*sin(3*pi*t)+tilt),.014-.212*sin(pi*t),-.478+.515*t+.101*sin(5*t+k)) for t in (l/40 for l in range(41))],.006,ox if k==1 else rubber)
    for z in [-.542,-.243]:
        cyl((s*1.17,-.135,z),.013,.051,steel,rot=F,n=6)
red=mat('Neon red',(1,.00052,.00016),.23,.05,4)
green=mat('Neon green',(.00068,1,.052),.23,.05,4)
failing=green.copy();failing.name='Loose socket'
orange=mat('Spark',(1,.39,.027),.25,.04,23)
# Continuous hand-bent glass profiles, y=0…1 in the plane of the fixture.
paths={
'B':[[(0,0),(0,1),(.6,1),(.84,.966),(1,.843),(1,.693),(.88,.592),(.7,.515),(.06,.515)],[(.65,.515),(.87,.444),(1,.325),(1,.168),(.87,.056),(.65,0),(.07,0)]],
'I':[[(.47,0),(.47,1)]],
'O':[[(.49,0),(.22,.024),(.061,.136),(0,.31),(0,.75),(.093,.913),(.274,1),(.721,1),(.921,.919),(1,.768),(1,.246),(.934,.125),(.74,.026),(.53,0)]],
'H':[[(0,0),(0,1)],[(.03,.51),(.97,.51)],[(1,0),(1,1)]],
'A':[[(0,0),(.464,1),(.56,1),(1,0)],[(.147,.312),(.83,.312)]],
'Z':[[(0,1),(1,1),(0,0),(1,0)]],
'R':[[(0,0),(0,1),(.75,1),(.908,.951),(1,.83),(1,.69),(.882,.565),(.715,.511),(.04,.511)],[(.487,.511),(1,0)]],
'D':[[(0,0),(0,1),(.59,1),(.828,.936),(.964,.82),(1,.662),(1,.293),(.938,.165),(.78,.049),(.589,0),(.05,0)]]}
for j,ch in enumerate('BIOHAZARD'):
    tx=[-1.091,-.917,-.755,-.415,-.163,.101,.368,.638,.899][j]
    m=red if j<3 else failing if j>=7 else green
    for part in paths[ch]:
        pts=[(tx+.174*x,-.198,-.503+.236*z) for x,z in part]
        tube(pts,.0129,m,res=4)
        tube([(x,-.128,z) for x,y,z in pts],.018,frame,res=2)
        for x,y,z in (pts[0],pts[-1]):
            cyl((x,-.159,z),.013,.068,ox,rot=F,n=12)
            cyl((x,-.127,z),.021,.036,ceramic,rot=F,n=12)
            ball((x,y,z),(.013,.013,.013),m,level=2)
r=light((-.836,-.314,-.354),(-.811,0,-.174),(1,.009,.003),3.7,.64,h=.118)
g=light((.373,-.314,-.354),(.327,0,-.174),(.011,1,.135),4.8,1.23,h=.118)
cold=light((-.94,-1.47,1.57),(-.44,0,.312),(.72,.89,.98),63,1.33,h=.43)
light((1.21,.2,.91),(.514,0,.22),(.54,.861,1),81,.87,h=.237)
fill=light((.21,-2.14,.242),(0,0,.27),(.96,.91,.83),13,2.67,h=.64)
light((.0,-.081,1.08),(0,0,.2),(.385,.69,1),64,2.4,h=.112)
arc=light((1.083,-.219,-.508),None,(1,.32,.067),0,.09,'POINT')
sparks=[]
for j in range(21):
    fleck=ball((0,0,0),(.002,.002,.002),orange,level=1)
    sparks.append((fleck,U(-.78,.53),U(.056,.335),U(0,4)))
def animate(i):
    t=2*pi*i/144
    # Short interruptions only on HAZARD. No full-field strobe.
    k=.91+.047*sin(t*16)+.036*sin(t*25)
    cut=1-.999*smooth((i-39)/2)*smooth((47-i)/2)-.976*smooth((i-105)/2)*smooth((111-i)/2)
    flick=k*max(.001,cut);tail=flick*(.001 if i in [36,37,48,50,51,101,113] else 1)
    shader(green).inputs['Emission Strength'].default_value=flick*4.85
    shader(failing).inputs['Emission Strength'].default_value=tail*4.85
    shader(red).inputs['Emission Strength'].default_value=6.4+.22*sin(t*7)
    g.data.energy=4*flick+1.23*tail
    arc.data.energy=1.46 if i in [38,39,106,108] else 0
    cold.location.x=-.83+1.32*sin(t)
    look(cold,(0,0,.32))
    for o,v,w,b in sparks:
        d=((i-37 if i<78 else i-104)-b)/24
        o.location=(1.097+v*d,-.218-.12*d,-.454+w*d-1.92*d*d)
        o.rotation_euler[1]=atan2(v,w-3.84*d)
        o.scale=(.0013,.0013,.011+d*.014) if 0<d<.394 else (0,0,0)
    view(( .458*sin(t),-5.73+.057*cos(t),.082+.052*cos(t)),(0,-.1,-.005),5.584,73,5.6,.008*sin(t))
anim=animate
if seq[0]=='save':
    sc.frame_start=0;sc.frame_end=143
    for i in range(144):
        sc.frame_set(i);anim(i)
        def key(o,*keys):
            for k in keys:o.keyframe_insert(data_path=k,frame=i)
        key(cam,'location','rotation_euler')
        key(cold,'location','rotation_euler')
        for q in (g,arc):key(q.data,'energy')
        for q in (green,failing,red):key(shader(q).inputs['Emission Strength'],'default_value')
        for q,*_ in sparks:key(q,'location','rotation_euler','scale')
    sc.frame_set(21);sc.render.filepath='//Bio/'
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(job+'.blend'),compress=True)
else:do_render()
