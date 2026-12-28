import * as THREE from 'three';
import { mat, enableShadows, createWindow } from './helpers.js';

// Width 3.0, height 1.6, depth 2.2, front (+Z)
export function createClinic() {
  const group = new THREE.Group();
  group.name = 'Clinic';

  const whiteMat = mat(0xeef2f5, { roughness: 0.85 });
  const signMat = mat(0xf6f8fa, { roughness: 0.82 });
  const plinthMat = mat(0xb8c2cb, { roughness: 0.88 });
  const parapetMat = mat(0xc2cbd3, { roughness: 0.85 });
  const roofDeckMat = mat(0xd2d9df, { roughness: 0.9 });
  const tealMat = mat(0x279893, { roughness: 0.55, metalness: 0.1 });
  const redMat = mat(0xde4338, { roughness: 0.65 });
  const doorFrameMat = mat(0x4b5c69, { roughness: 0.55, metalness: 0.15 });
  const doorGlassMat = mat(0x6e90a8, { roughness: 0.28, metalness: 0.15 });

  const bodyZ = -0.20;
  const bodyW = 2.90;
  const bodyD = 1.72;

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.00, 0.10, 1.82), plinthMat);
  plinth.position.set(0, 0.05, bodyZ);
  group.add(plinth);

  const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 1.02, bodyD), whiteMat);
  body.position.set(0, 0.61, bodyZ);
  group.add(body);

  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(2.80, 0.06, 1.62), roofDeckMat);
  roofDeck.position.set(0, 1.16, bodyZ);
  group.add(roofDeck);

  const pThick = 0.14;
  const pHeight = 0.20;
  const pY = 1.08 + pHeight / 2;
  const pFront = new THREE.Mesh(new THREE.BoxGeometry(3.00, pHeight, pThick), parapetMat);
  pFront.position.set(0, pY, bodyZ + 1.82 / 2 - pThick / 2);
  const pBack = pFront.clone();
  pBack.position.z = bodyZ - 1.82 / 2 + pThick / 2;
  const pLeft = new THREE.Mesh(new THREE.BoxGeometry(pThick, pHeight, 1.82 - 2 * pThick), parapetMat);
  pLeft.position.set(-3.00 / 2 + pThick / 2, pY, bodyZ);
  const pRight = pLeft.clone();
  pRight.position.x = 3.00 / 2 - pThick / 2;
  group.add(pFront, pBack, pLeft, pRight);

  const frontZ = bodyZ + bodyD / 2;
  const signBlock = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.52, 0.22), signMat);
  signBlock.position.set(0, 1.34, frontZ - 0.02);
  group.add(signBlock);

  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.36, 0.06), redMat);
  crossV.position.set(0, 1.34, frontZ + 0.11);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.13, 0.06), redMat);
  crossH.position.set(0, 1.34, frontZ + 0.11);
  group.add(crossV, crossH);

  const step1 = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.055, 0.45), plinthMat);
  step1.position.set(0, 0.0275, 0.865);
  const step2 = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.055, 0.34), mat(0xd8dfe6, { roughness: 0.85 }));
  step2.position.set(0, 0.0825, 0.81);
  group.add(step1, step2);

  const colGeo = new THREE.BoxGeometry(0.10, 0.74, 0.10);
  const colL = new THREE.Mesh(colGeo, whiteMat);
  colL.position.set(-0.44, 0.48, 0.99);
  const colR = colL.clone();
  colR.position.x = 0.44;
  group.add(colL, colR);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.10, 0.44), tealMat);
  canopy.position.set(0, 0.88, 0.86);
  group.add(canopy);

  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.72, 0.06), doorFrameMat);
  doorFrame.position.set(0, 0.47, frontZ + 0.01);
  const glassGeo = new THREE.BoxGeometry(0.24, 0.58, 0.07);
  const glassL = new THREE.Mesh(glassGeo, doorGlassMat);
  glassL.position.set(-0.15, 0.46, frontZ + 0.02);
  const glassR = glassL.clone();
  glassR.position.x = 0.15;
  const divider = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.68, 0.08), whiteMat);
  divider.position.set(0, 0.46, frontZ + 0.025);
  group.add(doorFrame, glassL, glassR, divider);

  const cWinFrame = 0xd2d9e0;
  const cWinSill = 0xe4e9ee;
  for (const x of [-1.00, 1.00]) {
    const w = createWindow(0.42, 0.46, cWinFrame, 0x458ac7, cWinSill);
    w.position.set(x, 0.56, frontZ);
    group.add(w);
  }
  const backZ = bodyZ - bodyD / 2;
  for (const x of [-0.76, 0.76]) {
    const w = createWindow(0.44, 0.46, cWinFrame, 0x458ac7, cWinSill);
    w.rotation.y = Math.PI;
    w.position.set(x, 0.56, backZ);
    group.add(w);
  }
  for (const dz of [-0.40, 0.40]) {
    const wL = createWindow(0.40, 0.46, cWinFrame, 0x458ac7, cWinSill);
    wL.rotation.y = -Math.PI / 2;
    wL.position.set(-bodyW / 2, 0.56, bodyZ + dz);
    group.add(wL);

    const wR = createWindow(0.40, 0.46, cWinFrame, 0x458ac7, cWinSill);
    wR.rotation.y = Math.PI / 2;
    wR.position.set(bodyW / 2, 0.56, bodyZ + dz);
    group.add(wR);
  }

  enableShadows(group, true, true);
  return group;
}
