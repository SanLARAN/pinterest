# Thin atmosphere and grazing light
fog=bpy.data.materials.new('November')
fog.use_nodes=True;nt=fog.node_tree;nt.nodes.clear()
out=nt.nodes.new('ShaderNodeOutputMaterial')
vol=nt.nodes.new('ShaderNodeVolumeScatter');vol.inputs[0].default_value=(.82,.881,.911,1)
vol.inputs[1].default_value=.049;vol.inputs[2].default_value=.46
nt.links.new(vol.outputs[0],out.inputs['Volume'])
box((0,11,7),(54,42,19),fog)
moon=light((4.5,17,9.3),(-1,-.77,1.21),cold,1445,3.8)
light((-8.96,9.34,6.87),(1,3,1),(.126,.378,.581),460,4)
moon2=light((1.83,13.13,3.98),(1,6,1),(.257,.675,.96),497,3.322)
shaft=light((-2.66,11.46,7.53),(1.6,1.26,.07),(.23,.591,.825),912,.53,'SPOT')
shaft.data.spot_size=.77;shaft.data.spot_blend=.67
light((-2.36,-.9,5),(0,-.8,0),(.125,.295,.496),98,3)
edge=light((3.3,9.43,4.27),(1.43,8.48,2.1),(.284,.596,.91),39,1.7)
red=light((.04,7.19,3.48),(1.42,8,2.86),(1,.026,.004),0,.8)
groundlight=light((-.73,.51,.73),(-.32,-1.62,0),(.988,.298,.061),9,.62)
