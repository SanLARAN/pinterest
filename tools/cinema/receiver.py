# Field set, 1 unit = 1 m. Camera facing +Y
random.seed(45)
count=216
def aged(name,a,b,k,d=.00012,met=.62,scale=(1,1,1)):
    m=mat(name,a,.37,met);weather(m,tex(m,k,scale,6,.47),a,b,d,.58,(.15,.62));return m
paint=aged('Khaki',(.008,.015,.013),(.108,.129,.073),120)
black=aged('Ebonite',(.002,.003,.004),(.032,.036,.034),255,.000066,.19)
grey=aged('Lead',(.024,.023,.02),(.31,.28,.19),330,.00008,.87)
oak=aged('Timber',(.016,.004,.001),(.21,.089,.037),21,.001,.04,(.37,7,3))
ivory=mat('Print',(.69,.61,.41),.45)
brass=mat('Gilt',(.39,.214,.073),.28,.82)
paper=aged('Tape',(.19,.132,.066),(.65,.49,.226),380,.00006,.12)
red=mat('Crimson',(.47,.032,.006),.26,.1)
fire=mat('Torch',(1,.232,.041),.36,.1,2.1)
green=mat('Call',(.26,.92,.54),.23,.04,.5)
transmit=mat('Return',(1,.015,.002),.21,0,.1)
clear=mat('Glass',(.89,.97,1),.052,.05,0,.96)
F=(pi/2,0,0)
fnt={}
def text(v,x,y,z,h,m=ivory,font='consolab',tilt=0):
    if font not in fnt:fnt[font]=bpy.data.fonts.load('C:/Windows/Fonts/'+font+'.ttf')
    a=bpy.data.curves.new('Stamp','FONT');a.font=fnt[font];a.body=v;a.align_x='CENTER';a.align_y='CENTER';a.size=h;a.extrude=.000021
    q=ob('Stamp',a,m);q.location=(x,y,z);q.rotation_euler=(pi/2,tilt,0)
    # Convert markings to geometry in the project
    bpy.context.view_layer.objects.active=q;q.select_set(True);bpy.ops.object.convert(target='MESH');q.select_set(False)
for j in range(12):box((0,-.7+j*.134,-.027),(3,.133,.054),oak,.0018)
box((0,.114,.104),(.365,.226,.173),paint,.016)
for x in (-.156,.156):
    for y in (.04,.193):cyl((x,y,.011),.016,.03,black,bev=.003)
    tube([(x,.01,.036),(x,-.047,.036),(x,-.052,.044),(x,-.052,.168),(x,-.045,.173),(x,.01,.173)],.007,grey,res=3)
    for z in (.036,.173):cyl((x,-.01,z),.012,.025,black,rot=F,bev=.002)
for j in range(22):box((0,.041+j*.006,.190),(.168,.0035,.0031),black,.001)
box((0,.001,.104),(.352,.012,.159),grey,.008)
box((0,-.004,.104),(.346,.006,.153),paint,.006)
for x in [-.164,.164,-.021,.096]:
    for z in [.036,.17]:
        cyl((x,-.007,z),.004,.002,grey,rot=F,bev=.0005)
        box((x,-.008,z),(.006,.0007,.001),black,rot=(0,U(0,6),0))
for i in range(17):
    box((-.092,-.008,.055+i*.00655),(.103,.0028,.004),black,.0014)
    for x in [-.131,-.053]:box((x,-.009,.055+i*.00655),(.002,.0028,.004),paint)
