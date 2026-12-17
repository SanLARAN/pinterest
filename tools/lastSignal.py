"""The car radio in the forest prologue. Generate from scratch, mono at the dash."""
import subprocess
from pathlib import Path
import numpy as np
from scipy.signal import butter, sosfilt

rng = np.random.default_rng(140217)
rate = 44100
t = np.arange(rate*78)/rate
def sin(f, index=t):
    return np.sin(2*np.pi*index*f)
def band(low,high):
    y = sosfilt(butter(3,[low,high],fs=rate,output='sos',btype='bandpass'),rng.normal(size=t.size))
    return y / np.std(y)

# Broken heterodyne, beating partials of a bowed metal cabinet.
y = band(360,2700)*(.013+.006*sin(.137)) + band(195,330)*.027
for i,f in enumerate([98,146.8,196.6,261.3,293.66,392,394,415.3,588.4,781.6,1183.5]):
    hum = sin(f,t+sin(.066+i*.003)*.0015+sin(.32)*.00008)
    y += hum*(.075 + .048*sin(.051+i*.008))*(.5 if i>6 else 1)
y *= .62+.34*sin(.037)+.15*sin(.121)
# Emergency transmitter. Three incomplete calls, distant relay clacks, then a long open squelch.
for start in [1.32,9.2,17.05,29.8,45.1,62.3]:
    for j,d in enumerate([.19,.25,.83,.14,.27,.12]):
        u=t-start
        select=(u>=0)&(u<d+1.6)
        a=u[select]
        tone=sin([659,659,622,465,466,415][j],a+.00015*sin(3,a))
        env=np.minimum(1,a*53)*np.exp(-np.maximum(0,a-d)*14)
        y[select]+=.14*tone*env+.069*sin(280,a)*np.exp(-26*a)+.08*rng.normal(size=len(a))*np.exp(-43*a)
        start+=d+.15
for start in [6.8,14.4,21.5,23,26.8,38,53,70]:
    u=t-start
    pick=(u>=0)&(u<6)
    a=u[pick]
    y[pick]+=.36*(sin(147,a)+.45*sin(421,a)+.2*sin(821,a))*np.exp(-1.26*a)*(1-np.exp(-18*a))
    y[pick]+=.22*sin(332,a+.05*sin(.59,a))*np.exp(-2*a)
for delay in [.073,.179,.241]:
    k=int(rate*delay)
    y[k:]+=.19*y[:-k]
y=np.tanh(y*1.35)*.72*np.clip((78-t)*.6,0,1)
subprocess.run(['ffmpeg','-loglevel','error','-y','-f','f32le','-ar',str(rate),'-ac','1','-i','-','-b:a','96k',str(Path(__file__).resolve().parents[1]/'public/audio/road-radio.mp3')],input=y.astype('<f4').tobytes(),check=True)
