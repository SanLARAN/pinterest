"""An original stereo cue sheet, seconds at 24 fps. Sound of the engine under the cut also runs live."""
import os,numpy as np
from scipy.signal import butter,sosfilt
from scipy.io.wavfile import write
os.chdir(os.path.dirname(os.path.abspath(__file__)))
sr=48000
rng=np.random.default_rng(1405)
def wave(cycles):return np.sin(cycles*np.pi*2)
def ramp(t,d):return np.minimum(np.maximum(t/d,0),1)
def noise(n,f1,f2):
    a=sosfilt(butter(3,[f1,f2],fs=sr,btype='bandpass',output='sos'),rng.normal(size=n))
    return a/(np.std(a)+1.e-7)
def begin(frames):
    global mix,dur
    dur=frames/24
    mix=np.zeros((frames*2000,2))
def put(t,a,p=0):
    i=round(t*sr)
    if i>=len(mix):return
    y=a[:len(mix)-i,None]
    mix[i:i+len(y)]+=y*np.sqrt(np.array([[1-p,1+p]]))
def hit(t,f,vol,pan=0,tail=1.,kind=0):
    u=np.arange(int(2.6*tail*sr))/sr
    x=wave((f+f*.23*np.exp(-42*u))*u)
    for k in [1.672,2.52,4.217,6.213]:x+=.38*wave(f*k*u)*np.exp(-u*2*k)
    y=noise(len(u),max(f*.68,44),min(12000,f*13+1200))
    put(t,vol*(.45*x*np.exp(-3.3*u/tail)+.52*y*np.exp(-22*u/tail))*ramp(u,.001),pan)
def tone(t,d,f,v,pan=0,detune=.04):
    u=np.arange(int(d*sr))/sr
    a=wave(f*u+detune*wave(.183*u))+.48*wave(1.007*f*u)+.18*wave(2.01*f*u+.18*wave(.44*u))
    put(t,v*a*ramp(u,min(.86,d*.34))*ramp(d-u,min(2,d*.4)),pan)
def wind(t,d,a):
    u=np.arange(int(sr*d))/sr
    for p in [-.81,.81]:
        env=ramp(u,.42)*ramp(d-u,1.3)*(.72+.14*wave(u*.29+p)+.12*wave(u*.67))
        y=noise(len(u),43,189)+.33*noise(len(u),347,1288)+.11*noise(len(u),2556,8528)
        put(t,a*y*env,p)
def radio(t,answer=False):
    for i,(frame,last) in enumerate([(18,25),(32,39),(46,66)]+([(74,95)] if answer else [])):
        a=t+frame/24
        l=(last-frame)/24
        hit(a,256,.123,-.25,.182);hit(a+l,443,.081,.21,.25)
        u=np.arange(round(l*sr))/sr
        v=523.25 if i<2 else 392 if i==2 else 196
        bend=v*u+.021*wave(4.671*u)+.04*wave(2.8*u)
        sound=wave(bend)+.17*wave(3*bend)+.23*wave(bend*.5)+.46*noise(len(u),780,3510)*(.77+.21*wave(78*u))
        env=ramp(u,.019)*ramp(l-u,.057)
        put(a,.066*env*np.tanh(1.2*sound),.061)
        put(a+.047,.028*env*sound,-.36)
        if i==3:tone(a-.029,.999,49,.19)
def save(file):
    u=np.arange(len(mix))/sr
    for j in range(13):
        lag=int(sr*rng.uniform(.058,.54));mix[lag:]+=mix[:-lag,::-1]*(.114*np.exp(-lag/sr*2.9))
    env=ramp(u,.158)*ramp(dur-u,.23)
    y=np.tanh(1.51*mix)*env[:,None]
    write(file+'.wav',sr,(np.clip(y*1.14,-.94,.94)*32767).astype('<i2'))
    print(file,round(10*np.log10(np.mean(y**2)),2))
