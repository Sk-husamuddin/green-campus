import * as THREE from 'three';
import { mat, enableShadows } from './helpers.js';

// Radius 1.3, height 2.4, front (+Z) outlet pipe
export function createTank() {
  const group = new THREE.Group();
  group.name = 'WaterTank';

  const bodyMat = mat(0x95abc1, { roughness: 0.62, metalness: 0.18 });
  const ribMat = mat(0x788ea4, { roughness: 0.56, metalness: 0.22 });
  const legMat = mat(0x6c7f92, { roughness: 0.68, metalness: 0.2 });
  const pipeMat = mat(0x76899d, { roughness: 0.55, metalness: 0.25 });

  const segments = 12;
  const bodyOuterR = 1.22;
  const bodyInnerR = 1.08;
  const totalHeight = 2.4;

  const profile = [
    new THREE.Vector2(0.001, 0.34),
    new THREE.Vector2(1.06, 0.50),
    new THREE.Vector2(bodyOuterR, 0.50),
    new THREE.Vector2(bodyOuterR, totalHeight),
    new THREE.Vector2(bodyInnerR, totalHeight),
    new THREE.Vector2(bodyInnerR, 0.55),
    new THREE.Vector2(0.001, 0.55),
  ];
  const shellGeo = new THREE.LatheGeometry(profile, segments);
  shellGeo.rotateY(Math.PI / segments);
  const shell = new THREE.Mesh(shellGeo, bodyMat);
  group.add(shell);

  const ribHeights = [0.54, 1.12, 1.72, 2.35];
  for (const ry of ribHeights) {
    const rProfile = [
      new THREE.Vector2(bodyOuterR - 0.02, -0.048),
      new THREE.Vector2(1.30, -0.048),
      new THREE.Vector2(1.30, 0.048),
      new THREE.Vector2(bodyOuterR - 0.02, 0.048),
    ];
    const ringGeo = new THREE.LatheGeometry(rProfile, segments);
    ringGeo.rotateY(Math.PI / segments);
    const ring = new THREE.Mesh(ringGeo, ribMat);
    ring.position.y = ry;
    group.add(ring);
  }

  const legShape = new THREE.Shape();
  legShape.moveTo(0.86, 0.58);
  legShape.lineTo(1.06, 0.58);
  legShape.lineTo(1.16, 0.0);
  legShape.lineTo(0.96, 0.0);
  legShape.closePath();

  const legGeo = new THREE.ExtrudeGeometry(legShape, {
    depth: 0.18,
    bevelEnabled: false,
  });
  legGeo.translate(0, 0, -0.09);

  const legAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  for (const angle of legAngles) {
    const leg = new THREE.Mesh(legGeo, legMat);
    leg.rotation.y = angle;
    group.add(leg);
  }

  const wallFlange = new THREE.Mesh(
    new THREE.CylinderGeometry(0.145, 0.145, 0.08, 8),
    ribMat
  );
  wallFlange.rotation.x = Math.PI / 2;
  wallFlange.position.set(0, 0.80, 1.22);
  group.add(wallFlange);

  const horizStub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.088, 0.088, 0.36, 8),
    pipeMat
  );
  horizStub.rotation.x = Math.PI / 2;
  horizStub.position.set(0, 0.80, 1.30);
  group.add(horizStub);

  const elbowGeo = new THREE.TorusGeometry(0.16, 0.088, 6, 8, Math.PI / 2);
  elbowGeo.rotateY(-Math.PI / 2);
  const elbow = new THREE.Mesh(elbowGeo, pipeMat);
  elbow.position.set(0, 0.64, 1.48);
  group.add(elbow);

  const downPipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.088, 0.088, 0.26, 8),
    pipeMat
  );
  downPipe.position.set(0, 0.51, 1.64);
  group.add(downPipe);

  const nozzleFlange = new THREE.Mesh(
    new THREE.CylinderGeometry(0.125, 0.125, 0.055, 8),
    ribMat
  );
  nozzleFlange.position.set(0, 0.38, 1.64);
  group.add(nozzleFlange);

  const floorY = 0.56;
  const healthyWaterH = 1.66;
  const dryWaterH = 0.08;
  const waterGeo = new THREE.CylinderGeometry(1.06, 1.06, 1.0, segments);
  waterGeo.translate(0, 0.5, 0);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2d98ee,
    flatShading: true,
    roughness: 0.24,
    metalness: 0.08,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = floorY;
  waterMesh.scale.y = healthyWaterH;
  group.add(waterMesh);

  const streamGeo = new THREE.CylinderGeometry(0.05, 0.075, 0.36, 7);
  streamGeo.translate(0, -0.18, 0);
  const streamMat = new THREE.MeshStandardMaterial({
    color: 0x4fb4f5,
    flatShading: true,
    roughness: 0.2,
    transparent: true,
    opacity: 0.9,
  });
  const streamMesh = new THREE.Mesh(streamGeo, streamMat);
  streamMesh.position.set(0, 0.37, 1.64);
  group.add(streamMesh);

  const puddleGeo = new THREE.CylinderGeometry(0.36, 0.42, 0.024, 9);
  const puddleMat = new THREE.MeshStandardMaterial({
    color: 0x3ea6f0,
    flatShading: true,
    roughness: 0.22,
    transparent: true,
    opacity: 0.92,
  });
  const puddleMesh = new THREE.Mesh(puddleGeo, puddleMat);
  puddleMesh.position.set(0, 0.012, 1.64);
  group.add(puddleMesh);

  enableShadows(group, true, true);
  streamMesh.castShadow = false;
  puddleMesh.castShadow = false;

  group.userData = {
    waterMesh,
    waterMat,
    streamMesh,
    streamMat,
    puddleMesh,
    puddleMat,
    floorY,
    healthyWaterH,
    dryWaterH,
  };
  return group;
}
