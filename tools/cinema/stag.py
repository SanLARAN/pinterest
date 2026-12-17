# The Listener. Long, fine limbs; its antlers reach four metres up.
flesh=stain('Petrified hide',(.002,.001,.001),(.046,.015,.013),(2,2,.61),34,.018,.49,(.23,.57))
bone=stain('Horn',(.029,.016,.008),(.39,.283,.144),(1.6,1.3,.57),29,.014,.61,(.19,.61))
tooth=stain('Weathered ivory',(.074,.05,.024),(.52,.441,.31),(1,1,.96),36,.008,.52,(.24,.57))
eye=mat('A coal in the dark',(1,.023,.004),.47,.08,4.0)
body=grp('Listener',(1.422,8.48,.027),(0,0,-.074))
hips=grp('Hips',(0,0,1.536),par=body)
spine=grp('Rib cage',(0,0,.03),par=hips)
head=grp('Skull',(0,-.32,1.347),par=spine)
def tendon(points,m,par,rough=.09,count=10):
    v=[];f=[];e=V((1,0,0))
    for j,p in enumerate(points):
        c=V(p[:3]);r=p[3]
        tangent=(V(points[min(len(points)-1,j+1)][:3])-V(points[max(j-1,0)][:3])).normalized()
        b=tangent.cross(e).normalized();e=b.cross(tangent).normalized()
        for k in range(count):
            a=k*2*pi/count
            rad=r*(1+rough*U(-1,1)+.06*cos(3*a+j*.61))
            v.append(c+(cos(a)*e+sin(a)*b)*rad)
            if j:
                i=(j-1)*count+k;l=(j-1)*count+(k+1)%count
                f.append((i,l,l+count,i+count))
    f+=[tuple(reversed(range(count))),tuple(range(len(v)-count,len(v)))]
    return mesh('Cortex',v,f,m,par,True)
def horn(path,radii,par=head,ma=bone):
    pts=[];P=[V(p0) for p0 in path]
    for j in range(len(P)-1):
        a,b,c,d=P[max(j-1,0)],P[j],P[j+1],P[min(j+2,len(P)-1)]
        for k in range(6):
            t=k/6
            p=.5*(2*b+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t)
            r=(1-t)*radii[j]+t*radii[j+1]
            pts.append((*[x+r*U(-.065,.065) for x in p],r))
    pts.append((*path[-1],radii[-1]))
    return tendon(pts,ma,par,.115)
tendon([(0,0,-.118,.133),(0,0,.062,.196),(0,-.015,.34,.127),(0,0,.67,.205),(0,.03,.919,.241),(0,0,1.03,.115),(0,-.09,1.19,.079),(0,-.31,1.39,.082)],flesh,spine)
for j in range(9):ball((0,.158+.014*sin(j),j*.115+.18),(.05,.085,.09),bone,spine)
arms=[]
for s in [-1,1]:
    def B(x,y,z):return (s*x,y,z)
    hip=grp('Leg',B(.118,0,-.024),par=hips)
    tendon([(0,0,.066,.071),B(.061,-.036,-.236)+(.099,),B(.051,-.144,-.682)+(.047,),B(.052,-.141,-.761)+(.073,),B(.102,.02,-.943)+(.057,),B(.19,.132,-1.34)+(.029,),B(.227,-.044,-1.55)+(.05,)],flesh,hip)
    for j in range(6):
        z=.861-j*.088
        horn([B(.027,-.194,z),B(.144,-.156,z-.04),B(.244-.008*j,-.015,z+.052),B(.128,.15,z+.116)],[.006,.016,.018,.007],spine,bone)
    horn([B(.047,-.136,.953),B(.156,-.113,1.01),B(.302,-.003,.974)],[.066,.054,.083],spine,flesh)
    arm=grp('Arm',B(.286,0,.961),par=spine);arms.append(arm)
    tendon([(0,0,.046,.09),B(.068,.036,-.157)+(.064,),B(.115,.151,-.786)+(.036,),B(.124,.164,-.886)+(.069,),B(.153,.078,-1.02)+(.056,),B(.131,-.163,-1.566)+(.026,),B(.16,-.25,-1.724)+(.051,)],flesh,arm)
    for j in range(5):
        d=(j-2.2)*.054
        horn([B(.16+d*.29,-.25,-1.68),B(.163+d*.78,-.32,-1.859),B(.149+d*1.38,-.394,-2.083+abs(d)),B(.113+d*1.37,-.435,-2.156+abs(d))],[.018,.012,.008,.0006],arm,bone)
    # Backward swept beams with forward tines.
    h=U(.951,1.041)
    horn([B(.096,.03,.128),B(.194,.077,.288),B(.315,.131,.438),B(.415,.218,.647),B(.46,.22,.85),B(.564,.183,1.09*h),B(.604,.093,1.33*h)],[.059,.049,.041,.034,.027,.018,.0007])
    horn([B(.285,.115,.39),B(.255,-.02,.52),B(.17,-.16,.684),B(.163,-.214,.812)],[.036,.025,.014,.0008])
    horn([B(.389,.201,.607),B(.538,.34,.681),B(.675,.396,.835),B(.787,.39,.901*h)],[.027,.023,.013,.001])
    horn([B(.433,.223,.793),B(.358,.176,.898),B(.297,.072,1.08*h),B(.293,.04,1.215*h)],[.024,.019,.012,.001])
    horn([B(.455,.227,.836),B(.632,.158,.933),B(.803,.076,.95),B(.91,.028,1.069*h)],[.022,.017,.012,.0007])
    horn([B(.57,.176,1.104*h),B(.729,.22,1.223*h),B(.75,.212,1.31*h)],[.014,.011,.0007])
    for j in range(15):
        p0=B(.13+U(-.041,.041),.045+U(-.054,.054),.178+U(-.041,.051))
        ball(p0,(.021,.025,.019),bone,head)
