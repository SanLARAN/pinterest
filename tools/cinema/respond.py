run('forest')
count=144
for a in [spine,head,*arms,lamp,pool,hips,body]: move(a,'rotation_euler','location')
for a in [red,edge,shaft,moon,moon2,groundlight,bulb,pool]:move(a.data,'energy')
move(bulb,'location')
for q in [eye,hot,globe]:move(shader(q).inputs['Emission Strength'],'default_value')
# Shift of the hips and a delayed reach towards the source of the noise
vol.inputs[1].default_value=.039
coldfill=light((3.45,6.83,4.62),(1.4,8.35,2.77),(.255,.55,.73),36,1.36)
def anim(i):
    t=i/24
    lantern(i+57)
    groundlight.data.energy=bulb.data.energy*.05
    wind=sin(4.7*t+.33)
    lamp.rotation_euler[1]+=.22*wind
    l=smooth((i-39)/42); j=smooth((i-90)/13);breath=sin(t*2.813)
    hips.location.z=1.536-.08*l+.04*j+.012*breath
    spine.rotation_euler=(.04+.012*breath+.23*l+.043*j,-.08+.073*l,.68-.3*l-.42*j)
    head.rotation_euler=(.38-.12*l-.36*j+.025*breath,-.11-.35*l+.48*j+.053*sin(t*3.1),.62-.35*l-.43*j+.034*sin(5*t))
    arms[0].rotation_euler=(-.18-.53*l+.25*j+.08*breath,.146+.17*j,0)
    arms[1].rotation_euler=(-.24-.03*breath+.17*l-1.11*smooth((i-102)/46),-.05-.12*l,-.21*j)
    red.data.energy=1.5*l+.64*breath+5*j
    fade=1-.97*smooth((i-113)/30)
    moon.data.energy=1150*fade;moon2.data.energy=334*fade;shaft.data.energy=810*fade;edge.data.energy=30*fade
    shader(eye).inputs['Emission Strength'].default_value=.02+3.4*j
    if i<78:
        a=i/78;b=smooth((i-31)/40)
        view((-1.95+a*1.25,-2.14+.7*a,1.73+.26*a),(-.78+.23*a,.56,2.21),2.75-.61*a+8.28*b,44,2.3,-.03+.032*a)
    else:
        a=(i-78)/66
        view((-.032+1.16*a,5.21+.53*a,2.24+.52*a),(1.55-.25*a,8.03,2.81-.068*a),(1.405,7.88-.23*j,2.68),46+19*a,3.8,-.062+.068*a)
