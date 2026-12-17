import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
def run(name):exec(compile(open(name+'.py',encoding='utf-8-sig').read(),name+'.py','exec'),globals())
run('base')
tracks=[]
def move(o,*keys):tracks.extend((o,k) for k in keys)
move(cam,'location','rotation_euler')
move(cam.data,'lens')
move(cam.data.dof,'focus_distance','aperture_fstop')
run({'F':'respond','R':'receiver','G':'road','D':'bay'}[job[0]])
if seq[0]=='save':
    sc.frame_start=0;sc.frame_end=count-1
    for i in range(count):
        sc.frame_set(i);anim(i)
        for obj,k in tracks:obj.keyframe_insert(data_path=k,frame=i)
    sc.frame_set(32)
    sc.render.filepath="//"+job+"/"
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.region_3d.view_perspective='CAMERA'
            area.spaces.active.overlay.show_overlays=False
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(job+'.blend'),compress=True)
else:do_render()
