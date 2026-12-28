import * as THREE from 'three';
import { applyFacetBrightness } from './helpers.js';

function islandRadialScale(theta) {
  return (
    1.0 +
    0.036 * Math.sin(3 * theta + 0.4) +
    0.026 * Math.cos(5 * theta - 0.9) +
    0.018 * Math.sin(2 * theta + 1.2)
  );
}

// Radius 8, flat top at y = 0, tapered brown rock
export function createIsland() {
  const group = new THREE.Group();
  group.name = 'Island';

  const sides = 10;
  const grassThickness = 0.56;
  const rockHeight = 5.2;

  const grassRaw = new THREE.CylinderGeometry(8.0, 7.62, grassThickness, sides, 1);
  grassRaw.translate(0, -grassThickness / 2, 0);
  const gPos = grassRaw.attributes.position;
  for (let i = 0; i < gPos.count; i++) {
    const x = gPos.getX(i);
    const z = gPos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.001) {
      const theta = Math.atan2(z, x);
      const scale = islandRadialScale(theta);
      gPos.setX(i, x * scale);
      gPos.setZ(i, z * scale);
    }
  }
  const grassGeo = applyFacetBrightness(grassRaw, 0.90, 1.07, 1.3);
  grassRaw.dispose();

  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x7cb852,
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0.0,
  });
  const grassMesh = new THREE.Mesh(grassGeo, grassMat);
  grassMesh.receiveShadow = true;
  grassMesh.castShadow = true;
  group.add(grassMesh);

  const rockRaw = new THREE.CylinderGeometry(7.6, 0.08, rockHeight, sides, 4);
  rockRaw.translate(0, -grassThickness + 0.03 - rockHeight / 2, 0);
  const rPos = rockRaw.attributes.position;
  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i);
    const y = rPos.getY(i);
    const z = rPos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.12) {
      const theta = Math.atan2(z, x);
      const depthT = THREE.MathUtils.clamp((-y - grassThickness) / rockHeight, 0, 1);
      const baseScale = islandRadialScale(theta);
      const tierNoise =
        depthT > 0.05 && depthT < 0.95
          ? 1.0 +
            0.10 * Math.sin(4 * theta + depthT * 7.5) +
            0.08 * Math.cos(3 * theta - depthT * 5.2)
          : 1.0;
      const profileBulge = 1.0 + Math.sin(depthT * Math.PI) * 0.12;
      const finalScale = baseScale * tierNoise * profileBulge;
      rPos.setX(i, x * finalScale);
      rPos.setZ(i, z * finalScale);

      if (depthT > 0.06 && depthT < 0.92) {
        rPos.setY(i, y + 0.22 * Math.sin(5 * theta + depthT * 9.0));
      }
    }
  }
  const rockGeo = applyFacetBrightness(rockRaw, 0.72, 1.16, 4.7);
  rockRaw.dispose();

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x7e5438,
    vertexColors: true,
    flatShading: true,
    roughness: 0.96,
    metalness: 0.02,
  });
  const rockMesh = new THREE.Mesh(rockGeo, rockMat);
  rockMesh.receiveShadow = true;
  rockMesh.castShadow = true;
  group.add(rockMesh);

  group.userData = { grassMat, rockMat };
  return group;
}
