import bpy,sys,os
from pathlib import Path
src=Path(__file__).parent
for name,length in [('Forest',144),('Radio',216),('Gate',398),('Depot',161)]:
    bpy.ops.wm.open_mainfile(filepath=str(src/(name+'-Master.blend')))
    sc=bpy.context.scene
    assert sc.frame_start==0 and sc.frame_end+1==length
    sc.frame_set(9)
    p=sc.camera.location.copy()
    sc.frame_set(length-20)
    assert (sc.camera.location-p).length>.01
    print(name,length,len(bpy.data.actions),'actions',len(sc.objects),'objects')
