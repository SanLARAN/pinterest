"""Launcher backgrounds and the sign. Run from the project root after rendering Matte."""
import cv2 as cv, numpy as np,subprocess as sp,sys
from pathlib import Path
from sign import finish
cv.setNumThreads(3)
out=Path('public/archon')
art=Path(__file__).parent
def film(name,w,h,alpha=False):
    encoder=['-pix_fmt','yuva420p','-c:v','libvpx-vp9','-row-mt','1','-auto-alt-ref','0','-speed','3','-crf','21','-b:v','0'] if alpha else ['-pix_fmt','yuv420p','-c:v','libx264','-preset','medium','-crf','20','-maxrate','4300k','-bufsize','11M','-movflags','+faststart']
    return sp.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-s',f'{w}x{h}','-pix_fmt','bgra' if alpha else 'bgr24','-framerate','24','-i','-','-vf','scale=out_color_matrix=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',*encoder,'-threads','6','-g','72',str(out/name)],stdin=sp.PIPE)
def close(proc):
    proc.stdin.close()
    if proc.wait():raise RuntimeError('ffmpeg')
def sign():
    p=film('sign.webm',1120,560,True)
    for i in range(144):
        m=cv.imread(str(art/'Matte'/f'{i:04d}.png'),cv.IMREAD_UNCHANGED)[:,:,3].astype('float32')
        rgb=cv.resize(finish(cv.imread(str(art/'Bio'/f'{i:04d}.png'))),(1120,560),interpolation=cv.INTER_AREA)
        # Hard plate and lettering, translucent halation and sparks on the outer edge only.
        a=np.maximum(m,rgb.max(2).astype('float32'))
        color=np.clip(rgb*(255/np.maximum(a,1))[:,:,None],0,255).astype('uint8')
        frame=np.dstack([color,a.astype('uint8')])
        if i==0:cv.imwrite(str(out/'sign.webp'),frame,[cv.IMWRITE_WEBP_QUALITY,96])
        p.stdin.write(frame.tobytes())
    close(p)
def forest():
    w,h=1600,900
    # The first and last 36 frames belong to the same travelling shot.
    overlap=36
    timeline=[('signal',244,316,.57),('signal',319,365,.49),('depot',17,139,.55),('signal',10,68,.49),('signal',124,190,.48)]
    p=film('forest.mp4',w,h)
    head=[];tail=[]
    def emit(frame):
        if not hasattr(emit,'first'):
            cv.imwrite(str(out/'banner.webp'),frame,[cv.IMWRITE_WEBP_QUALITY,92])
            emit.first=1
        p.stdin.write(frame.tobytes())
    def blend(a,b,i):
        t=.5-.5*np.cos(np.pi*i/overlap)
        return cv.addWeighted(a,1-t,b,t,0)
    for k,(base,start,end,offset) in enumerate(timeline):
        cap=cv.VideoCapture('public/video/'+base+'.mp4')
        cap.set(1,start)
        prev=None;follow=[]
        def draw(frame,i):
            if i<overlap:
                if not k:head.append(frame)
                else:emit(blend(tail[i],frame,i))
            elif i>=2*(end-start)-overlap: follow.append(frame)
            else:emit(frame)
        for i in range(end-start+1):
            ok,fr=cap.read()
            if not ok:raise RuntimeError(base)
            width=round(fr.shape[0]*w/h)
            l=round((fr.shape[1]-width)*offset)
            fr=cv.resize(fr[:,l:l+width],(w,h),interpolation=cv.INTER_CUBIC)
            if prev is not None:
                draw(prev,(i-1)*2)
                draw(cv.addWeighted(prev,.5,fr,.5,0),(i-1)*2+1)
            prev=fr
        cap.release();tail=follow
    for i in range(overlap):emit(blend(tail[i],head[i],i))
    close(p)
if __name__=='__main__':
    if 'sign' in sys.argv:sign()
    if 'forest' in sys.argv:forest()
