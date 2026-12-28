import * as THREE from 'three';

export const mat = (color, opts = {}) =>
  new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: opts.roughness ?? 0.85,
    metalness: opts.metalness ?? 0.04,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1.0,
  });

export function enableShadows(object, cast = true, receive = true) {
  object.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

export function applyFacetBrightness(geometry, minVal, maxVal, seedOffset = 0) {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  nonIndexed.computeVertexNormals();
  const pos = nonIndexed.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const hash = Math.sin(cx * 12.9898 + cy * 78.233 + cz * 37.719 + seedOffset) * 43758.5453;
    const frac = hash - Math.floor(hash);
    const shade = minVal + frac * (maxVal - minVal);
    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      colors[idx] = shade;
      colors[idx + 1] = shade;
      colors[idx + 2] = shade;
    }
  }

  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return nonIndexed;
}

export function createWindow(width, height, frameColor = 0xdad0b8, glassColor = 0x4b8ec9, sillColor = 0xe6ddc8) {
  const win = new THREE.Group();
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.08, height + 0.08, 0.05),
    mat(frameColor, { roughness: 0.78 })
  );
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.02, height - 0.02, 0.06),
    mat(glassColor, { roughness: 0.25, metalness: 0.12 })
  );
  const vBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.032, height, 0.072),
    mat(frameColor, { roughness: 0.78 })
  );
  const hBar = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.032, 0.072),
    mat(frameColor, { roughness: 0.78 })
  );
  const sill = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.14, 0.055, 0.10),
    mat(sillColor, { roughness: 0.8 })
  );
  sill.position.set(0, -height / 2 - 0.035, 0.025);
  win.add(frame, glass, vBar, hBar, sill);
  return win;
}
