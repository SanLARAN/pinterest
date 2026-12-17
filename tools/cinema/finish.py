"""Assemble the three original Blender camera negatives at their native scope aspect."""
import cv2,numpy as np,subprocess as sp,sys,os
from pathlib import Path
os.chdir(os.path.dirname(os.path.abspath(__file__)))
cv2.setNumThreads(3)
clips={
    'depot':[('Depot',0,161)],
    'signal':[('Gate',0,120),('Radio',0,120),('Forest',0,144)],
    'reply':[('Gate',120,398),('Radio',120,216)]}
still={'signal':[34,91,144,211,247,316,348],'reply':[16,82,189,239,330],'depot':[12,51,106]}
def grade(file):
    frames=[Path('%s/%04d.png'%(d,k)) for d,a,b in clips[file] for k in range(a,b)]
    for f in frames:
        if not f.exists():raise FileNotFoundError(f)
    h,w=cv2.imread(str(frames[0])).shape[:2]
    rng=np.random.default_rng(814)
    x,y=np.meshgrid(np.linspace(-1,1,w,dtype=np.float32),np.linspace(-1,1,h,dtype=np.float32))
    vignette=1-.108*x*x-.083*y*y-.115*x*x*y*y
    cmd=['ffmpeg','-loglevel','error','-y','-f','rawvideo','-s',f'{w}x{h}','-pix_fmt','bgr24','-framerate','24','-i','-']
    if file!='depot':cmd+=['-i',file+'.wav','-c:a','aac','-b:a','192k']
    cmd+=['-vf','scale=out_range=tv:out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','libx264','-preset','medium','-profile:v','high','-level','4.0','-crf','16','-g','24','-threads','6','-movflags','+faststart',file+'.mp4']
    video=sp.Popen(cmd,stdin=sp.PIPE)
    grain=rng.normal(0,.84,(h,w)).astype(np.float32)
    for i,f in enumerate(frames):
        bgr=cv2.imread(str(f)).astype(np.float32)
        # Diffuse highlights in two scales; leave the blacks intact.
        low=cv2.resize(bgr,(w//4,h//4),interpolation=cv2.INTER_AREA)
        peaks=np.maximum(low-151,0.)
        glow=cv2.GaussianBlur(peaks,(0,0),3)*.153+cv2.GaussianBlur(peaks,(0,0),16)*.264
        c=bgr*1.065-5.0+cv2.resize(glow,(w,h),interpolation=cv2.INTER_LINEAR)
        c+=.16*(bgr-cv2.GaussianBlur(bgr,(0,0),1.2))
        shade=1.
        if f.parent.name=='Forest':
            shade=.96-.195*np.clip((i-276)/45,0,1)
        if f.parent.name in ['Gate','Gsign'] and file=='signal':shade=.895
        c*=shade*vignette[:,:,None]
        c+=np.roll(grain,(i*17,i*19),axis=(0,1))[:,:,None]
        alpha=max(0,min(i/(7 if file=='depot' else 12),1,(len(frames)-1-i)/(17 if file!='reply' else 9)))
        c*=alpha*alpha*(3-2*alpha)
        out=np.clip(c,0,255).astype(np.uint8)
        if i in still[file]:cv2.imwrite(file+'-%03d.jpg'%i,out,[int(cv2.IMWRITE_JPEG_QUALITY),97])
        video.stdin.write(out.tobytes())
    video.stdin.close()
    if video.wait():raise RuntimeError('ffmpeg')
    print(file,w,h,len(frames),'frames;',Path(file+'.mp4').stat().st_size,flush=True)
for f in sys.argv[1:]:grade(f)
