import * as THREE from 'three';
import { mat, enableShadows } from './helpers.js';

function createBranchSegment(start, end, rBottom, rTop, material) {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rTop, rBottom, len, 6);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(start).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

// Total height 2.0, trunk + 3 branches + 3 leaf clusters
export function createTree() {
  const group = new THREE.Group();
  group.name = 'Tree';

  const trunkMat = mat(0x734f36, { roughness: 0.94 });

  const root = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.24, 0.16, 6), trunkMat);
  root.position.y = 0.08;
  group.add(root);

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.13, 1.08, 6), trunkMat);
  trunk.position.y = 0.66;
  group.add(trunk);

  const clusterSpecs = [
    { pos: new THREE.Vector3(0.0, 1.54, -0.09), r: 0.46, anchorY: 0.96, color: 0x529944, dryColor: 0x8d823f },
    { pos: new THREE.Vector3(-0.41, 1.15, 0.24), r: 0.36, anchorY: 0.72, color: 0x4b8f3f, dryColor: 0x877b3d },
    { pos: new THREE.Vector3(0.41, 1.17, 0.22), r: 0.35, anchorY: 0.74, color: 0x58a248, dryColor: 0x908441 },
  ];

  const leaves = [];
  for (const spec of clusterSpecs) {
    const start = new THREE.Vector3(0, spec.anchorY, 0);
    const branchEnd = spec.pos.clone().lerp(start, 0.12);
    const branch = createBranchSegment(start, branchEnd, 0.062, 0.036, trunkMat);
    group.add(branch);

    const leafMat = mat(spec.color, { roughness: 0.9 });
    const leafMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(spec.r, 1), leafMat);
    leafMesh.position.copy(spec.pos);
    group.add(leafMesh);

    leaves.push({
      mesh: leafMesh,
      mat: leafMat,
      healthyColor: new THREE.Color(spec.color),
      dryColor: new THREE.Color(spec.dryColor),
    });
  }

  enableShadows(group, true, true);
  group.userData = {
    trunkMat,
    trunkHealthyColor: new THREE.Color(0x734f36),
    trunkDryColor: new THREE.Color(0x695747),
    leaves,
  };
  return group;
}
