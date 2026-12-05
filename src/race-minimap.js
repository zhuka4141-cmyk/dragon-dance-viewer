const MAP_SIZE = 160;
const PADDING = 14;

export function buildMinimap(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const { x, z } of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const scale = (MAP_SIZE - PADDING * 2) / Math.max(maxX - minX, maxZ - minZ);
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

  function project(x, z) {
    return [MAP_SIZE / 2 - (x - centerX) * scale, MAP_SIZE / 2 - (z - centerZ) * scale];
  }

  const route = points.map(({ x, z }, index) => {
    const [mapX, mapY] = project(x, z);
    return `${index ? 'L' : 'M'}${mapX.toFixed(2)} ${mapY.toFixed(2)}`;
  }).join(' ') + ' Z';
  const start = points[0];
  const [startX, startY] = project(start.x, start.z);
  const startLine = `M${startX - start.tz * 4} ${startY + start.tx * 4} L${startX + start.tz * 4} ${startY - start.tx * 4}`;
  return { route, startLine, project };
}

export function mountMinimap(element, points) {
  const { route, startLine, project } = buildMinimap(points);
  element.querySelector('#map-route-outline').setAttribute('d', route);
  element.querySelector('#map-route').setAttribute('d', route);
  element.querySelector('#map-start').setAttribute('d', startLine);
  function createMarker(id) {
    const marker = element.querySelector(id);
    let previous;
    return (pose) => {
      const [mapX, mapY] = pose ? project(pose.x, pose.z) : [0, 0];
      const rotation = pose ? -pose.yaw * 180 / Math.PI : 0;
      const transform = pose ? `translate(${mapX.toFixed(2)} ${mapY.toFixed(2)}) rotate(${rotation.toFixed(1)})` : null;
      if (transform === previous) return;
      if (transform) marker.setAttribute('transform', transform);
      if (!previous || !transform) marker.setAttribute('visibility', transform ? 'visible' : 'hidden');
      previous = transform;
    };
  }
  const car = createMarker('#map-car');
  const rival = createMarker('#map-rival');
  return (state) => {
    car(state);
    rival(state.rival);
  };
}
