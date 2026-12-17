# approach / escape / motor pool
import os
exec(compile(open('forest.py',encoding='utf-8-sig').read().split('# flooded ruts')[0],'ground.py','exec'))
garage=job[0]=='D'
count=161 if garage else 398
sky.inputs[1].default_value=.19
cy.max_bounces=2
def pine(x,y,r):
    lean=U(-.84,.84)
    k=-.2
    for j in range(5):
        h=[.9,3,7,14,24][j]
        branch((x+lean*k/14,y,k),(x+lean*h/14,y,h),r*(1.4 if j==0 else 1-k/28),r*(1-h/28),bark,9)
        k=h
    for i in range(15):
        z=U(1.43,14)
        a=U(0,6.28);v=V((cos(a),sin(a),U(-.24,.32)))
        q=V((x+lean*z/14,y,z));b=q+v*U(.33,3.8 if z>3 else 1.11)
        branch(q,b,r*.119,.006,bark,5)
        if z>2.9:
            for j in range(7):
                o=q.lerp(b,(j+1)/7)
                side=V((-v.y,v.x,0))*.26*U(.28,1.3)
                for d in (-1,1):
                    end=o+side*d+V((.15,0,-U(.23,.89)))
                    for k in range(6):
                        center=o+side*(k*.33-.85)
                        tip=end.lerp(center,U(.02,.85))+V((U(-.147,.14),.07*sin(k),.051*k))
                        tri(center+.256*side,center-.243*side,tip,leaves)
def sign(x,y,z,txt,w,side):
    p=grp('Warning',(x,y,z),(0,0,side))
    rod((0,.086,-z-.06),(0,.086,.36),.033,wire,p)
    box((0,0,0),(w,.042,.67),pale,.015,p)
    box((0,-.02,0),(w-.04,.012,.63),paint,.005,p)
    a=bpy.data.curves.new('Marker','FONT');a.font=bpy.data.fonts.load('C:/Windows/Fonts/arialbd.ttf')
    a.body=txt;a.align_x='CENTER';a.align_y='CENTER';a.size=.31
    q=ob('Lettering',a,ivory,p);q.location=(0,-.028,0);q.rotation_euler=(pi/2,0,0)
    bpy.context.view_layer.objects.active=q;q.select_set(True);bpy.ops.object.convert(target='MESH');q.select_set(False);return p
for k in range(935):
    x=pick([-1,1])*U(3.9,29);y=U(-16,113)
    pine(x,y,U(.094,.48))
for i in range(16500):
    x=pick([-1,1])*U(2.53,7.5);y=U(-14,97);z=.12*max(0,abs(x)-2.87)
    for k in range(4):
        t=U(0,6.28);r=U(.04,.11)
        tri((x-r,y,z-.125),(x+r,y,z-.125),(x+.173*sin(t),y+.216*cos(t),z+U(.112,.76)),pick([mint,moss,leaves]))
for j in range(850):
    y=-14+j*.14
    def surf(x,y):return (x,y,.141*max(0,abs(x)-2.7)+.031*sin(x*3+y*2)+.025*n(x*.84,y*.8))
    for k in range(16):
        x=-8+k;quad(surf(x,y),surf(x+1,y),surf(x+1,y+.14),surf(x,y+.14),mud)
    if j%45==0:
        for x in [-2.49,2.49]:
            rod((x,y,-.15),(x,y,.87),.049,pale)
            cyl((x,y,.714),.051,.15,wire)
            cyl((x,y,.738),.053,.068,tan)
build()
box((0,42,-.038),(80,140,.074),wet)
paint=stain('Green',(.006,.014,.006),(.065,.141,.096),(1.5,1.5,.4),11,.0015,.33,(.19,.47),.55)
ivory=mat('Reflective',(.78,.74,.51),.21,.1,.17)
stripe=mat('Ochre',(.63,.24,.009),.37,.28)
signal=mat('Ember',(1,.041,.002),.36,.2,9)
entry=sign(3.28,23,1.64,'ЛЕСХОЗ   № 14',3.29,-.51)
outsign=sign(-3.13,52,1.53,'ВЫЕЗД   1 км',2.2,.51)
for i in range(9):
    y=i*13-4
    cyl((-3.75,y,3.42),.134,7.66,bark)
    for k in [0,.517]:
        x=-3.75+k;tube([(x,y+13*u/20,6.99-.55*sin(u*pi/20)) for u in range(21)],.024,wire)
        box((-3.5,y,6.89),(1,.11,.14),wire)
    if i%2==0:
        rod((-3.75,y,4.7),(-1.64,y,5.63),.038,steel)
        cyl((-1.64,y,5.51),.286,.22,wire,r2=.116)
        ball((-1.64,y,5.426),(.16,.16,.118),signal)
        light((-1.64,y,5.14),None,(1,.151,.02),49,.19,'POINT')
