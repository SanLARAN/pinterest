"""BIO HAZARD - trailer EDL. 24 fps scope, all ranges end-exclusive.
py -3.12 tools/cinema/trailer.py "path to the Magnum Opus footage root"
"""
import sys, subprocess as sp
from pathlib import Path
import cv2 as cv
import numpy as np
from PIL import Image,ImageFont,ImageDraw
from math import sin,cos,pi
from functools import lru_cache

cv.setNumThreads(3)
base=Path(sys.argv[1])
export=base/'Archon'/'Trailer'
export.mkdir(parents=True,exist_ok=True)
root=Path(__file__).resolve().parents[2]
game=root/'public'
archive=base/'Archon'/'Shots'
source={'video':game/'video','sign':game/'archon','motion':base/'Motion'/'Clips','atlas':base/'Atlas'/'Clips','old':base/'Clips','take':archive}
w,h=1920,804
rng=np.random.default_rng(140217)
# Target first/last frame, source, first source frame (native time base), vertical bias, zoom.
timeline=[
 (0,54,'video/reply',4,.5,1.0),           # chain, road
 (54,156,'video/depot',12,.5,1.0),       # doors
 (156,228,'video/signal',24,.5,1.0),     # truck
 (228,336,'video/signal',127,.5,1.0),    # receiver - do not answer
 (336,378,'video/teaser',66,.5,1.0),
 (378,432,'video/teaser',2,.5,1.0),      # countdown
 (432,465,'atlas/pulse',14,.55,1.02),
 (465,504,'video/signal',252,.5,1.0),
 (504,552,'title',0,.5,1),
 (552,576,'old/ghost',11,.42,1.08),
 (576,672,'take/Listener-Crawler',26,.44,1),
 (672,696,'motion/crawler',50,.43,1.08),
 (696,792,'take/Crawler-Howler',26,.57,1.02),
 (792,816,'motion/howler',51,.22,1.1),
 (816,912,'take/Howler-Listener',26,.34,1),
 (912,936,'motion/listener',10,.27,1.06),
 (936,959,'motion/sneak',29,.43,1.08),
 (959,977,'motion/cord',12,.68,1.09),
 (977,995,'atlas/lamp',15,.47,1.07),
 (995,1011,'atlas/boots',31,.73,1.07),
 (1011,1041,'take/Claws',73,.94,1),
 (1041,1056,'old/ghost',49,.55,1.09),
 (1056,1116,'title',1,.5,1),
 (1116,1135,'video/signal',299,.5,1),
 (1135,1152,'video/teaser',154,.5,1),
 (1152,1296,'sign/bio',0,.5,1)
]
def smooth(t):
    t=min(1,max(0,t))
    return t*t*(3-2*t)
def fade(i,n,up,down):
    return smooth(i/up)*smooth((n-1-i)/down)
def get_clip(key,start,count):
    folder,file=key.split('/')
    path=source[folder]/(file+'.mp4')
    cap=cv.VideoCapture(str(path))
    if not cap.isOpened():raise FileNotFoundError(path)
    fps=cap.get(5)
    cap.set(1,start)
    cur=start-1
    for i in range(count):
        want=start+round(i*fps/24)
        while cur<want:
            if not cap.grab():raise RuntimeError((path,cur))
            cur+=1
        ok,fr=cap.retrieve()
        if not ok:raise RuntimeError((path,want))
        yield fr
    cap.release()
def mask_text(s,size,track,font='bahnschrift'):
    face=ImageFont.truetype('C:/Windows/Fonts/'+font+'.ttf',size)
    lengths=[face.getlength(c)+track for c in s]
    m=Image.new('L',(round(sum(lengths)+size*2),size*2))
    draw=ImageDraw.Draw(m)
    cursor=size
    for ch,dx in zip(s,lengths):
        draw.text((cursor,round(size*1.3)),ch,font=face,anchor='ls',fill=255)
        cursor+=dx
    return np.array(m.crop(m.getbbox()))
@lru_cache(None)
def label(s,size,track,font='bahnschrift'):
    return mask_text(s,size,track,font)
