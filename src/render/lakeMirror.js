import * as THREE from 'three';
import { shared } from './sonar.js';

// The reflected eye and its right axis both flip: keep a right-handed camera
// (so face culling stays correct) and undo the horizontal flip in the water.
export function reflectEye(view, y, out) {
  out.copy(view);
  const a = out.elements;
  for (const i of [1,5,9,13]) a[i] *= -1;
  for (let i=0;i<3;i++) a[i] *= -1;
  a[13] += 2*y;
  return out;
}

const LAYER = 7;

export class LakeMirror {
  constructor() {
    this.eye = new THREE.PerspectiveCamera();
    this.eye.matrixAutoUpdate = false;
    this.eye.layers.set(LAYER);
    this.vp = new THREE.Matrix4();
    this.frustum = new THREE.Frustum();
    this.box = new THREE.Box3();
    this.oldSky = new THREE.Vector3();
    this.oldEye = new THREE.Vector3();
    this.rt = null;
  }

  update(renderer, scene, camera, sky, world, high, width, height) {
    const { uLake, uLakeView, uCam, uDawn } = shared;
    uLake.value = null;
    uLakeView.value.set(0,0,0,0);
    const lake = world.lake;
    if (!high || world.mapId !== 'forest' || !lake || uDawn.value < .05) return;
    const { x, y, z, meshR: r } = lake;
    const eye = camera.position;
    const dist = Math.hypot(eye.x-x,eye.z-z);
    if (eye.y <= y || dist > r+50) return;
    camera.updateMatrixWorld();
    this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.box.min.set(x-r,y-.2,z-r);
    this.box.max.set(x+r,y+.2,z+r);
    if (!this.frustum.setFromProjectionMatrix(this.vp).intersectsBox(this.box)) return;
    // Only the static tree line, terrain, structures and sky. Never reflect
    // hidden enemies, player hands, glow sprites or a remote player's avatar.
    if (this.source !== lake) {
      this.source = lake;
      for (const m of world.meshes) m.layers.enable(LAYER);
      sky.layers.enable(LAYER);
    }
    const scale = Math.min(.5,1024/width,768/height);
    const w = Math.max(2,Math.round(width*scale)), h = Math.max(2,Math.round(height*scale));
    if (!this.rt) this.rt = new THREE.WebGLRenderTarget(w,h,{type:THREE.HalfFloatType});
    else this.rt.setSize(w,h);
    const mirror = this.eye;
    reflectEye(camera.matrixWorld,y,mirror.matrix);
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    mirror.updateMatrixWorld(true);
    this.oldEye.copy(uCam.value);
    this.oldSky.copy(sky.position);
    const prev = renderer.getRenderTarget();
    try {
      // A negative flag means the reflected pass. It must not sample its own target.
      uLakeView.value.set(-1,y,0,0);
      uCam.value.setFromMatrixPosition(mirror.matrixWorld);
      sky.position.copy(uCam.value);
      renderer.setRenderTarget(this.rt);
      renderer.clear();
      renderer.render(scene,mirror);
    } finally {
      renderer.setRenderTarget(prev);
      sky.position.copy(this.oldSky);
      uCam.value.copy(this.oldEye);
      uLakeView.value.x = 0;
    }
    const strength = 1 - THREE.MathUtils.smoothstep(dist,r+28,r+50);
    uLakeView.value.set(strength,y,1/width,1/height);
    uLake.value = this.rt.texture;
  }
}
