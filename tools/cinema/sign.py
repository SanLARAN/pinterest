"""Finish Cycles frames from bio.py. Run py sign.py from tools/cinema."""
import subprocess
from pathlib import Path
import cv2 as cv
import numpy as np

def finish(frame):
    h,w=frame.shape[:2]
    base=frame.astype(np.float32)/255
    blue,green,red=cv.split(base)
    # Halation from the glass only, downsampled for a wide, smooth falloff.
    band=np.clip((np.arange(h)/h-.585)*18,0,1).astype('float32')[:,None]
    neon=np.dstack([.09*green,green,.96*red])*band[:,:,None]
    bright=np.clip((np.maximum(green,red)-.54)*2.65,0,1)
    warm=np.clip((red-green)*4,0,1)
    neon[:,:,2]*=.06+.94*warm
    neon[:,:,1]*=1-.97*warm
    base[:,:,1]*=1-.48*warm*band
    base[:,:,0]*=1-.31*warm*band
    hot=cv.resize(neon*bright[:,:,None],(w//4,h//4),interpolation=cv.INTER_AREA)
    glow=sum(k*cv.GaussianBlur(hot,(0,0),s*w/1600) for k,s in [(1.08,2),(.82,6),(.59,20)])
    light=cv.resize(glow,(w,h))
    return np.clip((base**1.13+(1-base)*light)*255,0,255).astype('uint8')

if __name__=='__main__':
    root=Path(__file__).resolve().parent
    output=root.parents[1]/'public'/'archon'
    files=sorted((root/'Bio').glob('????.png'))
    assert len(files)==144
    first=finish(cv.imread(str(files[0])))
    h,w=first.shape[:2]
    cv.imwrite(str(output/'bio.webp'),first,[cv.IMWRITE_WEBP_QUALITY,94])
    cmd=['ffmpeg','-loglevel','error','-y','-f','rawvideo','-vcodec','rawvideo','-pix_fmt','bgr24',
         '-s',f'{w}x{h}','-r','24','-i','-','-an','-vf','scale=out_color_matrix=bt709,format=yuv420p',
         '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','libx264','-preset','medium',
         '-threads','6','-crf','16','-g','48','-movflags','+faststart',str(output/'bio.mp4')]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as p:
        for path in files:
            p.stdin.write(finish(cv.imread(str(path))).tobytes())
    if p.returncode: raise SystemExit(p.returncode)
