import * as THREE from 'three';

const worlds = {
  'tai-hang': {
    load: () => import('./worlds/tai-hang.js').then(({ createTaiHang }) => createTaiHang()),
    sky: 0xb9cbd4,
    skyTop: 0x628eb5,
    skyHorizon: 0xd4dfe6,
    skyGround: 0x525d64,
    hemiSky: 0xd8ecff,
    hemiGround: 0x6e5f4f,
    clouds: 0.36,
    fog: [4.0, 14.5],
    sunlight: 0xfff0d7,
    light: [2.4, 4.8, 2.2],
    closeDirection: [0.16, 0.25, 0.95],
    roamBounds: { minX: -4, maxX: 3.6, minZ: -5.6, maxZ: 2.8 },
    overview: {
      eye: [5.5, 4.2, 6.5],
      target: [-0.2, 0, -1.6],
      fov: 50,
      portraitEye: [4, 7, 9],
      maxDistance: 18,
    },
  },
  spa: {
    estimatedBytes: 132_007,
    load: async (_loader, onProgress) => {
      const fileLoader = new THREE.FileLoader().setResponseType('json');
      const data = await fileLoader.loadAsync('./assets/spa-circuit.json', onProgress);
      const { createSpaCircuit } = await import('./worlds/spa-circuit.js');
      return createSpaCircuit(data);
    },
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
    landscapeSky: true,
    closeElevation: 0.08,
    roamBounds: { minX: -52, maxX: 62, minZ: -82, maxZ: 34 },
    overview: {
      eye: [46, 42, 18],
      target: [8.8, -0.4, -30.0],
      fov: 44,
      portraitEye: [56, 56, 26],
      maxDistance: 165,
    },
  },
};

export function createWorldLoader(loader) {
  const cache = new Map();
  return function loadWorld(id, onProgress) {
    const config = worlds[id];
    if (!config) return Promise.reject(new Error(`Unknown scene: ${id}`));
    if (!cache.has(id)) {
      const pending = config
        .load(loader, onProgress)
        .then((result) => {
          const group = result.group ?? result;
          group.updateMatrixWorld(true);
          const occluders = [];
          group.traverse((node) => {
            if (node.userData.cameraOccluder && !node.parent?.userData.cameraOccluder) occluders.push(node);
          });
          return {
            config,
            group,
            occluders,
            track: result.track ?? null,
            startGantry: result.startGantry ?? null,
            legendGroup: result.legendGroup ?? null,
            drive: result.drive ?? null,
            colliders: result.colliders ?? null,
          };
        })
        .catch((error) => {
          cache.delete(id);
          throw error;
        });
      cache.set(id, pending);
    }
    return cache.get(id);
  };
}

export function getWorldEstimatedBytes(id) {
  return worlds[id]?.estimatedBytes ?? 0;
}
