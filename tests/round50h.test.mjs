import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Game } from '../src/game/game.js';
import { Menus } from '../src/ui/menus.js';
import { getLang, setLang, t } from '../src/core/i18n.js';
import { MeshBuilder } from '../src/world/builder.js';
import { dinghy, spruce, generatorTrim } from '../src/world/forestry.js';
import { surfacePrint, surfaceUniforms } from '../src/render/surfaces.js';
import { LakeMirror, reflectEye } from '../src/render/lakeMirror.js';
import { Post } from '../src/render/post.js';
import { shared } from '../src/render/sonar.js';

test('the material print repeats and survives minification with the same four masks on every load', () => {
  const t = surfacePrint();
  assert.equal(t.wrapS, THREE.RepeatWrapping);
  assert.equal(t.wrapT, THREE.RepeatWrapping);
  assert.ok(t.generateMipmaps);
  assert.equal(t.minFilter, THREE.LinearMipmapLinearFilter);
  const { data, width, height } = t.image;
  assert.equal(data.length, width * height * 4);
  assert.deepEqual(data, surfaceUniforms.uPrint.value.image.data);
  for (let k = 0; k < 4; k++) {
    const channel = data.filter((_, i) => i % 4 === k);
    assert.ok(new Set(channel).size > 100, 'a real range of values in mask ' + k);
  }
});

for (const [name, build] of [
  ['spruce', b => spruce(b, 2.5, 5, 2.2, .5)],
  ['boat', dinghy],
  ['generator', b => generatorTrim(b, b.place.bind(b))],
]) test(name + ' detail has finite triangles with non-zero area', () => {
  const b = new MeshBuilder();
  build(b);
  assert.ok(b.count > 90);
  assert.equal(b.count % 3, 0);
  const tri = new THREE.Triangle();
  for (let i = 0; i < b.count * 3; i += 9) {
    tri.a.fromArray(b.pos, i);
    tri.b.fromArray(b.pos, i+3);
    tri.c.fromArray(b.pos, i+6);
    const area = tri.getArea();
    assert.ok(Number.isFinite(area) && area > 1e-10, 'triangle ' + i/9);
  }
});

test('the lake eye stays right handed and flips back to the original pose, even with roll', () => {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(.1, -.4, .3)).setPosition(5, 3, 1);
  const other = reflectEye(m, -2, new THREE.Matrix4());
  assert.equal(other.elements[13], -7);
  assert.ok(Math.abs(other.determinant()-1) < 1e-6);
  assert.ok(m.equals(reflectEye(other, -2, new THREE.Matrix4())));
});

test('only daylight on a visible lake at high quality needs a pass, and the pass cannot reveal actors', () => {
  const lake = new LakeMirror(), camera = new THREE.PerspectiveCamera(60, 2, .1, 200);
  const sky = new THREE.Object3D(), tree = new THREE.Object3D(), player = new THREE.Object3D();
  const world = { mapId:'forest', lake:{ x:0, z:-30, y:0, meshR:10 }, meshes:[tree] };
  const prev = shared.uDawn.value, eye = shared.uCam.value.clone();
  let draws = 0, target = 'scene';
  const renderer = {
    setRenderTarget(t) { target = t; }, getRenderTarget() { return target; }, clear() {},
    render(_, c) {
      draws++;
      assert.equal(shared.uLake.value, null);
      assert.ok(c.layers.test(sky.layers) && c.layers.test(tree.layers));
      assert.ok(!c.layers.test(player.layers));
      assert.equal(c.matrixWorld.elements[13], -2);
    },
  };
  const draw = (high = true) => lake.update(renderer, {}, camera, sky, world, high, 3840, 2160);
  try {
    camera.position.y = 2;
    shared.uDawn.value = 0;
    draw();
    shared.uDawn.value = 1;
    draw(false);
    camera.rotation.y = Math.PI;
    draw();
    camera.rotation.y = 0;
    camera.position.z = 100;
    draw();
    assert.equal(lake.rt, null);
    camera.position.z = 0;
    draw();
    assert.equal(draws, 1);
    assert.equal(lake.rt.width, 1024);
    assert.equal(shared.uLake.value, lake.rt.texture);
    renderer.render = () => { throw Error('interrupted'); };
    assert.throws(() => draw(), /interrupted/);
    assert.equal(target, 'scene');
    assert.ok(eye.equals(shared.uCam.value) && sky.position.length() === 0);
    assert.equal(shared.uLake.value, null);
    assert.equal(shared.uLakeView.value.x, 0);
  } finally {
    shared.uDawn.value = prev;
    lake.rt?.dispose();
  }
});

test('a dark or unshadowed source leaves no light in the night fog', () => {
  const p = new Post({}), eye = new THREE.Vector3();
  const l = shared.uLamp.value[0], s = shared.uShL.value[0];
  const prev = [l.clone(), s.clone()];
  try {
    l.set(0, 1, 0, 1);
    s.set(0, 1, 0, 0);
    assert.equal(p._nightLights(eye), false);
    s.w = 8;
    assert.equal(p._nightLights(eye), true);
    assert.equal(p._nightLights(new THREE.Vector3(0, 1, 80)), false);
    l.w = 0;
    assert.equal(p._nightLights(eye), false);
    assert.equal(p.rays.uniforms.uSource.value[1].w, 0);
  } finally {
    l.copy(prev[0]);
    s.copy(prev[1]);
  }
});

test('caught in the cabinet in solo play opens the loss screen after the cut', () => {
  let result;
  const game = {
    deathT: 1.65, player: {}, fx: { trauma:0, red:0, glitch:0 },
    audio: { setAmbience() {} }, onEnd(report) { result = report; },
  };
  Game.prototype._dyingShkaf.call(game, .1);
  assert.equal(result, undefined);
  Game.prototype._dyingShkaf.call(game, .1);
  assert.equal(game.state, 'over');
  assert.deepEqual(result, { won:false, cause:'shkaf' });
});

test('the getaway shows a translated shift report both in the driver’s seat and carried out hurt', (ctx) => {
  const lang = getLang(), elements = new Map();
  const document = { documentElement: {}, getElementById(id) {
    if (!elements.has(id)) elements.set(id, { style:{}, classList:{ toggle() {} } });
    return elements.get(id);
  } };
  const previous = globalThis.document;
  globalThis.document = document;
  ctx.after(() => {
    setLang(lang);
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const stats = { time:190, score:25000, loudest:.4, gens:5, carParts:4, shards:0, close:1, escapes:1 };
  for (const locale of ['ru', 'en']) for (const alive of [true, false]) {
    setLang(locale);
    const result = { won:true, escaped:true, map:'forest', alive, coop:!alive };
    Menus.prototype.showOver.call({ renderScores() {} }, result, stats, 0, []);
    assert.equal(elements.get('overTitle').textContent, t('escTitle'));
    assert.equal(elements.get('overSub').textContent, t(alive ? 'escSub' : 'escSubHurt'));
    assert.match(elements.get('overStats').innerHTML, /4\/4/);
  }
});
