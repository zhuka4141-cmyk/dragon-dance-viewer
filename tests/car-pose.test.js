import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, Sphere, Vector3 } from 'three';
import { createCarPose } from '../src/car-pose.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

function fixture() {
  const model = new Group();
  const mappings = [
    ['rear-wheel-r', 0.03, -0.07, 0.025, 0.014, 0],
    ['front-wheel-l', -0.03, 0.07, 0.025, 0.014, 0],
    ['shell', 0, 0, 0.044, 0.039, 0.01],
    ['tether', 0, 0, 0.02, 0.004, -0.037],
  ].map(([id, x, z, y, height, dy]) => {
    const object = new Mesh(new BoxGeometry(0.01, height, 0.024), new MeshBasicMaterial());
    object.position.set(x, y, z);
    model.add(object);
    return { id, object, home: object.position.clone(), travel: new Vector3(0, dy, 0) };
  });
  return { model, mappings, pose: createCarPose(model, mappings), surface: new Box3() };
}

test('assembled wheels contact the surface without changing the model scale', () => {
  const { model, mappings, pose, surface } = fixture();
  pose.set(0);
  for (const { object } of mappings.slice(0, 2)) near(surface.setFromObject(object).min.y, 0);
  near(model.scale.x, 1);
  assert.ok(surface.setFromObject(model).min.y >= -1e-6);
});

test('exploded geometry clears the surface and reassembly always restores the pose', () => {
  const { model, mappings, pose, surface } = fixture();
  pose.set(0);
  const homeY = model.position.y;
  for (let i = 0; i < 3; i++) {
    pose.set(1);
    const guide = mappings.at(-1);
    near(guide.object.position.y, guide.home.y - 0.037);
    assert.ok(surface.setFromObject(model).min.y >= 0.03 - 1e-6);
    pose.set(0);
    near(model.position.y, homeY);
    near(guide.object.position.y, guide.home.y);
  }
});

test('staggered mid-explosion poses never clip below Y=0 and keep endpoints exact', () => {
  const { model, mappings, pose, surface } = fixture();
  pose.set(0);
  const homeY = model.position.y;
  for (let i = 0; i <= 20; i++) {
    pose.set(i / 20, { stagger: true });
    assert.ok(surface.setFromObject(model).min.y >= -1e-6, `clipped at step ${i}`);
  }
  pose.set(0.5, { stagger: true });
  const shellProgress = (mappings[2].object.position.y - mappings[2].home.y) / mappings[2].travel.y;
  const tetherProgress = (mappings[3].object.position.y - mappings[3].home.y) / mappings[3].travel.y;
  assert.ok(shellProgress > tetherProgress, `shell ${shellProgress} should lead tether ${tetherProgress}`);

  pose.set(1, { stagger: true });
  near(mappings[3].object.position.y, mappings[3].home.y - 0.037);
  pose.set(0, { stagger: true });
  near(model.position.y, homeY);
  near(mappings[3].object.position.y, mappings[3].home.y);
});

test('getBoundingSphere matches Box3.setFromObject bounding sphere across poses', () => {
  const { model, pose, surface } = fixture();
  const fast = new Sphere();
  const exact = new Sphere();
  for (const [amount, stagger] of [[0, false], [0.5, true], [1, true]]) {
    pose.set(amount, { stagger });
    pose.getBoundingSphere(fast);
    surface.setFromObject(model).getBoundingSphere(exact);
    assert.ok(fast.center.distanceTo(exact.center) < 1e-5, `center mismatch at ${amount}`);
    assert.ok(Math.abs(fast.radius - exact.radius) < 1e-5, `radius mismatch at ${amount}`);
  }
});

test('getPartWorldCenter matches actual Box3 center of every part across poses', () => {
  const { mappings, pose, surface } = fixture();
  const fastCenter = new Vector3();
  const exactCenter = new Vector3();
  for (const [amount, stagger] of [[0, false], [0.5, true], [1, true]]) {
    pose.set(amount, { stagger });
    for (let i = 0; i < mappings.length; i++) {
      pose.getPartWorldCenter(i, fastCenter);
      surface.setFromObject(mappings[i].object).getCenter(exactCenter);
      assert.ok(fastCenter.distanceTo(exactCenter) < 1e-5, `part ${i} center mismatch at ${amount}`);
    }
  }
});
