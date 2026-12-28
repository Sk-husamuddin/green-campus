import * as THREE from 'three';
import { mat, enableShadows } from './helpers.js';

// Total height 0.70, sphere head, capsule body, 2 cylinder legs
export function createPerson(options = {}) {
  const group = new THREE.Group();
  group.name = 'Person';

  const shirtColor = options.shirtColor ?? 0xcf4e3f;
  const pantsColor = options.pantsColor ?? 0x3b556e;
  const skinColor = options.skinColor ?? 0xd8ab89;
  const hairColor = options.hairColor ?? 0x5c3f2e;

  const legGeo = new THREE.CylinderGeometry(0.044, 0.040, 0.20, 7);
  const legMat = mat(pantsColor, { roughness: 0.9 });
  const legL = new THREE.Mesh(legGeo, legMat);
  legL.position.set(-0.056, 0.10, 0);
  const legR = legL.clone();
  legR.position.x = 0.056;
  group.add(legL, legR);

  const bodyGeo = new THREE.CapsuleGeometry(0.104, 0.15, 2, 8);
  const body = new THREE.Mesh(bodyGeo, mat(shirtColor, { roughness: 0.85 }));
  body.position.y = 0.34;
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.112, 8, 6),
    mat(skinColor, { roughness: 0.82 })
  );
  head.position.y = 0.580;
  group.add(head);

  const hairGeo = new THREE.SphereGeometry(0.119, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.53);
  const hair = new THREE.Mesh(hairGeo, mat(hairColor, { roughness: 0.92 }));
  hair.position.set(0, 0.581, -0.012);
  hair.rotation.x = -0.30;
  group.add(hair);

  enableShadows(group, true, true);
  return group;
}
