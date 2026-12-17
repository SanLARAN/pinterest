// Three matched Cycles renders of the same ribbed glass, at different lamp powers.
// Only the two HUSH buttons use this shader. The flat image underneath also works
// if WebGL is turned off. There is no render loop while the lens is at rest.
const vertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 p=vec2((gl_VertexID << 1)&2,gl_VertexID&2);
  uv=vec2(p.x,1.-p.y);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D cold, warm, hot;
uniform float temperature;
uniform vec2 pointer;
in vec2 uv;
out vec4 outColor;
void main(){
  vec4 a=texture(cold,uv), b=texture(warm,uv), c=texture(hot,uv);
  vec2 p=2.*uv-1.;
  float r=dot(p,p*vec2(.86,1.14));
  float core=exp(-2.2*r);
  // The filament lights before the outer rows of prisms.
  float t=clamp(temperature*(1.+.5*core)-.16*r*(1.-temperature),0.,1.);
  float heat=t*t*(3.-2.*t);
  vec3 color=mix(a.rgb,b.rgb,smoothstep(0.,.48,heat));
  color=mix(color,c.rgb,smoothstep(.33,1.,heat));
  float glass=(1.-smoothstep(.85,.935,abs(p.x)))*(1.-smoothstep(.67,.815,abs(p.y)));
  vec3 bloom=vec3(.075,.81,.24)*(.19+.26*core)*glass*heat;
  vec3 ignite=vec3(.68,.24,.048)*core*heat*(1.-heat);
  color+=(1.-color)*(bloom+ignite);
  // A soft strip light glances across the raised facets as the cursor moves.
  float d=p.x+.13*p.y-.76*pointer.x+.07*pointer.y;
  color+=vec3(.78,.97,1.)*exp(-20.*d*d)*(.024+a.g*.19)*temperature;
  outColor=vec4(color,a.a);
}`;

let assets;
function loadLenses() {
  return assets ??= Promise.all(['0000','0006','0024'].map(async id=>{
    const img=new Image();
    img.src='./archon/lens-'+id+'.webp';
    await img.decode();
    return img;
  }));
}

function createRenderer(canvas,images) {
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:false,depth:false});
  if (!gl) return null;
  const program=gl.createProgram();
  for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const uniform=name=>gl.getUniformLocation(program,name);
  const heat=uniform('temperature'), cursor=uniform('pointer');
  images.forEach((image,i)=>{
    gl.activeTexture(gl.TEXTURE0+i);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(uniform(['cold','warm','hot'][i]),i);
  });
  return (value,x,y)=>{
    gl.uniform1f(heat,value);
    gl.uniform2f(cursor,x,y);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
}

export function mountLamp(button) {
  const canvas=button.querySelector('canvas');
  let draw, frame, last, target=0, heat=0, px=0, py=0, x=0, y=0;
  function paint(now) {
    frame=0;
    const dt=Math.max(.001,Math.min(.075,(now-last)*.001));
    last=now;
    const still=document.documentElement.classList.contains('still');
    const damp=(a,b,tau)=>still || Math.abs(b-a)<.002 ? b : a+(b-a)*(-Math.expm1(-dt/tau));
    heat=damp(heat,target,target ? .165 : .25);
    x=damp(x,px,.056);y=damp(y,py,.056);
    if (draw) {
      draw(heat,x,y);
      button.style.setProperty('--heat',heat.toFixed(4));
    }
    if (heat!==target || x!==px || y!==py) frame=requestAnimationFrame(paint);
  }
  function update(e) {
    target=Number(!button.disabled && button.matches(':hover, :focus-visible, :active') && !document.hidden);
    if (target && e?.pointerType) {
      const r=button.getBoundingClientRect();
      px=(e.clientX-r.left)*2/r.width-1;
      py=(e.clientY-r.top)*2/r.height-1;
    } else px=py=0;
    if (frame || !draw) return;
    last=performance.now()-16;
    frame=requestAnimationFrame(paint);
  }
  for(const name of ['pointerenter','pointermove','pointerleave','focus','blur','pointerdown','pointerup']) {
    button.addEventListener(name,update);
  }
  document.addEventListener('visibilitychange',update);
  new MutationObserver(()=>update()).observe(button,{attributeFilter:['disabled']});
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    draw=null;
    button.classList.remove('lit-gl');
    button.style.removeProperty('--heat');
  });
  async function init() {
    try {
      draw=createRenderer(canvas,await loadLenses());
      if (draw) { draw(heat,0,0); button.classList.add('lit-gl'); update(); }
    } catch { /* use the two-image CSS transition */ }
  }
  canvas.addEventListener('webglcontextrestored',init);
  if (button.closest('dialog')) {
    // Defer this context until the HUSH page in the store is shown.
    const watch=new IntersectionObserver(rows=>{
      if (rows.some(row=>row.isIntersecting)) { watch.disconnect(); void init(); }
    });
    watch.observe(button);
  } else void init();
}
