"""An original stereo cue for the BIO HAZARD edit. 48 kHz. No external sample packs."""
import numpy as np
from pathlib import Path
from scipy.signal import butter,sosfilt,fftconvolve
from scipy.io.wavfile import write
from trailer import sp,export,archive,game,base
rng=np.random.default_rng(140217)
sr=48000
T=54
n=sr*T
score=np.zeros((n,2))
room=np.zeros_like(score)
foley=np.zeros_like(score)
def u(sec):return np.arange(int(sr*sec))/sr
def w(phase):return np.sin(2*np.pi*phase)
def ramp(t,d):return np.minimum(1,np.maximum(0,t/d))
def edge(t,d,e):return ramp(t,d)*ramp(t[-1]-t,e)
def bp(a,l,h):return sosfilt(butter(3,[l,h],fs=sr,btype='bandpass',output='sos'),a)
def air(t,l,h):
    a=bp(rng.normal(size=len(t)),l,h)
    return a/(np.std(a)+1.e-6)
def freq(note):return 440*2**((note-69)/12)
def put(at,a,pan=0,send=.18):
    i=round(at*sr);a=a[:max(0,n-i),None]*np.sqrt([[1-pan,1+pan]])
    if i<n:
        score[i:i+len(a)]+=a
        room[i:i+len(a)]+=a*send
def bed(at,path,start,dur,gain):
    raw=sp.check_output(['ffmpeg','-loglevel','error','-ss',str(start),'-t',str(dur),'-i',str(path),'-vn','-f','f32le','-ac','2','-ar',str(sr),'-'])
    a=np.frombuffer(raw,'<f4').reshape(-1,2).astype('float64')
    i=round(at*sr);t=np.arange(len(a))/sr
    foley[i:i+len(a)]+=a*edge(t,.06,.17)[:,None]*gain

def chime(at,key,v,pan,rev=False):
    t=u(4.5);f=freq(key)
    a=np.zeros_like(t)
    for k,b in [(1,1.),(2.003,.37),(3.016,.14),(4.089,.052),(6.113,.13),(8.031,.042)]:
        a+=b*w(f*k*t+.014*k*w(.41*t)+.0022*k*w(7*t))*np.exp(-(.99+.4*k)*t)
    a+=.16*air(t,950,3700)*np.exp(-75*t)
    a*=v*edge(t,.002,.07)
    if rev:a=a[::-1]
    put(at,a,pan,.83)
    put(at+.41,a*.262,-pan,.31)
def cello(at,length,notes,v,drive,swarm=0):
    t=u(length)
    for j,key in enumerate(notes):
        f=freq(key)
        for side in [-.79,.79]:
            phase=f*rng.uniform(.997,1.003)*t+w(4.6*t+.26*side)*.021+.062*w(t*.32+side)
            phase+=rng.random()+swarm*(t/length)**2*t*f*.014
            a=np.zeros_like(t)
            for k in range(1,11):
                a+=w(k*phase+rng.random())/(k**1.25)
            scrape=air(t,540,2360)
            a+=.057*scrape*(.51+.48*w(phase))
            a=np.tanh(a*drive)*(.66+.26*w(.296*t+.3*j)+.078*w(4.68*t+side))
            put(at,a*v*edge(t,min(.81,length*.37),min(1.09,length*.39)),side,.53)
def sub(at,length,note,v):
    t=u(length);f=freq(note)
    p=f*t+.031*w(t*.269)+.25*w(t*.46)
    put(at,v*(w(p)+.36*w(p*2)+.18*w(p*3))*edge(t,.23,.7),0,.05)
def hit(at,v,key=28,decay=1.1):
    t=u(3.21*decay);f=freq(key)
    phase=f*t+3.4*(1-np.exp(-34*t))
    a=w(phase)+.47*w(phase*1.996)+.29*w(phase*3.007)
    a=np.tanh(1.3*a)*np.exp(-3.7*t/decay)
    a+=air(t,74,346)*.55*np.exp(-10*t/decay)+.22*air(t,2542,8124)*np.exp(-80*t)
    put(at,v*a*edge(t,.0014,.086),0,.28)
def iron(at,v,pan=-.3,base=116,tail=1):
    t=u(2.3*tail)
    y=sum(w(t*base*k+.014*w(17*t))*np.exp(-t*(3+.885*k)/tail)/k**.55 for k in [1,1.636,2.218,3.98,7.77,11.59,14.4])
    y+=2.4*air(t,474,7864)*np.exp(-t*63)
    put(at,y*v*edge(t,.0009,.03),pan,.64)
def rise(end,length,v,shriek=1.):
    t=u(length);r=t/length
    for pan in [-.77,.77]:
        phase=np.cumsum(98*(1.001+pan*.005)*2**(3.21*r))/sr
        a=.37*air(t,100,920)+.2*air(t,1130,6000)*r
        a+=shriek*(w(phase)+.61*w(phase*1.032)+.5*w(phase*1.503))*.24
        put(end-length,a*v*r**2.36*edge(t,.12,.021),pan,.16)
def breath(at,length,v,pan):
    t=u(length)
    a=air(t,370,814)+air(t,1264,1712)*.6+air(t,2700,5360)*.24
    put(at,v*a*(.68+.21*w(t*.81)+.09*w(t*13))*edge(t,.28,.46),pan,.44)
def zap(at,length,power):
    t=u(length)
    a=air(t,2000,12900)*.36+.36*np.sign(w(100*t))*w(t*151)+air(t,370,1222)*.29
    put(at,a*edge(t,.0008,.022)*power*(.35+.53*w(38*t)**6),.33,.23)
