# Forest service pole. Swinging maintenance light on an iron arm
post=grp('Pole',(-1.72,.52,-.092),(0,.037,.085))
box((0,0,1.821),(.189,.184,3.98),bark,.012,post)
box((.26,0,2.658),(.809,.105,.118),ochre,.011,post)
rod((0,0,2.03),(.51,0,2.61),.043,wire,post)
for h in [1.01,1.21,2.091,2.529,2.762,3.54]:
    box((0,0,h),(.196,.204,.053),wire,.005,post)
    cyl((0,-.116,h),.017,.039,steel,post,(pi/2,0,0),n=6)
rod((-.087,-.103,.04),(-.087,-.103,3.44),.014,wire,post)
for x,z in [(-.1,3.76),(.16,3.81)]:
    rod((0,0,z-.1),(x,0,z-.1),.027,wire,post)
    cyl((x,0,z),.045,.24,bronze,post)
    for k in range(4):cyl((x,0,z+.05*k-.072),.079,.024,pale,post,bev=.008)
    for span,rise in [(8.8,-.25)]:
        tube([(x-.44*t,span*t,z+rise*t-.64*sin(pi*t)) for t in (j/25 for j in range(26))],.012,wire,post)
tube([(0,-.143,3.52),(-.076,-.182,2.93),(-.035,-.169,2.742),(.179,-.076,2.56),(.38,0,2.513),(.59,0,2.651)],.013,bronze,post)
box((0,-.147,1.594),(.279,.11,.44),wire,.027,post)
box((0,-.206,1.594),(.251,.014,.405),ochre,.005,post)
for j in range(6):box((0,-.221,1.51+j*.029),(.173,.025,.014),wire,.005,post)
for j in range(3):box((0,-.104,.87+j*.124),(.188,.03,.063),tan,.002,post,(0,-.221,0))
for i in range(4):
    ring((.58,0,2.57-i*.042),.031,.006,steel,post,(pi/2,0,i*pi/2))
lamp=grp('Glass lantern',(.58,0,2.447),par=post)
hot=mat('Filament',(1,.34,.078),.297,.0,18)
globe=mat('Rippled glass',(.95,.55,.16),.212,.1,3.7)
for z,r,h,m,r1 in [(0,.065,.132,wire,.051),(-.082,.139,.057,ochre,.079),(-.13,.205,.083,wire,.111),(-.18,.216,.019,ochre,.216),(-.464,.109,.037,wire,.12),(-.496,.047,.03,ochre,.084)]:
    cyl((0,0,z),r,h,m,lamp,bev=.006,n=42,r2=r1)
ball((0,0,-.298),(.092,.092,.146),hot,lamp,level=4)
for j in range(12):
    a=j*pi/6
    tube([(r*sin(a),r*cos(a),z) for r,z in [(.148,-.167),(.142,-.28),(.122,-.43),(.09,-.477)]],.0068,wire,lamp)
for h,r in [(-.228,.144),(-.367,.136),(-.434,.128),(-.472,.104)]:ring((0,0,h),r,.0068,wire,lamp)
for j in range(5):ring((0,0,-.026*j),.063,.008,steel,lamp)
for j in range(5):
    q=-.33+.033*j
    ring((0,0,q),.095,.0035,globe,lamp)
warm=(1,.281,.052)
bulb=light((-1.03,.475,2.045),None,warm,55,.266,'POINT')
pool=light((-1.065,.47,2.123),(-.849,-.012,0),warm,121,.34,'SPOT')
pool.data.spot_size=2.15;pool.data.spot_blend=.681
def lantern(i):
    t=i/24
    lamp.rotation_euler=(.056*cos(4.96*t),.142*sin(4.96*t+.063),-.36*sin(t*3))
    f=.92+.052*sin(34.56*t)+.028*cos(19.73*t)
    if i>=100:f*=({101:.36,102:.061,103:.77,104:.24,105:.72,114:.14,115:.03,116:1.6,117:.52,118:1.4}.get(i,1) if i<119 else .01*exp(-.51*(i-119)))
    shader(hot).inputs['Emission Strength'].default_value=f*32
    shader(globe).inputs['Emission Strength'].default_value=f*7
    bulb.data.energy=44*f;pool.data.energy=196*f
    bulb.location.x=-1.05-.032*sin(4.96*t)
    look(pool,(-1.03-.35*sin(4.96*t),.36+.32*sin(4.96*t),0))
