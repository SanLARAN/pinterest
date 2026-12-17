# Night exterior / Black water
from collections import defaultdict
random.seed(704)
noise.seed_set(486)
sky.inputs[0].default_value=(.105,.186,.268,1);sky.inputs[1].default_value=.28
sc.view_settings.exposure=.29
cy.max_bounces=3;cy.diffuse_bounces=1;cy.transmission_bounces=2;cy.volume_bounces=0
cy.volume_step_rate=2
cold=(.235,.615,.91)
# rough wet pine bark
def stain(name,col,col2,stretch,scale,dist,strength,rough,metal=0):
    m=mat(name,col,.4,metal)
    return weather(m,tex(m,scale,stretch,6,.83),col,col2,dist,strength,rough)
bark=stain('Pine resin',(.005,.004,.004),(.137,.109,.081),(1.6,1.6,.184),10,.054,.68,(.16,.65))
moss=stain('Lichen',(.005,.01,.004),(.114,.112,.046),(1,1,1),10,.043,.66,(.22,.84))
stone=stain('Wet shale',(.006,.009,.012),(.136,.129,.125),(1,1,1),9,.06,.48,(.15,.42))
ochre=stain('Rust',(.012,.008,.003),(.34,.167,.022),(1,1,.85),14,.012,.39,(.14,.47),.59)
mud=stain('Black soil',(.003,.002,.001),(.113,.079,.053),(1.3,1,.45),8,.063,.76,(.14,.7))
leaves=mat('Fern',(.032,.068,.018),.28)
mint=mat('Sedge',(.085,.116,.036),.346)
twigs=mat('Dead branches',(.043,.021,.01),.31)
wire=mat('Iron',(.017,.022,.024),.285,.77)
steel=mat('zinc',(.211,.244,.21),.34,.83)
tan=mat('Ochre',(.19,.084,.013),.245,.23)
pitch=mat('Charring',(.0032,.0027,.0019),.67)
bronze=mat('Rubber',(.013,.015,.013),.41)
pale=mat('Traces',(.31,.245,.144),.515)
wet=mat('Still water',(.0028,.0068,.007),.073,.32,0,0,1.34)
bump(wet,tex(wet,12,(.41,1.1,1),4,.23),.019,.48)
# batched stems
batches=defaultdict(lambda:[[],[]])
def branch(p,q,r,s,m=bark,n=5):
    if m in (bark,twigs) and r<.097 and 1.15<q[2]<3.32 and -1<q[1]<7.8 and .16<min(p[0],q[0])<2.72 and max(p[0],q[0])>1.17:
        return
    vs,fs=batches[m];l=len(vs);a=V(p);b=V(q);d=b-a
    if d.length<.00001:return
    t=d.to_track_quat('Z','Y')
    for j in range(n):
        k=j*2*pi/n;u=t@V((cos(k),sin(k),0))
        vs.extend([a+r*u,b+s*u])
        i=l+2*j;h=l+2*((j+1)%n);fs.append((i,h,h+1,i+1))
def tri(a,b,c,m):
    vs,fs=batches[m];l=len(vs);vs.extend([a,b,c]);fs.append((l,l+1,l+2))
def quad(a,b,c,d,m):
    vs,fs=batches[m];l=len(vs);vs.extend([a,b,c,d]);fs.append((l,l+1,l+2,l+3))
def build():
    for m,(vs,fs) in batches.items():
        mesh(m.name,vs,fs,m,smo=m in (bark,twigs,stone))
    batches.clear()
def n(x,y):return noise.noise_vector(V((x,y,.931)))[1]
def height(x,y):
    side=smooth((abs(x-.33*sin(y*.78))-1.28)*.78)
    h=.4*n(.512*x,.5*y)+.119*n(1.65*x,1.65*y)+.036*n(6.6*x,6.6*y)
    return -.037-.106*exp(-((y+2.01)**2))+.0+.05*sin(2.8*x+.7*y)+(.48+.42*n(x*.2,y*.2))*side+h*(.48+side)+.011*(y+1)
