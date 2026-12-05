import * as THREE from 'three';

export const SPA_ESTIMATED_BYTES = 132_007;

const spaConfig = {
  sky: 0xc0cfdb,
  skyTop: 0x4287c0,
  skyHorizon: 0xb9cbd6,
  skyGround: 0x515b52,
  hemiSky: 0xc5dcff,
  hemiGround: 0x726e49,
  clouds: 0.88,
  fog: [11, 85],
  sunlight: 0xffddb4,
  light: [-6.6, 4.5, 4.7],
  sunlightStrength: 2.65,
  ambientStrength: 0.83,
  rimStrength: 0.25,
  exposure: 1.0,
  shadowDistance: 3.7,
  closeElevation: 0.08,
  roamBounds: { minX: -52, maxX: 62, minZ: -82, maxZ: 34 },
  overview: {
    eye: [46, 42, 18],
    target: [8.8, -0.4, -30.0],
    fov: 44,
    portraitEye: [56, 56, 26],
    maxDistance: 165,
  },
};


export async function loadSpaWorld(onProgress, { highDetail = false } = {}) {
  const [{ createSpaCircuit }, data] = await Promise.all([
    import('./worlds/spa-circuit.js'),
    new THREE.FileLoader().setResponseType('json').loadAsync('./assets/spa-circuit.json', onProgress),
  ]);
  const result = createSpaCircuit(data, { highDetail });
  result.group.updateMatrixWorld(true);
  const occluders = [];
  result.group.traverse((node) => {
    node.matrixAutoUpdate = false;
    node.matrixWorldAutoUpdate = false;
    if (node.userData.cameraOccluder && !node.parent?.userData.cameraOccluder) occluders.push(node);
  });
  return { ...result, config: spaConfig, occluders };
}
