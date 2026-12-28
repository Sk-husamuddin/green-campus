import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sdgById } from '../data/sdgs.js';
import { mat } from '../models/helpers.js';
import { createIsland } from '../models/island.js';
import { createTank } from '../models/tank.js';
import { createSchool } from '../models/school.js';
import { createClinic } from '../models/clinic.js';
import { createTree } from '../models/tree.js';
import { createPerson } from '../models/person.js';

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function easeInOutCubic(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function createSoftParticleTexture(innerRgba, outerRgba) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, innerRgba);
  g.addColorStop(0.55, outerRgba);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const LANDMARK_INFO = {
  tank: {
    name: 'Community Water Tank',
    healthy: 'Stores and distributes clean, filtered water across the village every day.',
    dry: 'Water levels drop and contamination rises, cutting off safe drinking and washing water.',
    focusPos: new THREE.Vector3(6.5, 9.2, 13.5),
    focusTarget: new THREE.Vector3(-3.8, 1.0, 0.2),
  },
  clinic: {
    name: 'Village Health Clinic',
    healthy: 'Clean water keeps medical tools sterile and prevents waterborne illness.',
    dry: 'Overwhelmed with patients suffering from waterborne diseases as hygiene becomes harder.',
    focusPos: new THREE.Vector3(12.2, 9.4, 15.2),
    focusTarget: new THREE.Vector3(2.2, 0.8, 3.0),
  },
  school: {
    name: 'Community School',
    healthy: 'Safe drinking water and sanitation keep classrooms full and students focused.',
    dry: 'Attendance drops sharply when children fall ill or must walk long distances for water.',
    focusPos: new THREE.Vector3(12.8, 10.2, 10.6),
    focusTarget: new THREE.Vector3(2.0, 1.1, -2.5),
  },
};

