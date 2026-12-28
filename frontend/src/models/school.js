import * as THREE from 'three';
import { mat, enableShadows, createWindow } from './helpers.js';

// Width 4.5, height 2.4, depth 2.8, front (+Z)
export function createSchool() {
  const group = new THREE.Group();
  group.name = 'School';

  const wallMat = mat(0xe8dec2, { roughness: 0.88 });
  const plinthMat = mat(0xd8ccb0, { roughness: 0.9 });
  const trimMat = mat(0xd2c4a6, { roughness: 0.86 });
  const roofWallMat = mat(0x825d42, { roughness: 0.88 });
  const roofDeckMat = mat(0x73523a, { roughness: 0.92 });
  const doorMat = mat(0x765136, { roughness: 0.8 });
  const doorFrameMat = mat(0x5b3d28, { roughness: 0.85 });
  const brassMat = mat(0xd9b04a, { roughness: 0.35, metalness: 0.6 });

  const bodyZ = -0.22;
  const bodyW = 4.36;
  const bodyD = 2.28;

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.50, 0.14, 2.42), plinthMat);
  plinth.position.set(0, 0.07, bodyZ);
  group.add(plinth);

  const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 1.92, bodyD), wallMat);
  body.position.set(0, 1.10, bodyZ);
  group.add(body);

  const midBelt = new THREE.Mesh(new THREE.BoxGeometry(4.46, 0.08, 2.38), trimMat);
  midBelt.position.set(0, 1.10, bodyZ);
  group.add(midBelt);

  const topCornice = new THREE.Mesh(new THREE.BoxGeometry(4.48, 0.08, 2.40), trimMat);
  topCornice.position.set(0, 2.04, bodyZ);
  group.add(topCornice);

  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(4.30, 0.08, 2.22), roofDeckMat);
  roofDeck.position.set(0, 2.20, bodyZ);
  group.add(roofDeck);

  const pThick = 0.18;
  const pHeight = 0.34;
  const pY = 2.06 + pHeight / 2;
  const parapetF = new THREE.Mesh(new THREE.BoxGeometry(4.50, pHeight, pThick), roofWallMat);
  parapetF.position.set(0, pY, bodyZ + 2.42 / 2 - pThick / 2);
  const parapetB = parapetF.clone();
  parapetB.position.z = bodyZ - 2.42 / 2 + pThick / 2;
  const parapetL = new THREE.Mesh(new THREE.BoxGeometry(pThick, pHeight, 2.42 - 2 * pThick), roofWallMat);
  parapetL.position.set(-4.50 / 2 + pThick / 2, pY, bodyZ);
  const parapetR = parapetL.clone();
  parapetR.position.x = 4.50 / 2 - pThick / 2;
  group.add(parapetF, parapetB, parapetL, parapetR);

  const porchBase = new THREE.Mesh(new THREE.BoxGeometry(1.20, 0.14, 0.45), plinthMat);
  porchBase.position.set(0, 0.07, 1.145);
  group.add(porchBase);

  const colGeo = new THREE.BoxGeometry(0.12, 0.88, 0.12);
  const colL = new THREE.Mesh(colGeo, trimMat);
  colL.position.set(-0.46, 0.58, 1.28);
  const colR = colL.clone();
  colR.position.x = 0.46;
  group.add(colL, colR);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.09, 0.50), roofWallMat);
  canopy.position.set(0, 1.055, 1.14);
  group.add(canopy);
  const canopyCap = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.05, 0.42), roofDeckMat);
  canopyCap.position.set(0, 1.115, 1.12);
  group.add(canopyCap);

  const frontZ = bodyZ + bodyD / 2;
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.80, 0.06), doorFrameMat);
  doorFrame.position.set(0, 0.54, frontZ + 0.01);
  group.add(doorFrame);

  const doorLeafGeo = new THREE.BoxGeometry(0.32, 0.72, 0.07);
  const doorL = new THREE.Mesh(doorLeafGeo, doorMat);
  doorL.position.set(-0.17, 0.52, frontZ + 0.02);
  const doorR = doorL.clone();
  doorR.position.x = 0.17;
  group.add(doorL, doorR);

  const handleGeo = new THREE.BoxGeometry(0.032, 0.09, 0.04);
  const handleL = new THREE.Mesh(handleGeo, brassMat);
  handleL.position.set(-0.06, 0.50, frontZ + 0.07);
  const handleR = handleL.clone();
  handleR.position.x = 0.06;
  group.add(handleL, handleR);

  const clockGroup = new THREE.Group();
  clockGroup.position.set(0, 1.60, frontZ + 0.02);
  const clockRim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.30, 0.30, 0.08, 12),
    roofWallMat
  );
  clockRim.rotation.x = Math.PI / 2;
  const clockFace = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 0.09, 12),
    mat(0xf5f2ea, { roughness: 0.55 })
  );
  clockFace.rotation.x = Math.PI / 2;

  const handMat = mat(0x2c231c, { roughness: 0.7 });
  const minuteHand = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.16, 0.02), handMat);
  minuteHand.position.set(0, 0.065, 0.055);
  const hourPivot = new THREE.Group();
  hourPivot.position.z = 0.058;
  hourPivot.rotation.z = -Math.PI * 0.68;
  const hourHand = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.02), handMat);
  hourHand.position.y = 0.04;
  hourPivot.add(hourHand);

  const tickMat = mat(0x5d4c3e, { roughness: 0.7 });
  for (let t = 0; t < 4; t++) {
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.045, 0.02), tickMat);
    const a = (t * Math.PI) / 2;
    tick.position.set(Math.sin(a) * 0.19, Math.cos(a) * 0.19, 0.048);
    tick.rotation.z = -a;
    clockGroup.add(tick);
  }

  clockGroup.add(clockRim, clockFace, minuteHand, hourPivot);
  group.add(clockGroup);

  const frontXs = [-1.62, -1.00, 1.00, 1.62];
  const floorYs = [0.60, 1.58];
  for (const y of floorYs) {
    for (const x of frontXs) {
      const w = createWindow(0.38, 0.48);
      w.position.set(x, y, frontZ);
      group.add(w);
    }
  }

  const backZ = bodyZ - bodyD / 2;
  const backXs = [-1.50, -0.50, 0.50, 1.50];
  for (const y of floorYs) {
    for (const x of backXs) {
      const w = createWindow(0.40, 0.48);
      w.rotation.y = Math.PI;
      w.position.set(x, y, backZ);
      group.add(w);
    }
  }

  const sideZs = [-0.78, -0.26, 0.26, 0.78];
  for (const y of floorYs) {
    for (const dz of sideZs) {
      const wL = createWindow(0.32, 0.48);
      wL.rotation.y = -Math.PI / 2;
      wL.position.set(-bodyW / 2, y, bodyZ + dz);
      group.add(wL);

      const wR = createWindow(0.32, 0.48);
      wR.rotation.y = Math.PI / 2;
      wR.position.set(bodyW / 2, y, bodyZ + dz);
      group.add(wR);
    }
  }

  enableShadows(group, true, true);
  return group;
}
