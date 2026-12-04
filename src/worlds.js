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
    night: {
      sky: 0x0b0d16,
      skyTop: 0x05070f,
      skyHorizon: 0x2a1c22,
      skyGround: 0x0b0a0c,
      hemiSky: 0x2a3550,
      hemiGround: 0x1a1410,
      sunlight: 0x9fb4ff,
      light: [-2.2, 4.6, 1.6],
      fog: [2.5, 12],
      clouds: 0,
      hemiIntensity: 0.14,
      sunIntensity: 0.35,
      rimIntensity: 0.18,
      exposure: 1.3,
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
    sky: 0xa9c4dc,
    skyTop: 0x3b72b4,
    skyHorizon: 0xcbe0f0,
    skyGround: 0x435648,
    hemiSky: 0xc8e4ff,
    hemiGround: 0x4b5c42,
    clouds: 0.52,
    fog: [110, 290],
    sunlight: 0xfff3dc,
    light: [-3.4, 6.8, 3.0],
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
            createFestival: result.createFestival ?? null,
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