def print_text(fr,s,x,y,size,track,col,alpha,scale=1,font='bahnschrift'):
    m=label(s,size,track,font)
    if scale!=1:m=cv.resize(m,None,fx=scale,fy=scale,interpolation=cv.INTER_CUBIC)
    ix=round(x-m.shape[1]/2);iy=round(y-m.shape[0]/2)
    roi=fr[iy:iy+m.shape[0],ix:ix+m.shape[1]]
    a=(alpha/255)*m[:,:,None]
    roi[:]=roi*(1-a)+np.array(col)*a

def dust(t):
    # 3D flecks at different distances from the projector.
    rgb=np.zeros((h,w,3),np.uint8)
    for x,y,z,d in flecks:
        k=.94+t*.013
        u=round((x+12*d*t+18*sin(t*3+d*5))*k/z+w/2)
        v=round((y-39*t+17*cos(d*19+t))*k/z+h/2)
        if 0<u<w and 0<v<h:
            cv.line(rgb,(u,v),(u+round(1/z),v-round(2/z)),(12,30+20*d,46+47*d),max(1,int(1.7/z)),cv.LINE_AA)
    return cv.GaussianBlur(rgb,(0,0),1.25)
flecks=rng.uniform([-1600,-650,.5,.1],[1600,860,2.,1.],(700,4)).tolist()
def slate(id,i,n):
    t=i/n
    fr=dust(i/24+8*id)
    fadein=fade(i,n,6,9)
    # A thin trace from the radio travels under the intertitle.
    c=(186,221,226)
    x=np.arange(660,1261)
    k=(x-960)/300
    y=490+np.exp(-k*k*27)*np.sin(.41*x+t*18)*np.sin(.096*x)*24
    cv.polylines(fr,[np.column_stack([x,y]).astype('int32')],False,(56,80,164),1,cv.LINE_AA)
    print_text(fr,['ТРИ ОБЛИКА','ТЕПЕРЬ ТЫ ОХОТНИК'][id],960,394,93 if not id else 83,17 if not id else 13,c,1,.96+.052*t)
    print_text(fr,['ЛЕСХОЗ   /   14','PVP   /   2–4 ИГРОКА'][id],960,288,26,6,(142,155,167),1,font='consola')
    tiny=cv.resize(fr,(480,201))
    glow=cv.resize(cv.GaussianBlur(tiny,(0,0),6),(w,h))
    return cv.addWeighted(fr,fadein,glow,.57*fadein,0)
def brand(fr,i,n):
    bg=dust(i/24)
    width=1120+2*round(27*smooth(i/n))
    height=width//2
    sign=cv.resize(fr,(width,height),interpolation=cv.INTER_AREA)
    dx,dy=(w-width)//2,(h-height)//2-21
    zone=bg[dy:dy+height,dx:dx+width]
    glow=cv.resize(cv.GaussianBlur(cv.resize(sign,(240,120)),(0,0),9),(w,h))
    zone[:]=cv.addWeighted(zone,.39,sign,1,0)
    print_text(bg,'ОБНОВЛЕНИЕ    /    5.0n',960,697,27,6,(144,172,174),smooth((i-12)/12),font='consola')
    k=fade(i,n,4,13)
    return cv.addWeighted(bg,k,glow,k*.155,0)
def lut(gamma,light,bgr):
    vals=np.maximum(0,(np.arange(256,dtype='float32')-1.6)/253.4)
    table=light*(vals**gamma)[:,None]*np.array(bgr)[None,:]*255
    return np.clip(table,0,255).astype('uint8').reshape((256,1,3))