// ==================================================================
// SDG 6 LOW-POLY ISLAND SCENE (Particles + Raycaster + Camera Tweens + Ripple)
// ==================================================================
export function createWaterScene({ onBack, audio }) {
  const container = document.getElementById('island-canvas-container');
  const backBtn = document.getElementById('island-back-btn');
  const waterToggle = document.getElementById('water-toggle');
  const stateCaption = document.getElementById('state-caption');
  const rippleContainer = document.getElementById('island-ripple-pills');
  const tooltipEl = document.getElementById('island-tooltip');

  backBtn.addEventListener('click', () => {
    if (onBack) onBack();
  });

  const islandRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  islandRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  islandRenderer.shadowMap.enabled = true;
  islandRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
  islandRenderer.outputColorSpace = THREE.SRGBColorSpace;
  islandRenderer.toneMapping = THREE.NoToneMapping;
  container.appendChild(islandRenderer.domElement);

  const islandScene = new THREE.Scene();

  const DEFAULT_CAM_POS = new THREE.Vector3(19.5, 16.5, 25.5);
  const DEFAULT_CAM_TARGET = new THREE.Vector3(0, -0.9, 0);
  const DRY_CAM_POS = new THREE.Vector3(14.8, 11.8, 20.6);
  const DRY_CAM_TARGET = new THREE.Vector3(0.2, 0.3, 1.8);

  const islandCamera = new THREE.PerspectiveCamera(32, 1, 0.5, 160);
  islandCamera.position.copy(DEFAULT_CAM_POS);

  const islandControls = new OrbitControls(islandCamera, islandRenderer.domElement);
  islandControls.target.copy(DEFAULT_CAM_TARGET);
  islandControls.enableDamping = true;
  islandControls.dampingFactor = 0.06;
  islandControls.enablePan = false;
  islandControls.minDistance = 12;
  islandControls.maxDistance = 52;
  islandControls.minPolarAngle = Math.PI * 0.14;
  islandControls.maxPolarAngle = Math.PI * 0.56;
  islandControls.update();

  let camTween = null;
  function cancelCameraTween() {
    camTween = null;
  }
  function animateCameraTo(targetPos, targetLook, duration = 1.15) {
    camTween = {
      startPos: islandCamera.position.clone(),
      endPos: targetPos.clone(),
      startTarget: islandControls.target.clone(),
      endTarget: targetLook.clone(),
      elapsed: 0,
      duration,
    };
  }
  islandControls.addEventListener('start', cancelCameraTween);

  const hemiLight = new THREE.HemisphereLight(0xd9ecff, 0x5c4a38, 1.05);
  islandScene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.65);
  keyLight.position.set(-14, 24, 15);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 6;
  keyLight.shadow.camera.far = 60;
  const sBound = 11.5;
  keyLight.shadow.camera.left = -sBound;
  keyLight.shadow.camera.right = sBound;
  keyLight.shadow.camera.top = sBound;
  keyLight.shadow.camera.bottom = -sBound;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  islandScene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x6da6e8, 0.55);
  rimLight.position.set(15, 7, -14);
  islandScene.add(rimLight);

  const worldRoot = new THREE.Group();
  islandScene.add(worldRoot);

  const island = createIsland();
  worldRoot.add(island);

  const pathMat = mat(0xd8c99e, { roughness: 0.94 });
  const pathConfigs = [
    { x: 2.0, z: -0.95, w: 1.5, d: 1.0, rot: 0 },
    { x: 2.5, z: 4.15, w: 1.5, d: 1.15, rot: 0 },
    { x: 2.22, z: 0.45, w: 1.05, d: 2.1, rot: -0.18 },
    { x: -1.15, z: -0.35, w: 4.6, d: 0.95, rot: 0.14 },
    { x: -2.95, z: 1.25, w: 2.2, d: 0.95, rot: -0.62 },
  ];
  for (const p of pathConfigs) {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.02, p.d), pathMat);
    slab.position.set(p.x, 0.01, p.z);
    slab.rotation.y = p.rot;
    slab.receiveShadow = true;
    slab.castShadow = false;
    worldRoot.add(slab);
  }

  function tagLandmark(obj, landmarkId) {
    obj.userData.landmarkId = landmarkId;
    obj.traverse((child) => {
      child.userData.landmarkId = landmarkId;
    });
  }

  const tank = createTank();
  tank.position.set(-4, 0, 0);
  tagLandmark(tank, 'tank');
  worldRoot.add(tank);

  const school = createSchool();
  school.position.set(2, 0, -3);
  tagLandmark(school, 'school');
  worldRoot.add(school);

  const clinic = createClinic();
  clinic.position.set(2.5, 0, 2.5);
  tagLandmark(clinic, 'clinic');
  worldRoot.add(clinic);

  const clickableLandmarks = [tank, school, clinic];

  // Water splash droplets + ripple rings (healthy state)
  const DROP_COUNT = 44;
  const dropPositions = new Float32Array(DROP_COUNT * 3);
  const dropMeta = [];
  for (let i = 0; i < DROP_COUNT; i++) {
    dropMeta.push({
      phase: Math.random(),
      speed: 0.8 + Math.random() * 0.7,
      angle: Math.random() * Math.PI * 2,
      spread: 0.16 + Math.random() * 0.36,
      arcH: 0.15 + Math.random() * 0.25,
    });
  }
  const dropGeo = new THREE.BufferGeometry();
  dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPositions, 3));
  const dropMat = new THREE.PointsMaterial({
    map: createSoftParticleTexture('rgba(195,238,255,0.95)', 'rgba(56,189,248,0.55)'),
    size: 0.24,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const waterDrops = new THREE.Points(dropGeo, dropMat);
  worldRoot.add(waterDrops);

  const rippleRings = [0, 0.5].map((offset) => {
    const rMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rMesh = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.35, 24), rMat);
    rMesh.rotation.x = -Math.PI / 2;
    rMesh.position.set(-4, 0.035, 1.62);
    worldRoot.add(rMesh);
    return { mesh: rMesh, mat: rMat, offset };
  });

  // Dry dust & haze particles (failure state)
  const DUST_COUNT = 75;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustSeeds = [];
  for (let i = 0; i < DUST_COUNT; i++) {
    const r = Math.sqrt(Math.random()) * 7.6;
    const th = Math.random() * Math.PI * 2;
    dustSeeds.push({
      baseX: Math.cos(th) * r,
      baseZ: Math.sin(th) * r,
      baseY: 0.3 + Math.random() * 3.8,
      speed: 0.4 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2,
    });
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: createSoftParticleTexture('rgba(236,195,135,0.85)', 'rgba(198,142,84,0.35)'),
    size: 0.48,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const dustParticles = new THREE.Points(dustGeo, dustMat);
  worldRoot.add(dustParticles);

  const treePositions = [
    { x: -3, z: -4, rot: 0.4 },
    { x: -5, z: 3, rot: 1.9 },
    { x: 5.5, z: 0, rot: 3.1 },
    { x: -1, z: 5, rot: 5.0 },
  ];
  const trees = treePositions.map((tp) => {
    const tree = createTree();
    tree.position.set(tp.x, 0, tp.z);
    tree.rotation.y = tp.rot;
    worldRoot.add(tree);
    return tree;
  });

  const personPalettes = [
    { shirtColor: 0xcf4e3f, hairColor: 0x5c3f2e, skinColor: 0xd8ab89, pantsColor: 0x3b556e },
    { shirtColor: 0x3e83b8, hairColor: 0x3c2b21, skinColor: 0xc6906d, pantsColor: 0x2f4156 },
    { shirtColor: 0xd99b38, hairColor: 0x6b4730, skinColor: 0xe0b695, pantsColor: 0x3c5266 },
    { shirtColor: 0x42997a, hairColor: 0x2b201a, skinColor: 0xb87e59, pantsColor: 0x364a60 },
    { shirtColor: 0xd96e43, hairColor: 0x513626, skinColor: 0xd8ab89, pantsColor: 0x3d556e },
    { shirtColor: 0x7a62a8, hairColor: 0x3a281d, skinColor: 0xcf9b76, pantsColor: 0x2d3f54 },
    { shirtColor: 0xcf4e3f, hairColor: 0x64432e, skinColor: 0xe0b695, pantsColor: 0x3b556e },
    { shirtColor: 0x3b91a6, hairColor: 0x2d211a, skinColor: 0xb9825f, pantsColor: 0x344a5e },
    { shirtColor: 0xc45c7a, hairColor: 0x4a3123, skinColor: 0xd8ab89, pantsColor: 0x3c5268 },
    { shirtColor: 0x5b9b49, hairColor: 0x3b291f, skinColor: 0xcd9771, pantsColor: 0x33475c },
  ];

  const peopleData = [
    {
      hPos: new THREE.Vector3(1.55, 0, -0.95), hLook: new THREE.Vector3(2.0, 0, -1.6),
      dPos: new THREE.Vector3(1.65, 0, -1.00), dLook: new THREE.Vector3(2.0, 0, -1.6),
    },
    {
      hPos: new THREE.Vector3(2.45, 0, -0.90), hLook: new THREE.Vector3(2.0, 0, -1.6),
      dPos: new THREE.Vector3(2.50, 0, -0.98), dLook: new THREE.Vector3(2.0, 0, -1.6),
    },
    {
      hPos: new THREE.Vector3(0.68, 0, -0.92), hLook: new THREE.Vector3(1.9, 0, -1.5),
      dPos: new THREE.Vector3(2.50, 0, 4.10), dLook: new THREE.Vector3(2.50, 0, 3.60),
    },
    {
      hPos: new THREE.Vector3(3.32, 0, -0.95), hLook: new THREE.Vector3(2.1, 0, -1.5),
      dPos: new THREE.Vector3(2.50, 0, 4.70), dLook: new THREE.Vector3(2.50, 0, 4.10),
    },
    {
      hPos: new THREE.Vector3(1.95, 0, -0.25), hLook: new THREE.Vector3(2.0, 0, -1.5),
      dPos: new THREE.Vector3(2.15, 0, 5.25), dLook: new THREE.Vector3(2.50, 0, 4.70),
    },
    {
      hPos: new THREE.Vector3(1.00, 0, -0.15), hLook: new THREE.Vector3(1.9, 0, -0.3),
      dPos: new THREE.Vector3(1.55, 0, 5.55), dLook: new THREE.Vector3(2.15, 0, 5.25),
    },
    {
      hPos: new THREE.Vector3(2.95, 0, -0.20), hLook: new THREE.Vector3(2.0, 0, -0.3),
      dPos: new THREE.Vector3(0.90, 0, 5.45), dLook: new THREE.Vector3(1.55, 0, 5.55),
    },
    {
      hPos: new THREE.Vector3(-0.15, 0, -0.45), hLook: new THREE.Vector3(1.8, 0, -1.1),
      dPos: new THREE.Vector3(0.45, 0, 4.95), dLook: new THREE.Vector3(0.90, 0, 5.45),
    },
    {
      hPos: new THREE.Vector3(2.15, 0, 4.15), hLook: new THREE.Vector3(2.50, 0, 3.60),
      dPos: new THREE.Vector3(0.20, 0, 4.30), dLook: new THREE.Vector3(0.45, 0, 4.95),
    },
    {
      hPos: new THREE.Vector3(3.05, 0, 4.22), hLook: new THREE.Vector3(2.50, 0, 3.60),
      dPos: new THREE.Vector3(0.05, 0, 3.65), dLook: new THREE.Vector3(0.20, 0, 4.30),
    },
  ];

  const people = peopleData.map((pd, i) => {
    const person = createPerson(personPalettes[i]);
    person.position.copy(pd.hPos);
    const hYaw = Math.atan2(pd.hLook.x - pd.hPos.x, pd.hLook.z - pd.hPos.z);
    const dYaw = Math.atan2(pd.dLook.x - pd.dPos.x, pd.dLook.z - pd.dPos.z);
    person.rotation.y = hYaw;
    worldRoot.add(person);
    return {
      mesh: person,
      hPos: pd.hPos,
      dPos: pd.dPos,
      hYaw,
      dYaw,
      moveDist: pd.hPos.distanceTo(pd.dPos),
      phase: i * 0.9,
    };
  });

  const islandColors = {
    grassHealthy: new THREE.Color(0x7cb852),
    grassDry: new THREE.Color(0xc9a26b),
    rockHealthy: new THREE.Color(0x7e5438),
    rockDry: new THREE.Color(0x9d7752),
    pathHealthy: new THREE.Color(0xd8c99e),
    pathDry: new THREE.Color(0xb89664),
    waterHealthy: new THREE.Color(0x2d98ee),
    waterDry: new THREE.Color(0x745134),
    hemiHealthy: new THREE.Color(0xd9ecff),
    hemiDry: new THREE.Color(0xffe1b8),
    keyHealthy: new THREE.Color(0xfff5e4),
    keyDry: new THREE.Color(0xffc98b),
  };

  const TRANSITION_SECONDS = 1.5;
  let stateT = 0;
  let targetT = 0;

  const sdg6 = sdgById.get(6);
  const relatedGoals = (sdg6?.related ?? [3, 4, 11]).map((id) => sdgById.get(id)).filter(Boolean);

  function renderRipplePills(isDry) {
    if (!rippleContainer) return;
    rippleContainer.innerHTML = relatedGoals
      .map(
        (g, idx) => `
        <span class="ripple-pill${isDry ? ' is-impacted' : ''}" style="transition-delay: ${idx * 65}ms;">
          <span class="ripple-dot"></span>
          <span>SDG ${g.id}: ${g.shortName}</span>
          <span class="ripple-arrow" aria-hidden="true">${isDry ? '↓' : '↑'}</span>
        </span>`
      )
      .join('');
  }
  renderRipplePills(false);

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let activeLandmark = null;
  let downPos = { x: 0, y: 0 };

  function hideTooltip() {
    activeLandmark = null;
    if (tooltipEl) tooltipEl.classList.remove('visible');
  }

  function renderTooltipContent() {
    if (!activeLandmark || !tooltipEl) return;
    const info = LANDMARK_INFO[activeLandmark];
    const isDry = targetT === 1;
    tooltipEl.innerHTML = `
      <div class="tooltip-header">
        <span class="tooltip-title">${info.name}</span>
        <span class="tooltip-badge${isDry ? ' dry' : ''}">${isDry ? 'Water Failure' : 'Healthy'}</span>
        <button class="tooltip-close" type="button" aria-label="Close tooltip">&times;</button>
      </div>
      <p class="tooltip-body">${isDry ? info.dry : info.healthy}</p>
      <p class="tooltip-compare"><strong>${isDry ? 'When healthy:' : 'If water fails:'}</strong> ${isDry ? info.healthy : info.dry}</p>
    `;
    tooltipEl.querySelector('.tooltip-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      hideTooltip();
    });
  }

  function showTooltip(landmarkId, clientX, clientY) {
    activeLandmark = landmarkId;
    renderTooltipContent();
    if (!tooltipEl) return;

    const rect = container.getBoundingClientRect();
    const pad = 16;
    const tipW = 268;
    const tipH = 148;
    const relX = THREE.MathUtils.clamp(clientX - rect.left + 14, pad, Math.max(pad, rect.width - tipW - pad));
    const relY = THREE.MathUtils.clamp(clientY - rect.top - tipH * 0.5, 68, Math.max(68, rect.height - tipH - 120));

    tooltipEl.style.left = `${relX}px`;
    tooltipEl.style.top = `${relY}px`;
    tooltipEl.classList.add('visible');

    const info = LANDMARK_INFO[landmarkId];
    if (info?.focusPos && info?.focusTarget) {
      animateCameraTo(info.focusPos, info.focusTarget, 0.9);
    }
  }

  function getHitLandmark(clientX, clientY) {
    const rect = islandRenderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, islandCamera);
    const hits = raycaster.intersectObjects(clickableLandmarks, true);
    if (!hits.length) return null;
    return hits[0].object.userData.landmarkId || null;
  }

  islandRenderer.domElement.addEventListener('pointerdown', (e) => {
    downPos = { x: e.clientX, y: e.clientY };
  });

  islandRenderer.domElement.addEventListener('pointermove', (e) => {
    const hit = getHitLandmark(e.clientX, e.clientY);
    container.classList.toggle('is-hovering-landmark', Boolean(hit));
  });

  islandRenderer.domElement.addEventListener('pointerup', (e) => {
    const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    if (moved > 6) return;
    const hit = getHitLandmark(e.clientX, e.clientY);
    if (hit) showTooltip(hit, e.clientX, e.clientY);
    else hideTooltip();
  });

  const HEALTHY_CAPTION = 'Clean water → good health → regular school';
  const DRY_CAPTION = 'Unsafe water → more illness → missed school';
  let captionTimeout = null;

  waterToggle.addEventListener('change', () => {
    const isDry = waterToggle.checked;
    targetT = isDry ? 1 : 0;

    renderRipplePills(isDry);
    renderTooltipContent();
    audio?.setMode(isDry ? 'dry' : 'water');

    if (isDry) animateCameraTo(DRY_CAM_POS, DRY_CAM_TARGET, 1.35);
    else animateCameraTo(DEFAULT_CAM_POS, DEFAULT_CAM_TARGET, 1.35);

    if (captionTimeout) clearTimeout(captionTimeout);
    stateCaption.classList.add('fading');
    captionTimeout = setTimeout(() => {
      stateCaption.textContent = isDry ? DRY_CAPTION : HEALTHY_CAPTION;
      stateCaption.classList.toggle('dry', isDry);
      stateCaption.classList.remove('fading');
    }, 180);
  });

  function applyIslandState(e, elapsed) {
    island.userData.grassMat.color.lerpColors(islandColors.grassHealthy, islandColors.grassDry, e);
    island.userData.rockMat.color.lerpColors(islandColors.rockHealthy, islandColors.rockDry, e);
    pathMat.color.lerpColors(islandColors.pathHealthy, islandColors.pathDry, e);

    hemiLight.color.lerpColors(islandColors.hemiHealthy, islandColors.hemiDry, e);
    keyLight.color.lerpColors(islandColors.keyHealthy, islandColors.keyDry, e);
    hemiLight.intensity = THREE.MathUtils.lerp(1.05, 0.78, e);
    keyLight.intensity = THREE.MathUtils.lerp(1.65, 1.15, e);

    const tData = tank.userData;
    const waterH = THREE.MathUtils.lerp(tData.healthyWaterH, tData.dryWaterH, e);
    tData.waterMesh.scale.y = waterH;
    tData.waterMat.color.lerpColors(islandColors.waterHealthy, islandColors.waterDry, e);
    tData.waterMat.roughness = THREE.MathUtils.lerp(0.24, 0.86, e);

    const flowFade = THREE.MathUtils.clamp(1.0 - e / 0.35, 0, 1);
    tData.streamMesh.visible = flowFade > 0.02;
    tData.puddleMesh.visible = flowFade > 0.02;
    if (flowFade > 0.02) {
      const ripple = 1.0 + Math.sin(elapsed * 5.0) * 0.05;
      tData.streamMesh.scale.set(flowFade, flowFade, flowFade);
      tData.streamMat.opacity = 0.9 * flowFade;
      tData.puddleMesh.scale.set(flowFade * ripple, 1, flowFade * ripple);
      tData.puddleMat.opacity = 0.92 * flowFade;
    }

    waterDrops.visible = flowFade > 0.02;
    if (waterDrops.visible) {
      dropMat.opacity = 0.85 * flowFade;
      const posAttr = dropGeo.attributes.position;
      for (let i = 0; i < DROP_COUNT; i++) {
        const m = dropMeta[i];
        const u = (elapsed * m.speed + m.phase) % 1;
        if (i < DROP_COUNT * 0.45) {
          posAttr.setXYZ(i, -4 + Math.cos(m.angle) * 0.06 * u, 0.76 * (1 - u * u), 1.56 + 0.06 * u);
        } else {
          posAttr.setXYZ(i, -4 + Math.cos(m.angle) * m.spread * u, 0.04 + Math.sin(u * Math.PI) * m.arcH, 1.62 + Math.sin(m.angle) * m.spread * u);
        }
      }
      posAttr.needsUpdate = true;
    }

    for (const r of rippleRings) {
      r.mesh.visible = flowFade > 0.02;
      if (r.mesh.visible) {
        const u = (elapsed * 0.65 + r.offset) % 1;
        const scale = 0.7 + u * 2.1;
        r.mesh.scale.set(scale, scale, 1);
        r.mat.opacity = (1 - u) * 0.55 * flowFade;
      }
    }

    dustParticles.visible = e > 0.05;
    if (dustParticles.visible) {
      dustMat.opacity = THREE.MathUtils.clamp((e - 0.05) * 0.68, 0, 0.62);
      const dAttr = dustGeo.attributes.position;
      for (let i = 0; i < DUST_COUNT; i++) {
        const s = dustSeeds[i];
        dAttr.setXYZ(
          i,
          s.baseX + Math.sin(elapsed * s.speed + s.phase) * 0.9,
          s.baseY + Math.sin(elapsed * s.speed * 0.7 + s.phase) * 0.35,
          s.baseZ + Math.cos(elapsed * s.speed * 0.8 + s.phase) * 0.8
        );
      }
      dAttr.needsUpdate = true;
    }

    for (const tree of trees) {
      const tr = tree.userData;
      tr.trunkMat.color.lerpColors(tr.trunkHealthyColor, tr.trunkDryColor, e);
      tr.leaves.forEach((leaf, idx) => {
        const delay = idx * 0.08;
        const localE = THREE.MathUtils.clamp((e - delay) / (1.0 - 0.16), 0, 1);
        const s = 1.0 - easeInOutCubic(localE);
        leaf.mesh.visible = s > 0.02;
        if (leaf.mesh.visible) {
          leaf.mesh.scale.setScalar(s);
          leaf.mat.color.lerpColors(leaf.healthyColor, leaf.dryColor, Math.min(1, localE * 1.25));
        }
      });
    }

    const moving = stateT > 0.001 && stateT < 0.999;
    for (const p of people) {
      if (!p.path) {
        const via = p.hPos.z < 1.4 && p.dPos.z > 3.6
          ? [new THREE.Vector3(0.4, 0, 0.8), new THREE.Vector3(0.4, 0, 4)]
          : [];
        const pts = [p.hPos, ...via, p.dPos];
        p.path = new THREE.CurvePath();
        pts.slice(1).forEach((b, i) => p.path.add(new THREE.LineCurve3(pts[i], b)));
      }
      const { x, z } = p.mesh.position;
      p.path.getPoint(e, p.mesh.position);
      const dx = p.mesh.position.x - x;
      const dz = p.mesh.position.z - z;

      if (moving && p.moveDist > 0.4) {
        p.mesh.position.y = Math.abs(Math.sin(elapsed * 10.5 + p.phase)) * 0.065;
        const dirX = targetT === 1 ? p.dPos.x - p.hPos.x : p.hPos.x - p.dPos.x;
        const dirZ = targetT === 1 ? p.dPos.z - p.hPos.z : p.hPos.z - p.dPos.z;
        const walkYaw = Math.hypot(dx, dz) > 0.001 ? Math.atan2(dx, dz) : Math.atan2(dirX, dirZ);
        p.mesh.rotation.y = lerpAngle(p.mesh.rotation.y, walkYaw, 0.16);
      } else {
        p.mesh.position.y = Math.sin(elapsed * 1.8 + p.phase) * 0.008;
        const restYaw = lerpAngle(p.hYaw, p.dYaw, e);
        p.mesh.rotation.y = lerpAngle(p.mesh.rotation.y, restYaw, moving ? 0.12 : 1.0);
      }
    }
  }

  const islandBaseDist = islandCamera.position.distanceTo(islandControls.target);
  let islandInitialFramed = false;

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;

    islandCamera.aspect = w / h;
    const fitScale = islandCamera.aspect < 1.15 ? 1.15 / Math.max(islandCamera.aspect, 0.55) : 1.0;
    islandControls.minDistance = 12 * Math.min(fitScale, 1.35);
    islandControls.maxDistance = 52 * Math.max(fitScale, 1.0);
    islandCamera.updateProjectionMatrix();
    islandRenderer.setSize(w, h);
  }

  function ensureInitialFraming() {
    if (islandInitialFramed) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;

    islandInitialFramed = true;
    if (islandCamera.aspect < 1.15) {
      const dir = islandCamera.position.clone().sub(islandControls.target).normalize();
      islandCamera.position.copy(islandControls.target).addScaledVector(
        dir,
        islandBaseDist * (1.15 / Math.max(islandCamera.aspect, 0.65))
      );
      islandControls.update();
    }
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  applyIslandState(0, 0);

  return {
    id: 'island',
    viewId: 'view-island',
    sdgId: 6,
    resize,
    onEnter() {
      resize();
      ensureInitialFraming();
      audio?.setMode(waterToggle.checked ? 'dry' : 'water');
    },
    onLeave() {
      hideTooltip();
      cancelCameraTween();
      audio?.setMode('off');
    },
    onEscape() {
      if (activeLandmark) {
        hideTooltip();
        return;
      }
      if (onBack) onBack();
    },
    update(dt, elapsed) {
      if (stateT !== targetT) {
        const delta = dt / TRANSITION_SECONDS;
        stateT = stateT < targetT ? Math.min(targetT, stateT + delta) : Math.max(targetT, stateT - delta);
      }

      if (camTween) {
        camTween.elapsed += dt;
        const u = Math.min(1, camTween.elapsed / camTween.duration);
        const k = easeInOutCubic(u);
        islandCamera.position.lerpVectors(camTween.startPos, camTween.endPos, k);
        islandControls.target.lerpVectors(camTween.startTarget, camTween.endTarget, k);
        if (u >= 1) camTween = null;
      }

      const eased = easeInOutCubic(stateT);
      applyIslandState(eased, elapsed);
      worldRoot.position.y = Math.sin(elapsed * 0.75) * 0.06;

      islandControls.update();
      islandRenderer.render(islandScene, islandCamera);
    },
  };
}