# gate with corrugation, hinges and chain
doors=[];links=[]
for s in [-1,1]:
    x=s*2.502
    cyl((x,0,1.68),.16,3.81,ochre)
    cyl((x,0,3.64),.122,.19,signal)
    light((x,-.18,3.71),None,(1,.054,.007),22,.119,'POINT')
    box((x+s*3,0,1.4),(6,.18,2.96),bark,.06)
    p=grp('Steel shutter',(x,0,0));doors.append(p)
    box((-s*1.22,0,1.52),(2.47,.098,2.76),paint,.014,p)
    for j in range(17):box((-s*(.114+.139*j),-.054,1.52),(.072,.048,2.63),paint,.009,p)
    for h in [.161,.531,1.162,2.314,2.89]:
        box((-s*1.22,-.088,h),(2.45,.077,.089),ochre,.006,p)
        for k in range(5):cyl((-s*(.264+.511*k),-.134,h),.017,.017,steel,p,(pi/2,0,0),n=6)
    box((-s*1.21,-.097,1.6),(2.425,.084,.359),wire,.006,p)
    for j in range(7):box((-s*(.196+.34*j),-.143,1.6),(.129,.008,.422),stripe,.002,p,(0,s*.591,0))
    tube([(-s*2.19,-.1,h) if k in [0,3] else (-s*2.19,-.236,h) for k,h in enumerate([.843,.921,1.34,1.4])],.026,steel,p)
    for j in range(9):
        x=-s*(2.483-j*.04)
        a=ring((x,-.269,1.016+.112*(j/8)**2),.025,.006,steel,p,(pi/2*((j+1)%2),s*j/15.,.11))
        a.scale=(1.34,.796,1);links.append((a,s,j))
lock=grp('Lock',(-2.482,-.28,1.02),par=doors[1])
box((0,0,-.136),(.126,.071,.139),ochre,.011,lock)
tube([(.035,0,-.09),(.035,0,.019),(.018,0,.03),(-.025,0,.03),(-.035,0,.017),(-.035,0,-.089)],.01,steel,lock)
cyl((0,-.037,-.139),.027,.007,steel,lock,(pi/2,0,0))
if garage:
    for m in lock.children:m.hide_render=True
move(lock,'location','rotation_euler');move(entry,'location');move(outsign,'location')
if garage:
    box((0,-5,3.69),(11,11,.48),bark)
    for s in [-1,1]:
        box((3.49*s,-4,1.58),(.34,8,3.68),mud)
        for j in range(10):rod((3.26*s,-4+j*.34,.02),(3.26*s,-4+j*.34,3.5),.084,ochre)
        light((s*2.25,-2.16,3.08),(s,.13,1.64),(1,.32,.11),73,1.81,h=.117)
    box((0,-4,-.052),(6.9,8,.192),mud)
# aerial perspective
fog=bpy.data.materials.new('Rain');fog.use_nodes=True;nt=fog.node_tree;nt.nodes.clear()
out=nt.nodes.new('ShaderNodeOutputMaterial')
vol=nt.nodes.new('ShaderNodeVolumeScatter');vol.inputs[0].default_value=(.82,.881,.911,1)
vol.inputs[1].default_value=.032;vol.inputs[2].default_value=.37
nt.links.new(vol.outputs[0],out.inputs['Volume'])
box((0,43,9),(68,119,24),fog)
moon=light((3,26,10),(-1,15,.31),(.26,.55,.88),1690,5)
rise=light((1,87,7),(0,21,0),(1,.41,.13),75200,7)
for y in [10,38,53,75]:light((5,y,9),(0,y-12,0),(.275,.52,.71),1250,4)
sun=light((.5,8,1.3),(0,0,0),(1,.548,.226),0,1,'SUN')
fill=light((-1,1.3,3.86),(0,-3,1),(.34,.7,.98),170,2.81)
heads=[]
for s in (-1,1):
    q=light((s*.78,1,.84),(s*.9,21,.14),(1,.574,.29),195,.149,'SPOT')
    q.data.spot_size=1.04;q.data.spot_blend=.75;heads.append(q)
    move(q,'location','rotation_euler');move(q.data,'energy')
