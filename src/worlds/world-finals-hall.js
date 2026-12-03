import * as THREE from 'three';

const floorY = -0.806;

function concreteMap() {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let state = 143193;
  for (let i = 0; i < pixels.length; i += 4) {
    state = Math.imul(state, 1664525) + 1013904223 | 0;
    const grain = 209 + (state >>> 26) * 0.55;
    pixels[i] = grain;
    pixels[i + 1] = grain;
    pixels[i + 2] = grain;
    pixels[i + 3] = 255;
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(28, 38);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function createWorldFinalsHall() {
  const hall = new THREE.Group();
  hall.name = 'Exhibition hall';
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(33, 45), new THREE.MeshStandardMaterial({
    color: 0x767d80, map: concreteMap(), roughness: 0.83,
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, floorY, 9.75);
  floor.receiveShadow = true;
  hall.add(floor);

  const unitBox = new THREE.BoxGeometry();
  const material = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
  const panel = material(0x606e76);
  const rib = material(0x445159);
  const trim = material(0x89969a);
  const stripe = material(0xcbb188);
  const step = material(0x596266);
  function box(mat, x, y, z, width, height, depth) {
    const mesh = new THREE.Mesh(unitBox, mat);
    mesh.scale.set(width, height, depth);
    mesh.position.set(x, y, z);
    hall.add(mesh);
    return mesh;
  }

  // An open-sided venue keeps wide orbit views from clipping through a roof.
  box(panel, -9.3, 1.5, 9.75, 0.18, 4.6, 34);
  box(panel, -0.65, 1.5, 26.65, 17.3, 4.6, 0.18);
  box(rib, -9.14, -0.49, 9.75, 0.15, 0.6, 33.9);
  box(rib, -0.65, -0.49, 26.5, 17.25, 0.6, 0.12);
  for (let z = -6.5; z < 27; z += 4.7) {
    box(rib, -8.97, 1.47, z, 0.4, 4.55, 0.3);
    box(trim, -9.07, 2.9, z + 2.3, 0.25, 0.05, 2.9);
  }
  for (let x = -7.5; x < 8; x += 3.6) {
    box(rib, x, 1.47, 26.36, 0.3, 4.55, 0.48);
    box(trim, x + 1.75, 2.92, 26.39, 2.15, 0.045, 0.14);
  }
  for (const x of [-1.04, 0.89]) {
    box(stripe, x, floorY + 0.001, 9.75, 0.034, 0.001, 24.85);
    for (const z of [-2.67, 22.17]) box(stripe, x, floorY + 0.001, z, 0.65, 0.001, 0.034);
  }
  for (let i = 0; i < 10; i++) {
    const z = i * 2.8 - 3.1;
    box(step, -5.3, floorY + 0.005, z, 3.6, 0.008, 0.023);
    box(step, 5.3, floorY + 0.005, z, 3.6, 0.008, 0.023);
  }
  return hall;
}