begin(384)
wind(0,6,.037);wind(8,8,.029)
tone(0,8.5,49,.063,-.2);tone(0,5.6,98,.035,.28)
tone(1.73,6.17,146.83,.031,.5)
u=np.arange(5*sr)/sr
put(0,(.046*wave(35*u+.29*wave(u*.7))+.04*noise(len(u),124,308)+.027*noise(len(u),1308,6502))*ramp(5-u,.55))
for t in (.51,2.81,4.73):hit(t,47,.19,.4,.55)
hit(4.98,261,.23,-.5,.51);radio(5)
tone(6.6,4.2,36.71,.095);tone(6.945,5.5,246.94,.033,.62)
tone(7.5,4.3,247.22,.024,-.64)
for j in range(4):hit(10.21+j*.65,742,.044,-.52,1.2)
tone(9.7,2.86,50,.042,-.4)
for i in [44,46,57,58,60,62]:hit(10+i/24,116,.146,-.52,.36)
hit(12.58,48,.46,-.36,1.41)
for i,v in enumerate([98,65.41,49,49.12,147.2]):tone(12.68,3.32,v,.047,-.51+i*.21)
hit(13.962,37,.58,.25,1.9)
for j in range(9):hit(13.812+j*.037,rng.uniform(171,521),.085,.47-j*.07,.3)
u=np.arange(int(2.55*sr))/sr
put(13.45,.077*(noise(len(u),186,620)+.18*noise(len(u),800,3781))*(.6+.4*wave(24*u+4*u*u))*ramp(u,.44))
save('signal')
begin(374)
wind(0,11.86,.043)
tone(0,4.61,36.72,.1);tone(1.3,2.52,110.13,.061)
for i in [1,5,11,18,24,28,30,31,34,36]:
    hit(i/24,rng.uniform(438,1122),.067,rng.uniform(-.48,.5),.44)
hit(3.256,49,.86,-.18,2.5)
for j in range(17):hit(3.25+j*.038,rng.uniform(111,838),.21*(1-j/19),rng.uniform(-1,1),.85)
for f in [392,415.32,554.36]:tone(3.18,1.94,f,.027,-.7,.7)
for j,f in enumerate([49,98,146.83,195.997,246.94,293.66,369.99]):
    tone(4.73+j*.36,7.2-j*.31,f,.069/(1+j*.29),.72*wave(.43*j))
for t in [5,7.82,8.424]:hit(t,47,.126,.5,.5)
tone(10.644,4.94,48.85,.042)
hit(11.57,281,.17,-.23,.733);radio(278/24,True)
save('reply')

# Live garage acoustics in-game. A custom Foley pass for the standalone short.
begin(161)
wind(0,6.7,.018)
tone(0,3.8,50,.038)
tone(.21,5.74,73.41,.039,.41)
hit(.92,161,.36,.15,.68);hit(1.026,984,.17,-.41,.47)
for i in range(10):hit(1.06+i*.139,93+12*i,.095,-.56+.12*i,.24)
for j in [1.32,1.76,2.1]:tone(j,.57,617+(j-1)*162,.034,.63,.94)
for i in range(7):hit(2.093+i*.112,74,.203,-.34,.33)
hit(2.96,32,.41,0,1.28)
u=np.arange(187000)/sr
phase=np.cumsum(28+.63*wave(.63*u)+16*ramp(u-.6,1.9)+16*ramp(u-1.6,2.1))/sr
piston=wave(phase)+.61*wave(phase*2+.05*wave(u*7))+.31*wave(phase*4+.14*wave(u*11))
put(2.81,.074*(piston+noise(len(u),84,410)*(.62+.23*wave(phase)))*ramp(u,.18))
hit(3.43,104,.14,-.61,.62)
wind(3,4.1,.048)
save('garage')
from scipy.io.wavfile import read
write('mix.wav',sr,np.concatenate([read(f+'.wav')[1] for f in ('garage','signal','reply')]))