def anim(i):
    # Sections • descent, impact, dawn
    leave=i>=120 and not garage;k=i-120 if leave else i
    t=k/24
    sunup=smooth((k-103)/137) if leave else 0
    entry.location.z=-8 if leave or garage else 1.64
    outsign.location.z=1.53 if leave else -8
    sun.data.energy=sunup*1.78
    rise.data.energy=(6100 if leave or garage else 1250)+sunup*24700
    sky.inputs[1].default_value=.112+sunup*1.72
    turn=smooth((k-25)/38) if garage else smooth((k-77)/11) if leave else 0
    for j,a in enumerate(doors):a.rotation_euler.z=(1 if j==0 else -1)*(1.64*turn+.17*sin(turn*pi)+(.116*sin((k-88)*.32)*exp(-(k-88)*.085) if leave and k>=88 else 0))
    lock.location=(-2.482+.13*turn,-.28-turn*.063*sin(t*16),1.02-.29*turn)
    lock.rotation_euler[1]=turn*.47*sin(t*14)
    for a,s,j in links:
        a.location.x=-s*(2.483-j*.04-(1-j/8)*turn*.13)
        a.location.z=1.016+.112*(j/8)**2-(1-j/8)*turn*.29
        a.location.y=-.269-turn*.063*sin(t*16+j*.05)*(1-j/8)
        a.rotation_euler[1]=s*(j/15.+turn*.57)
        if garage:a.hide_render=True
    if garage:
        y=-5.87+max(0,t-3.38)**2*1.53
    elif leave:y=-11.54+.92*max(0,t-.11)**2 if k<90 else .654+(t-3.75)*8.71
    else:y=1.61+t*7.23
    pulse=exp(-abs(k-83)*.151) if leave else 0
    angle=.034*sin(t*2.41)+.018*sin(t*1.47)
    b=.009*sin(t*11.7)+.004*cos(t*16)+pulse*.119*sin(t*21)
    x=.194*sin(t*1.62)
    for s,a in zip([-1,1],heads):
        a.location=(x+s*.746,y+1.26,.842+b)
        look(a,(x+s*1.18+13*angle,y+16,.123))
        a.data.energy=(271 if not garage else smooth((i-68)/3)*270)
    if not leave and not garage:
        # A wet shoulder at ground level, then the turn toward the trees
        if k<70:
            a=k/70;view((-1.87+.96*a,y,.24+.69*smooth(a)),(.21,y+7,1.24+.38*a),6+13*a,34,2.4,.046-.066*a)
        else:
            a=(k-70)/50;view((.96,y,1.06+.75*a),(4.1-2.61*a,y+8.41,2.07+3.01*a),8,34,2.5,-.043+.122*a)
    elif leave and k<37:
        view((-.57+.018*k,-1.23+.01*k,1.163-.004*k),(-.038,-.18,1.021),(0,-.273,1.02),51,3.3,.114-.003*k)
    elif leave and k>200:
        # the headlights vanish down the aisle
        u=(k-200)/78
        view((-1.86+.69*u,43.82+.39*u,.22+.95*u),(.02,67,2.01),(0,61,1.41),41+7*u,4.1,.025-.036*u)
    else:
        z=1.379+b
        view((x,y,z),(x+angle*7,y+6,z+.08+.048*sin(t*1.61)+b*.7),max(3,-y) if y<0 else 12,24 if garage else 27,3.6,.01*sin(t*3.1)+pulse*.071*sin(t*12))
move(sun.data,'energy');move(rise.data,'energy');move(sky.inputs[1],'default_value')
for a in doors:move(a,'rotation_euler')
for a,s,j in links:move(a,'location','rotation_euler')