# flooded ruts & gravel
a=230;b=279
vs=[];fs=[]
for j in range(b):
    y=j*.083-6
    for i in range(a):
        x=i*.076-8.74
        vs.append((x,y,height(x,y)))
        k=j*a+i
        if i*j:fs.append((k-a-1,k-a,k,k-1))
mesh('Ruts',vs,fs,mud,smo=True)
box((0,11,-.126),(120,80,.241),wet)
box((0,28,-1.),(120,25,2.4),mud)
for i in range(1500):
    x=U(-5,5);y=U(-5,10);z=height(x,y)
    if z<-.024:continue
    r=.008+.088*R()**3
    if abs(x)>1.77:r*=2.9
    ball((x,y,z-.19*r),(r,r*U(.45,1.4),r*U(.33,.9)),pick([stone,stone,moss]),rot=(U(-.45,.45),U(-.41,.4),U(0,6.3)),level=1 if r<.06 else 2)
for i in range(2900):
    x=U(-4,4);y=U(-4,6);z=height(x,y)
    if z<-.03 or (abs(x)<1.07 and R()<.7):continue
    q=V((x,y,max(.0001,z+.005)))
    k=U(0,6.28);d=V((cos(k),sin(k),U(-.126,.31)));span=V((-d.y,d.x,U(0,.29)))
    r=U(.027,.157);s=r*U(.025,.121)
    tri(q,q+d*r+span*s,q+d*r-span*s,pick([twigs,twigs,tan,moss]))
# Trunks vary in lean, taper and profile. Flag the near layer for finer bark and broken limbs
def pine(x,y,r,near=False):
    z=height(x,min(15,y))-.21 if y<16 else -.6
    p=V((x,y,z));sx=U(-.083,.072);sy=U(-.08,.08);seed=U(-1,1)
    def center(h):return p+V((sx*h+.06*sin(h+seed),sy*h+.067*sin(1.28*h+seed),h))
    N=20 if near else 9
    vs,fs=batches[bark]
    base=len(vs)
    rings=[0,.37,.77,1.23,1.76,2.36,3.04,3.77,4.52,5.75,7.3,9.3,13,18,26]
    for j,h in enumerate(rings):
        c=center(h)
        for k in range(N):
            t=k*2*pi/N
            rad=r*(1.04-h*.031+.38*exp(-h*1.52)+.051*cos(13.71*k)+.088*sin(5*t+h*.91)+U(-.033,.04))
            vs.append(c+V((cos(t)*rad,sin(t)*rad,0)))
            if j:
                i=base+(j-1)*N+k;v=base+(j-1)*N+(k+1)%N
                fs.append((i,v,v+N,i+N))
    if near:
        for i in range(9):
            az=2*pi*i/9
            a=center(.52);c=p+V((cos(az)*r*3.1,sin(az)*r*3.1,.071))
            branch(a,c,r*.52,.018,bark,8)
    for k in range(26 if near else 12):
        h=U(1.2 if near else .7,12)
        if abs(x-1.42)<5 and 3.8<y<10 and 1.92<h<3.6:h+=2.21
        t=k*2.404+seed
        v=V((cos(t),sin(t),0));w=V((-v.y,v.x,0))
        c=center(h);q=c+v*r*.74
        L=r*U(1.15,5.94) if h<3.6 else U(1.3,4.1)
        if k%4==0:L*=.48
        if 1.32<x<1.38 and y<0 and h<4:L*=.22
        p1=q+L*(v*.53+w*U(-.21,.21)+V((0,0,U(-.19,.28))))
        p2=p1+L*(v*.47+w*U(-.21,.21)+V((0,0,U(-.14,.22))))
        d=min(r*.135,U(.013,.056))
        branch(q,p1,d,d*.65);branch(p1,p2,d*.69,.004)
        if L<.63:continue
        for j in range(8 if near else 3):
            k1=R();a=(q.lerp(p1,k1*2) if k1<.5 else p1.lerp(p2,k1*2-1))
            s=pick([-1,1]);fork=a+(v*.34+s*w*.5+V((0,0,U(-.23,.38))))*L*U(.26,.65)
            branch(a,fork,d*.355,.003,twigs,4)
            if h<3.82:continue
            # ragged clumps of needles
            for b0 in range(6 if near else 3):
                pos=a.lerp(fork,R());span=(v*.51+w*s*.17)*U(.11,.35)
                tail=pos+V((U(-.064,.065),U(-.17,.23),-U(.17,.75)))
                # Multiple narrow, frayed ends in a hanging spray
                for d0 in range(6):
                    o1=pos+span*((d0/5-.5)*1.95)
                    t1=tail.lerp(o1,.14+.42*abs(cos(d0*1.262+tail.y)))+v*(.045*sin(d0*16))+w*(.049*sin(d0*42.1))
                    tri(o1-.092*span,o1+.105*span,t1,leaves)
