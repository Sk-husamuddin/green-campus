import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { SDGs, GROUP_COLORS, projectSDGs, sdgById } from '../data/sdgs.js';

// ==================================================================
// 3D TILTED ORBITAL CONFIGURATION (verified zero Earth occlusion & crisp spacing)
// Matches the 4 SDG pillars strictly from src/data/sdgs.js:
//   Biosphere (inner green)    : 6, 13, 14, 15
//   Society (middle orange)    : 1, 2, 3, 4, 5, 7, 11, 16
//   Economy (outer gold)       : 8, 9, 10, 12
//   Partnership (outer blue)   : 17
// ==================================================================
const EARTH_RADIUS = 1.98;
const BASE_CAM_Z = 14.8;
const GLOBE_FOV = 38;

const ORBIT_RINGS = {
  Biosphere:   { rx: 2.76, rz: 2.40, rotX: 0.36, rotZ: -0.05, color: 0x38d884, glow: 0x2ec97c },
  Society:     { rx: 4.18, rz: 3.65, rotX: 0.47, rotZ:  0.04, color: 0xf0823d, glow: 0xe87735 },
  Economy:     { rx: 5.42, rz: 4.65, rotX: 0.54, rotZ:  0.09, color: 0xe8b93a, glow: 0xd9a72c },
  Partnership: { rx: 5.52, rz: 4.70, rotX: 0.58, rotZ: -0.09, color: 0x3b9dff, glow: 0x2c88e0 },
};

const NODE_ORBIT = {
  // Inner Biosphere ring (green) — sweeping across Earth's front lower hemisphere
  6:  ['Biosphere', 158],
  13: ['Biosphere', 102],
  14: ['Biosphere', 50],
  15: ['Biosphere', -8],

  // Middle Society ring (orange) — balanced around Earth
  11: ['Society', -138],
  5:  ['Society', 166],
  7:  ['Society', 132],
  2:  ['Society', 86],
  1:  ['Society', 44],
  3:  ['Society', 16],
  4:  ['Society', -32],
  16: ['Society', -52],

  // Outer Economy ring (gold) — outer tilted orbit
  8:  ['Economy', -156],
  9:  ['Economy', -114],
  10: ['Economy', 132],
  12: ['Economy', 16],

  // Outer Partnership ring (blue) — sweeping opposite-tilted track
  17: ['Partnership', -32],
};

// Delicate faint dashed web shown at rest between interdependent orbiting goals
const AMBIENT_WEB_PAIRS = [
  [6, 13], [6, 7], [6, 11],
  [13, 14], [14, 15], [14, 1],
  [15, 4], [16, 4], [16, 9],
  [9, 11], [5, 8], [1, 12],
  [3, 17], [4, 17], [7, 10],
];

function computeOrbitPoint(ring, deg, target = new THREE.Vector3()) {
  const th = THREE.MathUtils.degToRad(deg);
  target.set(ring.rx * Math.cos(th), 0, ring.rz * Math.sin(th));
  target.applyAxisAngle(new THREE.Vector3(1, 0, 0), ring.rotX);
  target.applyAxisAngle(new THREE.Vector3(0, 0, 1), ring.rotZ);
  return target;
}

function createOrbitCurve(ring, segments = 128) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    pts.push(computeOrbitPoint(ring, (i / segments) * 360));
  }
  return new THREE.CatmullRomCurve3(pts, true, 'centripetal');
}