night=lut(.835,1.10,[1.13,1.035,.96])
day=lut(1.13,.77,[1.21,1,.885])
red=lut(.88,1.06,[1.08,1.05,1])
grain=rng.normal(0,1.25,(h,w)).astype(np.int16)
xx=np.linspace(-1,1,w,dtype=np.float32)[None,:];yy=np.linspace(-1,1,h,dtype=np.float32)[:,None]
shade=np.clip(1.04-.225*xx**2-.12*yy**2,0,1)
names=[(552,598,'СЛУШАТЕЛЬ'),(650,696,'ПОЛЗУН'),(770,816,'КРИКУН')]
def edit():
    for a,b,key,start,bias,zoom in timeline:
        n=b-a
        if key=='title':
            for j in range(n):yield slate(start,j,n)
            continue
        for j,src in enumerate(get_clip(key,start,n)):
            no=a+j
            if key=='sign/bio':
                yield brand(src,j,n)
                continue
            ratio=(zoom+.045*j/n if key.startswith(('motion','atlas','old')) else zoom)
            sh,sw=src.shape[:2];width=min(sw,round(sh*w/h))/ratio
            height=min(sh,round(width*h/w));l=max(0,round((sw-width)*.5))
            k=round((sh-height)*bias)
            rgb=cv.resize(src[k:k+height,l:l+int(width)],(w,h),interpolation=cv.INTER_CUBIC)
            if not key.startswith('video'):
                table=day if key in ['motion/sneak','motion/cord','atlas/boots'] else red if key.startswith(('motion','old')) else night
                rgb=cv.LUT(rgb,table)
                small=cv.resize(rgb,(w//4,h//4))
                bloom=cv.resize(cv.GaussianBlur(cv.subtract(small,(91,85,78,0)),(0,0),3.7),(w,h))
                rgb=cv.addWeighted(rgb,1.07,cv.GaussianBlur(rgb,(0,0),1.5),-.07,0)
                rgb=cv.addWeighted(rgb,1,bloom,.69,0)
                rgb=cv.multiply(rgb,cv.merge([shade]*3),dtype=cv.CV_8U)
            for x1,x2,name in names:
                if x1<=no<x2:
                    alpha=fade(no-x1,x2-x1,4,5)
                    print_text(rgb,name,320,670,38,7,(217,232,241),alpha)
                    cv.line(rgb,(288,716),(352,716),(23,52,round(210*alpha)),3,cv.LINE_AA)
            k0=min(smooth(no/18),smooth((504-no)/10) if no<504 else 1,smooth((1056-no)/4) if no<1056 else 1)
            if no in [574,575,695,815,935,1039,1040,1117,1150,1151]:k0*=.2
            if no in [960,995,1041]:k0*=1.33
            if no in [574,575,695,815,935,1041,1135]:
                rgb[:,:,2]=np.roll(rgb[:,:,2],8,axis=1)
                rgb[:,:,0]=np.roll(rgb[:,:,0],-6,axis=1)
            if k0!=1:rgb=cv.addWeighted(rgb,k0,rgb,0,0)
            if key.startswith('take'):
                g=np.roll(grain,(no*19,no*101),(0,1))
                rgb=cv.add(rgb,cv.merge([g]*3),dtype=cv.CV_8U)
            yield rgb

if __name__=='__main__':
    dest=export/'picture.mp4'
    proc=sp.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-s',f'{w}x{h}','-pix_fmt','bgr24','-r','24','-i','-','-vf','scale=out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','libx264','-preset','fast','-threads','6','-crf','15','-g','48','-movflags','+faststart',str(dest)],stdin=sp.PIPE)
    sheet=[]
    for i,fr in enumerate(edit()):
        proc.stdin.write(fr.tobytes())
        if i%24==12:sheet.append(cv.resize(fr,(290,122),interpolation=cv.INTER_AREA))
        if i in [153,330,490,562,616,665,718,776,821,893,930,1086,1212]:
            (export/f'{i:04d}.jpg').write_bytes(cv.imencode('.jpg',fr,[cv.IMWRITE_JPEG_QUALITY,96])[1].tobytes())
    proc.stdin.close()
    if proc.wait():raise RuntimeError('ffmpeg')
    assert i==1295
    (export/'board.jpg').write_bytes(cv.imencode('.jpg',np.vstack([np.hstack(sheet[i:i+6]) for i in range(0,len(sheet),6)]))[1].tobytes())