for x,y,r in [(-3.29,-3,.75),(-2.87,.67,.43),(-4.18,-.93,.56),(-3.42,4.62,.45),(-1.83,6.18,.24),(-1.61,8.48,.46),(-.83,11.53,.28),(3.05,-2.27,.53),(3.49,.18,.38),(2.93,2.88,.51),(3.82,4.63,.37),(3.11,7.48,.45),(4.38,11.28,.6),(2.15,14.27,.41)]:pine(x,y,r,True)
# A near dark trunk, passed by the camera.
rngstate=random.getstate()
pine(1.37,-.993,.524,True)
random.setstate(rngstate)
for k in range(206):
    x=U(-17,17);y=U(-1,41)
    if abs(x)<4.4 and y<13:continue
    pine(x,y,U(.116,.514),y<6)
# Meadows of bent grass and thin, serrated fern leaves
for i in range(6120):
    x=U(-6,6);y=U(-5,11)
    if abs(x)<1.52+.47*sin(y+.57*x):continue
    z=height(x,y)
    if z<-.051:continue
    base=V((x,y,z-.052));d=U(.124,.65)
    for j in range(11):
        t=U(0,6.28);c=V((cos(t),sin(t),0));w=V((-c.y,c.x,U(-.31,.45)))*U(.003,.016)
        v=base+U(0,.1)*c;h=d*U(.38,1.16)
        p=v+V((0,0,h*.67))+c*h*.17
        end=p+V((0,0,h*.33))+c*h*U(.17,.51)+V((.042,.016,0))
        m=pick((leaves,leaves,mint,twigs))
        quad(v-w,v+w,p+w*.69,p-w*.69,m);tri(p-w*.69,p+w*.69,end,m)
def fern(x,y,s):
    o=V((x,y,height(x,y)-.024))
    for j in range(9):
        az=2.4*j+U(-.5,.51)
        v=V((cos(az),sin(az),0));w=V((-v.y,v.x,0))
        L=s*U(.69,1.36);H=U(.37,.84)
        def fr(q):return o+L*(v*(.18*q+.68*q*q)+V((0,0,H*sin(q*2.49))))
        for k in range(15):
            q=k/15;a=fr(q);b=fr(q+.067)
            branch(a,b,.0067*L*(1-q),.006*L*(1-q),mint,3)
            if k<2:continue
            for side in (-1,1):
                length=L*(sin(pi*q)**.64)*U(.145,.213)
                tip=a+(w*side+.38*v+V((0,0,.2-.5*q)))*length
                mid=a.lerp(tip,.5)+V((0,0,.015))
                edge=(b-a)*.33
                quad(a,mid+edge,tip,mid-edge,leaves if k%4 else mint)
for j in range(142):
    fern(pick([-1,1])*U(1.52,5.1),U(-4,9),U(.31,1.07))
build()
print('forest geometry ready',flush=True)
exec(compile(open('lamp.py',encoding='utf-8-sig').read(),'lamp.py','exec'))
exec(compile(open('stag.py',encoding='utf-8-sig').read(),'stag.py','exec'))
exec(compile(open('night.py',encoding='utf-8-sig').read(),'night.py','exec'))