# The diegetic radio answers in the same rhythm as the score.
for at,key,off,dur,gain in [(0,'reply',4/24,2.25,.78),(2.25,'garage',.5,4.25,.7),(6.5,'signal',1,3,.78),(9.5,'signal',127/24,4.5,1.08)]:
    bed(at,base/'Hunt'/'Cinema'/(key+'.wav'),off,dur,gain)
for i,file in enumerate(['Listener-Crawler','Crawler-Howler','Howler-Listener']):
    bed(24+5*i,archive/(file+'.mp4'),26/60,4,1.18)
bed(42.125,archive/'Claws.mp4',73/60,1.25,.72)
bed(46.52,game/'video'/'signal.mp4',12.46,1.21,.86)
for pan in [-.77,.77]:
    t=u(44)
    put(0,.012*edge(t,1.5,1.4)*(.7+.24*w(.14*t+pan))*(air(t,55,300)+.47*air(t,802,1650)),pan,0)
sub(.17,6.65,26,.091)
sub(6.26,4.46,25,.085)
cello(.45,8.98,[38,45,57,58],.028,1.6)
for i,(at,key) in enumerate([(1.4,74),(2.28,77),(4.82,73),(6.56,62),(8.33,74),(13.66,73),(14.6,74),(16.21,86)]):
    chime(at,key,.067 if i<5 else .052,(-1)**i*.46)
chime(1.94,74,.066,.57,True)
iron(1.536,.027,-.67,363,.42)
rise(2.25,1.75,.081,0)
hit(2.25,.24,27,1.72)
rise(6.5,2.63,.18)
hit(6.5,.30,26,1.42)
cello(6.52,3.23,[45,49,61,73],.024,2.6,1)
breath(11.98,2.28,.031,-.63)
cello(12.37,5.69,[38,39,50,62,69],.033,1.9,1)
sub(13.44,4.24,25,.12)
for i in [14.03,14.82,15.58,16.33,17.05,17.73]:
    hit(i,.116,33,.49);hit(i+.208,.057,38,.44)
    iron(i,.012,.4,610,.24)
rise(17.91,2.41,.138)
zap(17.93,.115,.35)
hit(18,.347,26,1.01)
breath(18.14,1.02,.049,.52)
sub(18.22,2.73,27,.112)
rise(20.96,1.6,.234)
iron(21,.062,-.14,132,1.67)
chime(21.33,74,.066,.6)
breath(21.66,1.21,.03,.77)
# Three changes of form. Each arrival moves the ostinato a semitone closer.
for j,root in enumerate([26,25,24]):
    start=23+j*5
    hit(start,.39,root,1.3);iron(start,.047,(-1)**j*.6,109,1.23)
    sub(start,4.78,root,.087)
    rise(start,.92,.16,.3)
    cello(start,4.96,[root+12,root+19,root+24,root+25],.044,2.1,j*.5)
    for k in [0,1,2.5,4,5,6.5]:
        chime(start+.625*k,root+[48,51,47][int(k*2)%3],.043,(-1)**int(k)*.57)
    for s in [.62,1.23,1.51,3.737,4.36]:
        hit(start+s,.119,root+6,.56)
    rise(start+3.696,1.295,.124,.74)
    hit(start+3.696,.28,root,1)
    iron(start+3.716,.029,.48,294,.62)
# Acceleration and sudden silence.
cello(36.8,7.2,[38,44,50,51,75],.052,2.6,2.8)
for i,f in enumerate([912,936,959,977,995,1011,1025,1034,1041]):
    hit(f/24,.26+(i%3)*.035,26+i%2,.87)
    iron(f/24,.042,.58*(-1)**i,[91,371,213][i%3],.77)
    if i%2==0:rise(f/24,.53,.136,.3)
rise(43.89,4.15,.202,1.5)
for at in [44.18,45.01,45.8]:
    hit(at,.12,33,.43)
breath(44.13,2.08,.04,.48)
chime(44.32,74,.073,-.38)
rise(46.43,.67,.136)
iron(46.54,.114,.3,173,.91);hit(46.5,.4,27,.91)
cello(46.43,1.46,[33,39,45,58,66,79,80],.11,4.6,4)
rise(47.47,1.04,.26,1.95)
zap(47.32,.42,.344)
# The contactor closes. Sparks match animation frames 38,39,106,108.
hit(48.045,.52,26,2.8);iron(48.06,.051,-.41,101,2.3)
sub(48.01,5.98,26,.136)
cello(48.07,5.64,[38,45,50,51],.037,2.04)
chime(48.12,74,.064,.63);chime(48.75,77,.041,.19);chime(51,73,.045,-.6)
t=u(5.89)
buzz=w(100*t)+w(200*t+.013*w(8*t))*.29+.143*air(t,3860,6720)
put(48.08,.021*buzz*edge(t,.013,.26),.26,.05)
for k in [1,37,39,47,50,101,106,108,113]:
    zap(48+k/24,.128 if k in [39,108] else .067,.38 if k in [1,39,108] else .21)
iron(53.64,.058,.28,315,.27)
# Stereo late reflections. Preserve the dry, directional game stem.
t=u(2.94)
for c in [0,1]:
    ir=np.exp(-t*2.7)*air(t,117,4700)*edge(t,.038,.52)
    ir/=np.linalg.norm(ir)
    score[:,c]+=fftconvolve(.72*room[:,c]+.38*room[:,1-c],ir)[:n]
    score[:,c]=bp(score[:,c],26,17900)
t=u(T)
for k in [20.98,43.91,47.79]:
    score*=np.maximum(1-.94*ramp(t-k+.14,.12)*ramp(k+.35-t,.22),0)[:,None]
def save(name,mix):
    a=np.tanh(1.37*mix)*.918
    a*=edge(t,.023,.24)[:,None]
    write(export/name,sr,(a*32767).astype('<i2'))
save('Carrier.wav',score)
save('Mix.wav',score+foley)