text('Р-5    •    ЛЕСНАЯ СВЯЗЬ',-.092,-.009,.040,.008)
# needle and illuminated scale
box((.008,-.01,.133),(.086,.015,.054),black,.005)
box((.008,-.018,.133),(.074,.006,.044),fire,.002)
for i in range(37):
    u=-1+i/18;d=.007 if i%6==0 else .004 if i%3==0 else .002
    x=.008+.032*u;z=.145-.007*u*u
    box((x,-.0215,z),(.00068,.0005,d),red if i>28 else black,rot=(0,u*.5,0))
    if i%6==0:text(str(i//6),x,-.022,z+.0059,.005,black)
text('мА',.008,-.022,.127,.009,black)
pivot=grp('Signal',(.008,-.023,.113))
box((0,0,.017),(.00065,.0006,.036),red,.00018,pivot)
cyl((.008,-.023,.113),.005,.004,black,rot=F,bev=.001)
box((.008,-.026,.133),(.074,.001,.044),clear,.00044)
for j,z in enumerate([.143,.116]):
    x=.071
    cyl((x,-.01,z),.0072,.009,grey,rot=F,n=6,bev=.0007)
    ball((x,-.015,z),(.0049,.004,.0049),[green,transmit][j],level=4)
    text(['ПРМ','ПРД'][j],x+.021,-.0074,z,.0101)
def dial(x,z,r):
    for d,rr,m in [(0,1.31,grey),(.002,1.23,black),(.005,.84,brass),(.012,1,black),(.019,.79,grey)]:
        cyl((x,-.01-d,z),r*rr,.008,m,rot=F,n=52,bev=.001)
    for i in range(40):
        a=i*pi/20;box((x+r*sin(a),-.023,z+r*cos(a)),(.0015,.008,.0016),black,.00037,rot=(0,a,0))
    box((x,-.033,z+.55*r),(.0015,.001,.37*r),ivory)
    for i in range(19):
        a=i*.26-2.34;box((x+1.47*r*sin(a),-.008,z+1.47*r*cos(a)),(.00086,.0008,.0045 if i%3==0 else .0021),ivory,rot=(0,a,0))
dial(.124,.127,.02);dial(.021,.067,.017);dial(.084,.066,.015)
text('КАНАЛ',.124,-.008,.09,.009)
text('ГРОМК.',.021,-.008,.034,.008)
text('ШУМ',.084,-.008,.035,.008)
cyl((-.022,-.016,.067),.013,.018,grey,rot=F,bev=.001,n=8)
cyl((-.022,-.041,.067),.01,.042,black,rot=F,bev=.001)
tube([(-.022,-.06,.067),(-.022,-.081,.067),(-.029,-.094,.06),(-.044,-.1,.051)],.005,black)
tube([(-.044-.00019*i,-.102+.011*cos(i*.16),.017+.011*sin(i*.16)+.033*max(0,1-i/152)) for i in range(1300)],.0037,black)
box((-.087,-.0114,.104),(.104,.0014,.029),paper,.00051,rot=(0,-.109,0))
text('НЕ ОТВЕЧАЙ',-.087,-.01238,.105,.017,black,'arialbi',-.109)
for j in range(180):
    ball((U(-.152,.152),U(.014,.22),.19),(.00035,.00032,.0002),ivory,level=1)
box((.2,.7,.25),(3,.08,1.2),black)
for i in range(24):
    x=U(-.53,.54);z=U(.12,.42)
    ball((x,.45,z),(.004,.003,.004),fire if i%3 else transmit)
sky.inputs[1].default_value=.06
light((.15,.27,.39),(0,0,.1),(.38,.72,1),8.2,.37,h=.052)
light((-.28,-.14,.28),(-.05,0,.12),(1,.361,.114),2.9,.127,h=.048)
light((.29,-.29,.29),(0,0,.1),(.24,.56,.81),2.7,.19)
light((.004,-.046,.136),None,(1,.29,.05),.026,.02,'POINT')
glint=light((.071,-.034,.14),None,(.21,1,.43),.03,.009,'POINT')
dawn=light((.48,.21,.206),(-.02,-.04,.081),(1,.44,.168),0,.15)
move(pivot,'rotation_euler');move(glint,'location')
for l in [dawn,glint]:move(l.data,'energy','color')
for m in [transmit,green]:move(shader(m).inputs['Emission Strength'],'default_value')
def anim(i):
    end=i>=120
    k=i-120 if end else i
    t=k/24
    def pulse(a,b):return smooth((k-a)/1.8)*smooth((b-k)/2.3)
    strength=pulse(18,25)+pulse(32,39)+pulse(46,66)
    if end:strength+=pulse(74,95)
    amp=strength*(.78+.22*sin(t*92)+.069*cos(t*84))
    pivot.rotation_euler[1]=-.72+.067*sin(i*1.08)+1.21*amp+.31*exp(-abs(k-70)*.11)*sin(.61*k)
    glint.data.energy=.039*amp
    glint.location.z=.116 if end else .143
    glint.data.color=(1,.031,.004) if end else (.21,1,.43)
    shader(green).inputs['Emission Strength'].default_value=.054+(0 if end else 11*amp)
    shader(transmit).inputs['Emission Strength'].default_value=.07+(15*amp if end else 0)
    dawn.data.energy=17*smooth(k/86) if end else 0
    if end:
        u=k/96
        view((.185-.134*u,-.171-.139*u,.169+.012*sin(u*pi)),( .075-.059*u,-.015,.129),(.071,-.015,.119),60-10*u,5.7,.081-.076*u)
    elif i<72:
        u=i/72
        view((-.27+.201*u,-.296+.1*u,.154+.02*sin(u*pi)),(-.021+.057*smooth(u),-.023,.123),(-.01+.032*smooth((i-11)/30),-.02,.13),51+4*u,6.8,.024-.09*u)
    else:
        u=(i-72)/48
        view((-.017-.133*u,-.217-.029*u,.149-.042*u),(-.082,-.012,.105),(-.087,-.012,.105),62+12*u,4.7,-.053+.131*u)
