import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { HuntMorph } from '../src/game/huntMorph.js';
import { Talons } from '../src/game/talons.js';
import { buildRig } from '../src/game/monsters.js';
import { FORMS, HUNT } from '../src/game/hunt.js';
import { AudioEngine } from '../src/audio/audio.js';

function setup() {
  const calls = [], stops = [];
  const g = {
    time:0, baseSeed:1701, scene:new T.Scene(),
    world:{
      terrain:{height:(x,z) => .08*x-.12*z},
      water:{level:.68, depth:x => x>.2 ? .5 : 0},
      walkHeight:(x,z) => z>.6 ? 1.1 : null,
    },
    player:{x:0,z:0,eyeCur:2.08},
    audio:{morph(...args) { calls.push(args); return () => stops.push(args); }},
  };
  const a = {id:'m',x:0,z:0,yaw:0,form:1,speed:0,bite:0,stun:0,work:0};
  return {g,a,morph:new HuntMorph(g),calls,stops};
}

test('morph lands on dry land below lake level, open water and raised decks', () => {
  const {g,a,morph,calls} = setup();
  const old = buildRig(FORMS[0]), next = buildRig(FORMS[1]);
  morph.change(a,0,0,null,old);
  assert.deepEqual(calls,[[0,0,0,0,1,false]]);
  assert.equal(morph.pose(a,next),true);
  const object = g.scene.children[0];
  const {position, landing, destination} = object.geometry.attributes;
  assert.ok(position.count > 4000);
  assert.ok(position.array.every(Number.isFinite));
  assert.ok(destination.array.every(Number.isFinite));
  const surfaces = new Set();
  for (let i=0; i<landing.count; i++) {
    const x=landing.getX(i), y=landing.getY(i), z=landing.getZ(i);
    const surface = z>.6 ? 'deck' : x>.2 ? 'lake' : 'ground';
    surfaces.add(surface);
    const h = surface==='deck' ? 1.1 : surface==='lake' ? .68 : .08*x-.12*z;
    assert.ok(y>h && y<h+.054);
  }
  assert.equal(surfaces.size,3);
  const initial = position.array.slice(), into = destination.array.slice();
  old.root.position.y = -4;
  next.root.position.y = 2;
  g.time = 1.39;
  morph.update();
  morph.pose(a,next);
  assert.deepEqual(position.array,initial);
  for (let j=1; j<into.length; j+=3) assert.ok(Math.abs(destination.array[j]-into[j]-2)<1e-5);
  assert.equal(object.material.uniforms.age.value,1.39);
  g.time = HUNT.morph;
  morph.update();
  assert.equal(morph.pose(a,next),false);
  assert.equal(g.scene.children.length,0);
});

test('first-person particles replace both sets of talons and hand the view back to the new form', () => {
  const {g,a,morph,calls} = setup();
  const hands = new Talons(g,morph);
  const camera = new T.PerspectiveCamera(68,16/9,.03,140);
  camera.position.y = 2.08;
  a.form = 0;
  hands.place(camera,a,0,0);
  for (const [from,to] of [[0,1],[1,2],[2,0]]) {
    a.form = to;
    const h = [.82,1.93,2.08][from], start = g.time;
    morph.change(a,from,0,hands);
    assert.deepEqual(calls.at(-1),[0,0,0,from,to,true]);
    assert.equal(morph.eye(a,h),g.player.eyeCur);
    hands.place(camera,a,start,0);
    assert.equal(hands.root.visible,false);
    g.time = start+.84;
    morph.update();
    assert.ok(Math.abs(morph.eye(a,h)-.37)<1e-6);
    camera.position.y = g.player.eyeCur = h;
    g.time = start+1.6;
    morph.update();
    hands.place(camera,a,g.time,0);
    const geo = g.scene.children.find(m => m.isPoints).geometry;
    assert.ok(geo.attributes.destination.array.every(Number.isFinite));
    assert.ok(geo.attributes.destination.getZ(0)<0);
    g.time = start+HUNT.morph+.01;
    morph.update();
    hands.place(camera,a,g.time,0);
    assert.equal(hands.root.visible,true);
    assert.equal(morph.eye(a,h),h);
  }
  hands.dispose();
  morph.dispose();
  assert.equal(g.scene.children.length,0);
});

test('distant morphs are culled, two simultaneous changes and an early exit release everything', () => {
  const {g,a,morph,calls,stops} = setup();
  assert.equal(new AudioEngine().morph(0,0,0,0,1,true),null);
  morph.change({...a,x:44},0,0);
  assert.equal(calls.length,0);
  morph.change({...a,morph:HUNT.morph-.16},0,0);
  morph.change({...a,id:'other',form:2,x:3},1,0);
  assert.equal(g.scene.children.length,2);
  assert.ok(Math.abs(g.scene.children[0].material.uniforms.age.value-.16)<1e-5);
  let released = 0;
  for (const mesh of g.scene.children) {
    mesh.geometry.addEventListener('dispose', () => released++);
    mesh.material.addEventListener('dispose', () => released++);
  }
  morph.dispose();
  morph.dispose();
  assert.equal(stops.length,2);
  assert.equal(released,4);
  assert.equal(g.scene.children.length,0);
});