# Face tapering to a forked muzzle, recessed sockets, irregular sutures
ball((0,.046,.046),(.174,.148,.176),bone,head,level=4)
horn([(0,.098,.125),(0,-.014,.088),(0,-.146,-.004),(0,-.225,-.084),(0,-.334,-.15),(0,-.498,-.216)],[.118,.163,.126,.112,.084,.031],head,tooth)
for s in [-1,1]:
    horn([B(.105,.072,.126),B(.105,-.027,.15),B(.176,-.068,.107),B(.17,-.128,.044),B(.102,-.17,-.004),B(.073,-.282,-.135)],[.065,.048,.026,.016,.026,.025],head,tooth)
    horn([B(.125,.032,-.041),B(.155,-.071,-.081),B(.131,-.174,-.086),B(.071,-.323,-.168),B(.051,-.493,-.235)],[.048,.041,.026,.034,.009],head,tooth)
    ball(B(.118,-.119,.053),(.059,.047,.067),pitch,head,rot=(0,.35,-s*.55),level=3)
    ball(B(.147,-.163,.066),(.0095,.0085,.010),eye,head,level=3)
    horn([B(.098,-.026,-.058),B(.108,-.175,-.213),B(.069,-.322,-.312),B(.028,-.437,-.339)],[.028,.034,.024,.011],head,bone)
    for j in range(9):
        u=j/9
        rod(B(.095-.044*u,-.226-.206*u,-.115-.101*u),B(.087-.044*u,-.233-.2*u,-.188-.114*u+U(-.017,.02)),.014,tooth,head,.004,6)
    for j in range(11):
        x=U(.146,.27);z=U(.83,.976);L=U(.1,.45)
        tube([B(x,-.068,z),B(x+.006,-.082,z-.09),B(x-.036,-.11,z-L)],.0037,flesh,spine)
# Rain on the crown and hairline fractures in the brow
dew=mat('Water',(.95,.986,1),.124,.61,0,.33)
for s in [-1,1]:
    for j in range(193):
        a=U(0,2*pi);d=U(-1,1);u=sqrt(1-d*d);r=U(.00036,.0034)
        ball((.174*u*cos(a),.046+.148*u*sin(a),.046+.176*d),(r,r,r*1.17),dew,head,level=1)
    for j in range(0):
        t=U(.08,.31);r=U(.0009,.0038)
        ball((s*(.092+t*.19),-.135-.5*(t-.08),-.043-(t-.08)*.43),(r,r,r*1.53),dew,head,level=2)