// ==================================================================
// SDG GLOBE SCENE (3D Tilted Orbital Rings + Glossy Satellites + Earth)
// ==================================================================
export function createGlobe({ container, backBtn, ourProjectBtn, legendEl, card }) {
  const globeRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  globeRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  globeRenderer.outputColorSpace = THREE.SRGBColorSpace;
  globeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  globeRenderer.toneMappingExposure = 1.08;
  container.appendChild(globeRenderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'globe-labels';
  container.appendChild(labelRenderer.domElement);

  const globeScene = new THREE.Scene();

  const globeCamera = new THREE.PerspectiveCamera(GLOBE_FOV, 1, 0.2, 120);
  globeCamera.position.set(0, 0, BASE_CAM_Z);
  globeCamera.lookAt(0, 0, 0);

  // Subtle deep-space starfield with two star sizes for depth
  const starPositions = [];
  for (let i = 0; i < 320; i++) {
    const r = 20 + Math.random() * 28;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPositions.push(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.sin(phi) * Math.sin(theta),
      -Math.abs(r * Math.cos(phi)) - 10
    );
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xbcd4f8,
    size: 0.085,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  globeScene.add(new THREE.Points(starGeo, starMat));

  // Crisp brighter accent stars
  const bigStarPositions = [];
  for (let i = 0; i < 36; i++) {
    const r = 24 + Math.random() * 22;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    bigStarPositions.push(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.sin(phi) * Math.sin(theta),
      -Math.abs(r * Math.cos(phi)) - 12
    );
  }
  const bigStarGeo = new THREE.BufferGeometry();
  bigStarGeo.setAttribute('position', new THREE.Float32BufferAttribute(bigStarPositions, 3));
  globeScene.add(new THREE.Points(bigStarGeo, new THREE.PointsMaterial({
    color: 0xe6f2ff,
    size: 0.14,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  })));

  // Balanced sunlit lighting to make oceans & continents shine crisply
  const globeAmbient = new THREE.AmbientLight(0x6f94c9, 0.78);
  globeScene.add(globeAmbient);

  const keyLightDir = new THREE.Vector3(-6, 5, 8).normalize();
  const globeKeyLight = new THREE.DirectionalLight(0xfffcf2, 2.35);
  globeKeyLight.position.set(-6, 5, 8);
  globeScene.add(globeKeyLight);

  const globeFillLight = new THREE.DirectionalLight(0x7cb8ff, 0.72);
  globeFillLight.position.set(7, -1, 5);
  globeScene.add(globeFillLight);

  const globeRimLight = new THREE.DirectionalLight(0x3b8eff, 0.95);
  globeRimLight.position.set(6, -3, -6);
  globeScene.add(globeRimLight);

  // Earth group (oriented so India, Asia, Africa, Europe & Australia face viewer)
  const earthGroup = new THREE.Group();
  earthGroup.rotation.y = -2.9671; // ~80E centered forward
  earthGroup.rotation.x = 0.24;
  globeScene.add(earthGroup);

  const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 64, 48);
  const earthMat = new THREE.MeshStandardMaterial({
    color: 0x2268b8,
    roughness: 0.72,
    metalness: 0.08,
  });
  const earthMesh = new THREE.Mesh(earthGeo, earthMat);
  earthGroup.add(earthMesh);

  const texBase = `${import.meta.env.BASE_URL}textures/`;
  const textureLoader = new THREE.TextureLoader();

  textureLoader.load(
    `${texBase}earth.jpg`,
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(globeRenderer.capabilities.getMaxAnisotropy(), 8);
      earthMat.map = tex;
      earthMat.emissiveMap = tex;
      earthMat.emissive.setHex(0xffffff);
      earthMat.emissiveIntensity = 0.28;
      earthMat.color.setHex(0xffffff);
      earthMat.needsUpdate = true;
    },
    undefined,
    () => {
      earthMat.map = null;
      earthMat.color.setHex(0x2268b8);
      earthMat.needsUpdate = true;
    }
  );

  // Glossy ocean / matte land roughness map
  textureLoader.load(
    `${texBase}earth_roughness.jpg`,
    (rTex) => {
      earthMat.roughnessMap = rTex;
      earthMat.roughness = 1.0;
      earthMat.needsUpdate = true;
    },
    undefined,
    () => {
      earthMat.roughness = 0.70;
    }
  );

  // Slow-drifting swirling satellite cloud layer
  const cloudGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.018, 64, 48);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.62,
    roughness: 0.96,
    metalness: 0.0,
    depthWrite: false,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  earthGroup.add(cloudMesh);

  textureLoader.load(
    `${texBase}clouds.png`,
    (cTex) => {
      cTex.colorSpace = THREE.SRGBColorSpace;
      cTex.wrapS = THREE.RepeatWrapping;
      cTex.wrapT = THREE.ClampToEdgeWrapping;
      cloudMat.map = cTex;
      cloudMat.needsUpdate = true;
    },
    undefined,
    () => {
      cloudMesh.visible = false;
    }
  );

  // Subtle inner Fresnel atmospheric limb glow (FrontSide)
  const fresnelGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.032, 64, 48);
  const fresnelMat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uLightDir: { value: keyLightDir.clone() },
      uColor: { value: new THREE.Color(0x5eb4ff) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vWorldNormal;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vWorldNormal;
      void main() {
        float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.5);
        float sunBoost = 0.58 + 0.42 * clamp(dot(normalize(vWorldNormal), uLightDir) * 0.5 + 0.5, 0.0, 1.0);
        gl_FragColor = vec4(uColor, fresnel * sunBoost * 0.72);
      }
    `,
  });
  globeScene.add(new THREE.Mesh(fresnelGeo, fresnelMat));

  // Outer atmospheric halo (BackSide Fresnel)
  const atmoGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.20, 64, 48);
  const atmoMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float rim = clamp(dot(-vNormal, vViewDir), 0.0, 1.0);
        float glow = pow(smoothstep(0.0, 0.62, rim), 2.0) * 0.66;
        gl_FragColor = vec4(0.32, 0.68, 1.0, glow);
      }
    `,
  });
  globeScene.add(new THREE.Mesh(atmoGeo, atmoMat));

  // Subtle floating depth-orb accent echoing the orbital composition
  const accentOrb = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 24, 24),
    new THREE.MeshBasicMaterial({
      color: 0x4f7eb8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
  );
  accentOrb.position.set(3.2, 2.3, -4.5);
  globeScene.add(accentOrb);

  // Drag-to-rotate Earth interaction with smooth inertia
  let isDraggingEarth = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let rotVelY = 0;
  let rotVelX = 0;

  const canvasEl = globeRenderer.domElement;
  canvasEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    isDraggingEarth = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    rotVelY = 0;
    rotVelX = 0;
    container.classList.add('is-dragging');
    canvasEl.setPointerCapture?.(e.pointerId);
  });

  window.addEventListener('pointermove', (e) => {
    if (!isDraggingEarth) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    const sensitivity = 0.0065;
    earthGroup.rotation.y += dx * sensitivity;
    earthGroup.rotation.x = THREE.MathUtils.clamp(
      earthGroup.rotation.x + dy * sensitivity,
      -1.1,
      1.1
    );
    rotVelY = dx * sensitivity * 16;
    rotVelX = dy * sensitivity * 16;
  });

  function stopDrag() {
    if (!isDraggingEarth) return;
    isDraggingEarth = false;
    container.classList.remove('is-dragging');
  }
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);

  // 4 Tilted 3D Orbital Tracks (core translucent tube + soft additive glow halo)
  const orbitRecords = new Map();
  for (const [groupName, cfg] of Object.entries(ORBIT_RINGS)) {
    const curve = createOrbitCurve(cfg, 140);

    const coreGeo = new THREE.TubeGeometry(curve, 140, 0.015, 6, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    globeScene.add(coreMesh);

    const haloGeo = new THREE.TubeGeometry(curve, 140, 0.048, 6, true);
    const haloMat = new THREE.MeshBasicMaterial({
      color: cfg.glow,
      transparent: true,
      opacity: 0.20,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    globeScene.add(haloMesh);

    orbitRecords.set(groupName, { coreMat, haloMat, baseCoreOp: 0.62, baseHaloOp: 0.20 });
  }

  // 17 Satellite Nodes on the 3D tilted orbital rings
  const nodeRecords = new Map();
  const nodeList = [];

  SDGs.forEach((goal, idx) => {
    const [ringName, deg] = NODE_ORBIT[goal.id] || [goal.group, idx * (360 / 17)];
    const ringCfg = ORBIT_RINGS[ringName];
    const basePos = computeOrbitPoint(ringCfg, deg);
    const colorInfo = GROUP_COLORS[goal.group];

    // CSS2D anchor + inner glossy spherical satellite button
    const anchor = new THREE.Object3D();
    anchor.position.copy(basePos);

    const divAnchor = document.createElement('div');
    divAnchor.className = 'sdg-node-anchor';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sdg-node-btn';
    btn.style.setProperty('--node-color', colorInfo.hex);
    btn.style.setProperty('--node-glow', colorInfo.glow);
    btn.dataset.group = goal.group;
    btn.textContent = String(goal.id);
    btn.setAttribute('aria-label', `SDG ${goal.id}: ${goal.name}`);
    btn.title = `SDG ${goal.id}: ${goal.name}`;

    const labelEl = document.createElement('span');
    labelEl.className = 'sdg-node-label';
    labelEl.textContent = goal.shortName;
    btn.appendChild(labelEl);

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      selectGoal(goal.id);
    });
    btn.addEventListener('pointerenter', () => showHoverPreview(goal.id));
    btn.addEventListener('pointerleave', clearPreview);

    divAnchor.appendChild(btn);
    const cssObj = new CSS2DObject(divAnchor);
    anchor.add(cssObj);
    globeScene.add(anchor);

    const rec = {
      goal,
      ringName,
      basePos,
      currentPos: basePos.clone(),
      anchor,
      divAnchor,
      btn,
      colorInfo,
      phase: idx * 0.65,
    };
    nodeRecords.set(goal.id, rec);
    nodeList.push(rec);
  });

  // Helper to build a 3D QuadraticBezierCurve3 safely arching clear of Earth
  function buildSafeArcCurve(p0, p2, archBoost = 0.45) {
    const mid = p0.clone().add(p2).multiplyScalar(0.5);
    const distFromOrigin = mid.length();
    const minClear = EARTH_RADIUS + 0.52;
    if (distFromOrigin < minClear) {
      if (distFromOrigin < 0.1) {
        mid.set(0, 0, minClear + archBoost);
      } else {
        mid.normalize().multiplyScalar(minClear + archBoost * 0.65);
      }
    } else {
      // Gently lift outward along radial + slight front bias for graceful depth
      const liftDir = mid.clone().normalize();
      mid.addScaledVector(liftDir, archBoost * 0.45);
      if (mid.z < 0 && Math.hypot(mid.x, mid.y) < EARTH_RADIUS + 0.25) {
        mid.z = Math.abs(mid.z) * 0.6 + 0.9;
      }
    }
    return new THREE.QuadraticBezierCurve3(p0.clone(), mid, p2.clone());
  }

  // Delicate faint dashed ambient connection web at rest (echoing image_aeeb02.jpg)
  const ambientWebGroup = new THREE.Group();
  globeScene.add(ambientWebGroup);
  const ambientLineMats = [];

  for (const [aId, bId] of AMBIENT_WEB_PAIRS) {
    const recA = nodeRecords.get(aId);
    const recB = nodeRecords.get(bId);
    if (!recA || !recB) continue;
    const curve = buildSafeArcCurve(recA.basePos, recB.basePos, 0.28);
    const pts = curve.getPoints(32);
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineDashedMaterial({
      color: 0xc8def8,
      transparent: true,
      opacity: 0.22,
      dashSize: 0.12,
      gapSize: 0.11,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    ambientWebGroup.add(line);
    ambientLineMats.push(mat);
  }

  // Dynamic glowing connection arcs + animated traveling pulses
  const connectionsGroup = new THREE.Group();
  globeScene.add(connectionsGroup);

  const previewGroup = new THREE.Group();
  globeScene.add(previewGroup);

  const pulseDotGeo = new THREE.SphereGeometry(0.056, 12, 12);
  const pulseHaloGeo = new THREE.SphereGeometry(0.118, 12, 12);

  let activeArcs = [];
  let connDisposables = [];
  let previewDisposables = [];

  // Interactive selection / filter state
  let selectedGoalId = null;
  let projectMode = false;
  let activeGroupFilter = null;

  function clearPreview() {
    while (previewGroup.children.length > 0) {
      previewGroup.remove(previewGroup.children[0]);
    }
    for (const item of previewDisposables) item.dispose();
    previewDisposables = [];
  }

  function showHoverPreview(goalId) {
    clearPreview();
    if (selectedGoalId !== null || projectMode || activeGroupFilter !== null) return;
    const goal = sdgById.get(goalId);
    if (!goal) return;
    const fromRec = nodeRecords.get(goalId);
    if (!fromRec) return;
    const colorNum = GROUP_COLORS[goal.group].num;

    for (const relId of goal.related) {
      const toRec = nodeRecords.get(relId);
      if (!toRec) continue;
      const curve = buildSafeArcCurve(fromRec.basePos, toRec.basePos, 0.55);
      const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.022, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: colorNum,
        transparent: true,
        opacity: 0.44,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      previewGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
      previewDisposables.push(tubeGeo, tubeMat);
    }
  }

  function clearConnections() {
    clearPreview();
    while (connectionsGroup.children.length > 0) {
      connectionsGroup.remove(connectionsGroup.children[0]);
    }
    for (const item of connDisposables) item.dispose();
    connDisposables = [];
    activeArcs = [];
  }

  function buildCurvedConnection(fromId, toId, colorNum) {
    const fromRec = nodeRecords.get(fromId);
    const toRec = nodeRecords.get(toId);
    if (!fromRec || !toRec) return;

    const curve = buildSafeArcCurve(fromRec.basePos, toRec.basePos, 0.65);

    const coreGeo = new THREE.TubeGeometry(curve, 40, 0.020, 8, false);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.90,
    });
    connectionsGroup.add(new THREE.Mesh(coreGeo, coreMat));
    connDisposables.push(coreGeo, coreMat);

    const glowGeo = new THREE.TubeGeometry(curve, 40, 0.068, 8, false);
    const glowMat = new THREE.MeshBasicMaterial({
      color: colorNum,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    connectionsGroup.add(new THREE.Mesh(glowGeo, glowMat));
    connDisposables.push(glowGeo, glowMat);

    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const haloMat = new THREE.MeshBasicMaterial({
      color: colorNum,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    connDisposables.push(dotMat, haloMat);

    const dotCount = 3;
    const dots = [];
    for (let k = 0; k < dotCount; k++) {
      const mesh = new THREE.Mesh(pulseDotGeo, dotMat);
      const halo = new THREE.Mesh(pulseHaloGeo, haloMat);
      connectionsGroup.add(mesh, halo);
      dots.push({ mesh, halo, offset: k / dotCount, speed: 0.42 });
    }

    activeArcs.push({ curve, glowMat, dots });
  }

  // Camera framing tuned for the wide 3D tilted orbital silhouette
  const camCurrent = { x: 0, y: 0, z: BASE_CAM_Z };
  const camTarget = { x: 0, y: 0, z: BASE_CAM_Z };

  function computeFullOrbitCamera() {
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    const aspect = w / h;
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(GLOBE_FOV * 0.5));
    // Fits full X span (~12.4) and Y span (~6.6) with clean margins above legend & under title
    const zH = 7.4 / (tanHalfFov * aspect);
    const zV = 4.65 / tanHalfFov;
    const z = Math.max(zH, zV, 13.8);
    // Subtle downward shift centers the tilted orbits visually between title & bottom legend
    return { x: 0, y: -0.22, z };
  }

  function computeClusterCamera(ids) {
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    const aspect = w / h;
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(GLOBE_FOV * 0.5));
    const full = computeFullOrbitCamera();

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const id of ids) {
      const rec = nodeRecords.get(id);
      if (!rec) continue;
      minX = Math.min(minX, rec.basePos.x);
      maxX = Math.max(maxX, rec.basePos.x);
      minY = Math.min(minY, rec.basePos.y);
      maxY = Math.max(maxY, rec.basePos.y);
      maxZ = Math.max(maxZ, rec.basePos.z);
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const spanX = (maxX - minX) + 2.2;
    const spanY = (maxY - minY) + 2.4;

    const isWide = w > 900;
    const availWFrac = isWide ? 0.64 : 0.90;
    const availHFrac = isWide ? 0.72 : 0.50;

    const zW = (spanX / availWFrac) / (2 * tanHalfFov * aspect);
    const zH = (spanY / availHFrac) / (2 * tanHalfFov);
    const zFit = THREE.MathUtils.clamp(Math.max(zW, zH) + Math.max(0, maxZ * 0.55), 9.6, full.z * 0.96);

    const visW = 2 * zFit * tanHalfFov * aspect;
    const visH = 2 * zFit * tanHalfFov;

    const tx = isWide ? cx + visW * 0.14 : cx;
    const ty = isWide ? cy - 0.12 : cy - visH * 0.15;

    return { x: tx, y: ty, z: zFit };
  }

  function updateLegendButtons() {
    if (!legendEl) return;
    const buttons = legendEl.querySelectorAll('.legend-item[data-group]');
    for (const b of buttons) {
      const isActive = activeGroupFilter === b.dataset.group;
      b.classList.toggle('is-active', isActive);
      b.setAttribute('aria-pressed', String(isActive));
    }
  }

  function updateVisualStates() {
    const hasFocus = selectedGoalId !== null || projectMode || activeGroupFilter !== null;

    // Fade ambient dashed web when a specific focus mode is active
    for (const m of ambientLineMats) {
      m.opacity = hasFocus ? 0.045 : 0.22;
    }

    // Highlight matching tilted orbital track when filtering or selecting
    const focusedRing = activeGroupFilter
      ? activeGroupFilter
      : selectedGoalId !== null
        ? sdgById.get(selectedGoalId)?.group
        : null;

    for (const [rName, rObj] of orbitRecords.entries()) {
      if (projectMode) {
        const isProj = rName === 'Biosphere' || rName === 'Society';
        rObj.coreMat.opacity = isProj ? 0.72 : 0.14;
        rObj.haloMat.opacity = isProj ? 0.26 : 0.04;
      } else if (focusedRing) {
        const match = rName === focusedRing;
        rObj.coreMat.opacity = match ? 0.88 : 0.14;
        rObj.haloMat.opacity = match ? 0.34 : 0.04;
      } else {
        rObj.coreMat.opacity = rObj.baseCoreOp;
        rObj.haloMat.opacity = rObj.baseHaloOp;
      }
    }

    for (const [id, rec] of nodeRecords.entries()) {
      rec.btn.classList.remove('is-selected', 'is-related', 'is-project', 'is-dimmed');

      if (projectMode) {
        rec.btn.classList.add(projectSDGs.includes(id) ? 'is-project' : 'is-dimmed');
      } else if (activeGroupFilter) {
        if (rec.goal.group === activeGroupFilter) {
          rec.btn.classList.add('is-related');
        } else {
          rec.btn.classList.add('is-dimmed');
        }
      } else if (selectedGoalId !== null) {
        const activeGoal = sdgById.get(selectedGoalId);
        if (id === selectedGoalId) {
          rec.btn.classList.add('is-selected');
        } else if (activeGoal.related.includes(id)) {
          rec.btn.classList.add('is-related');
        } else {
          rec.btn.classList.add('is-dimmed');
        }
      }
    }

    updateLegendButtons();
    ourProjectBtn.classList.toggle('active', projectMode);
    backBtn.classList.toggle('is-hidden', !hasFocus);
  }

  function selectGoal(id) {
    projectMode = false;
    activeGroupFilter = null;
    selectedGoalId = id;
    const goal = sdgById.get(id);
    const colorInfo = GROUP_COLORS[goal.group];

    clearConnections();
    for (const relId of goal.related) {
      buildCurvedConnection(id, relId, colorInfo.num);
    }

    updateVisualStates();
    card.showGoal(goal);
    Object.assign(camTarget, computeClusterCamera([id, ...goal.related]));
  }

  function activateProjectMode() {
    selectedGoalId = null;
    activeGroupFilter = null;
    projectMode = true;

    clearConnections();
    for (let i = 0; i < projectSDGs.length - 1; i++) {
      const fromId = projectSDGs[i];
      const col = GROUP_COLORS[sdgById.get(fromId).group].num;
      buildCurvedConnection(fromId, projectSDGs[i + 1], col);
    }

    updateVisualStates();
    card.showProject();
    Object.assign(camTarget, computeClusterCamera(projectSDGs));
  }

  function toggleGroupFilter(groupName) {
    if (activeGroupFilter === groupName) {
      resetView();
      return;
    }
    selectedGoalId = null;
    projectMode = false;
    activeGroupFilter = groupName;
    card.hide();
    clearConnections();

    const groupIds = SDGs.filter((g) => g.group === groupName).map((g) => g.id);
    const colorNum = GROUP_COLORS[groupName].num;
    for (let i = 0; i < groupIds.length - 1; i++) {
      buildCurvedConnection(groupIds[i], groupIds[i + 1], colorNum);
    }

    updateVisualStates();
    Object.assign(camTarget, computeFullOrbitCamera());
  }

  function resetView() {
    selectedGoalId = null;
    projectMode = false;
    activeGroupFilter = null;
    clearConnections();
    card.hide();
    updateVisualStates();
    Object.assign(camTarget, computeFullOrbitCamera());
  }

  backBtn.addEventListener('click', resetView);
  ourProjectBtn.addEventListener('click', () => {
    if (projectMode) resetView();
    else activateProjectMode();
  });

  if (legendEl) {
    legendEl.querySelectorAll('.legend-item[data-group]').forEach((btn) => {
      btn.addEventListener('click', () => toggleGroupFilter(btn.dataset.group));
    });
  }

  function handleKeyDown(e) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const nextId = selectedGoalId === null ? 1 : (selectedGoalId % 17) + 1;
      selectGoal(nextId);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prevId = selectedGoalId === null ? 17 : ((selectedGoalId - 2 + 17) % 17) + 1;
      selectGoal(prevId);
    } else if (e.key === 'Escape') {
      if (selectedGoalId !== null || projectMode || activeGroupFilter !== null) {
        e.preventDefault();
        resetView();
      }
    }
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;

    globeCamera.aspect = w / h;
    globeCamera.updateProjectionMatrix();
    globeRenderer.setSize(w, h);
    labelRenderer.setSize(w, h);

    if (projectMode) {
      Object.assign(camTarget, computeClusterCamera(projectSDGs));
    } else if (selectedGoalId !== null) {
      const g = sdgById.get(selectedGoalId);
      Object.assign(camTarget, computeClusterCamera([selectedGoalId, ...g.related]));
    } else {
      Object.assign(camTarget, computeFullOrbitCamera());
    }
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();
  Object.assign(camCurrent, camTarget);
  globeCamera.position.set(camCurrent.x, camCurrent.y, camCurrent.z);
  globeCamera.lookAt(camCurrent.x, camCurrent.y, 0);

  const tmpVec = new THREE.Vector3();

  function update(dt, elapsed) {
    // Rotate Earth smoothly (user inertia + gentle auto-spin)
    if (!isDraggingEarth) {
      const damp = Math.exp(-dt * 4.5);
      rotVelY *= damp;
      rotVelX *= damp;
      earthGroup.rotation.y += (0.068 + rotVelY) * dt;
      earthGroup.rotation.x = THREE.MathUtils.clamp(
        earthGroup.rotation.x + rotVelX * dt,
        -1.1,
        1.1
      );
    }

    cloudMesh.rotation.y += dt * 0.024;
    accentOrb.position.y = 2.3 + Math.sin(elapsed * 0.6) * 0.08;

    const lerpAlpha = 1 - Math.exp(-dt * 5.2);
    camCurrent.x = THREE.MathUtils.lerp(camCurrent.x, camTarget.x, lerpAlpha);
    camCurrent.y = THREE.MathUtils.lerp(camCurrent.y, camTarget.y, lerpAlpha);
    camCurrent.z = THREE.MathUtils.lerp(camCurrent.z, camTarget.z, lerpAlpha);
    globeCamera.position.set(camCurrent.x, camCurrent.y, camCurrent.z);
    globeCamera.lookAt(camCurrent.x, camCurrent.y, 0);

    // True 3D perspective depth scaling, gentle satellite bob & z-index sorting
    for (const rec of nodeList) {
      const bob = Math.sin(elapsed * 1.15 + rec.phase) * 0.04;
      rec.currentPos.set(rec.basePos.x, rec.basePos.y + bob, rec.basePos.z);
      rec.anchor.position.copy(rec.currentPos);

      const dist = globeCamera.position.distanceTo(rec.currentPos);
      // Scale smoothly relative to camera-to-origin distance
      const camOriginDist = globeCamera.position.length();
      const depthFactor = THREE.MathUtils.clamp(camOriginDist / Math.max(dist, 4), 0.78, 1.24);
      const isBack = rec.currentPos.z < -0.5;
      const depthAlpha = isBack ? THREE.MathUtils.clamp(0.84 + rec.currentPos.z * 0.035, 0.72, 0.94) : 1.0;

      // Softly detect if node passes behind Earth silhouette
      tmpVec.copy(rec.currentPos).project(globeCamera);
      const scrRadius = Math.hypot(rec.currentPos.x, rec.currentPos.y);
      const behindEarth = rec.currentPos.z < -0.35 && scrRadius < EARTH_RADIUS + 0.05;
      const occMult = behindEarth ? 0.45 : 1.0;

      rec.btn.style.setProperty('--depth-scale', depthFactor.toFixed(3));
      rec.btn.style.setProperty('--depth-opacity', (depthAlpha * occMult).toFixed(3));
      rec.divAnchor.style.zIndex = String(Math.round(1000 - dist * 40));
    }

    // Animate glowing pulse dots along active curved arcs
    for (const arc of activeArcs) {
      arc.glowMat.opacity = 0.36 + Math.sin(elapsed * 2.8) * 0.10;
      for (const dot of arc.dots) {
        const u = (elapsed * dot.speed + dot.offset) % 1;
        arc.curve.getPointAt(u, dot.mesh.position);
        dot.halo.position.copy(dot.mesh.position);
        const pulse = 0.85 + Math.sin(u * Math.PI) * 0.45;
        dot.mesh.scale.setScalar(pulse);
        dot.halo.scale.setScalar(pulse * 1.1);
      }
    }

    globeRenderer.render(globeScene, globeCamera);
    labelRenderer.render(globeScene, globeCamera);
  }

  return {
    resize,
    update,
    handleKeyDown,
    selectGoal,
    activateProjectMode,
    resetView,
  };
}
