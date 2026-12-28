import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sdgById } from '../data/sdgs.js';
import { mat, enableShadows } from '../models/helpers.js';
import { createIsland } from '../models/island.js';
import { createSchool } from '../models/school.js';
import { createClinic } from '../models/clinic.js';
import { createTree } from '../models/tree.js';
import { createPerson } from '../models/person.js';

export const WORLD_SDG_IDS = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const R = 8.2;
const RING = [4, 2, 1, 15, 14, 13, 16, 3, 7, 12, 9, 8];
const DRY = new THREE.Color(0xc9a26b);
const DUSK = new THREE.Color(0xffb877);
const DULL = new THREE.Color(0x6b625a);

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

const TEXT = {
  1: ['Safe homes help families thrive.', 'Homes fall into disrepair and families struggle.'],
  2: ['The food garden feeds the village.', 'Crops wither and people go hungry.'],
  3: ['The clinic keeps everyone healthy.', 'The clinic cannot care for the sick.'],
  4: ['Every child can learn at school.', 'The school closes and learning stops.'],
  5: ['Girls and boys learn together.', 'Girls are kept away from school.'],
  7: ['Solar panels give clean, steady power.', 'The power fails and lights go out.'],
  8: ['Fair work supports families.', 'Workshops shut and jobs are lost.'],
  9: ['Good infrastructure drives new ideas.', 'Broken infrastructure stalls progress.'],
  10: ['A shared, ramped plaza welcomes everyone.', 'Some people are shut out.'],
  11: ['The whole village works together.', 'The whole village suffers.'],
  12: ['Waste is sorted and reused.', 'Waste piles up unused.'],
  13: ['Wind power cuts pollution.', 'Clean energy stalls and climate risk grows.'],
  14: ['Clean water keeps fish healthy.', 'Polluted water harms sea life.'],
  15: ['Trees protect soil and wildlife.', 'The forest dries and habitats vanish.'],
  16: ['The community hall stands for fair rules.', 'Trust breaks down and the hall closes.'],
  17: ['Partners share skills and support.', 'Cooperation breaks apart.'],
};

const LANDMARK_TITLES = {
  1: 'Family Homes',
  2: 'Village Food Garden',
  3: 'Village Health Clinic',
  4: 'Community School',
  7: 'Solar Power Array',
  8: 'Local Market & Workshop',
  9: 'Innovation & Infrastructure Hub',
  10: 'Accessible Village Plaza',
  12: 'Recycling & Sorting Station',
  13: 'Clean Wind Turbine',
  14: 'Freshwater Pond & Aquatic Life',
  15: 'Community Forest & Wildlife',
  16: 'Community Hall',
  17: 'Global Partnership Monument',
};

const add = (g, geo, color, x, y, z) => {
  const m = new THREE.Mesh(geo, mat(color));
  m.position.set(x, y, z);
  g.add(m);
  return m;
};
const box = (g, w, h, d, c, x = 0, y = h / 2, z = 0) => add(g, new THREE.BoxGeometry(w, h, d), c, x, y, z);
const cyl = (g, a, b, h, c, x = 0, y = h / 2, z = 0, s = 12) => add(g, new THREE.CylinderGeometry(a, b, h, s), c, x, y, z);
const roof = (g, r, h, c, x, y) => { cyl(g, 0, r, h, c, x, y, 0, 4).rotation.y = Math.PI / 4; };

const BUILD = {
  1: (g) => [-0.85, 0.85].forEach((x) => {
    box(g, 1.1, 0.8, 1, 0xefe3c8, x);
    roof(g, 0.95, 0.6, 0xc26345, x, 1.1);
    box(g, 0.25, 0.45, 0.05, 0x6f4a32, x, 0.23, 0.52);
  }),
  2: (g) => [-0.9, 0, 0.9].forEach((x) => {
    box(g, 0.6, 0.2, 2, 0x8a613c, x);
    [-0.7, -0.23, 0.23, 0.7].forEach((z) => cyl(g, 0, 0.2, 0.4, 0x4ca64a, x, 0.4, z, 6));
  }),
  3: (g) => g.add(createClinic()),
  4: (g) => g.add(createSchool()),
  7: (g) => [-1, 0, 1].forEach((x) => {
    box(g, 0.1, 0.6, 0.1, 0x6e7d8c, x);
    box(g, 0.85, 0.08, 1.1, 0x1e5ca6, x, 0.65).rotation.x = 0.5;
  }),
  8: (g) => {
    box(g, 2.5, 1.1, 1.5, 0xede2d4);
    box(g, 2.7, 0.2, 1.7, 0x9f3b4a, 0, 1.2);
    for (let i = 0; i < 5; i++) box(g, 0.5, 0.08, 0.6, i % 2 ? 0xf5ebe0 : 0xc8553d, i * 0.5 - 1, 0.9, 1);
  },
  9: (g) => {
    box(g, 2.4, 1, 1.6, 0xd5dde6);
    box(g, 0.9, 0.5, 1.2, 0x38bdf8, -0.6, 1.25);
    cyl(g, 0.18, 0.24, 1.6, 0x8b96a5, 0.7, 1.8);
  },
  10: (g) => {
    cyl(g, 2.6, 2.7, 0.06, 0xd8c99e, 0, 0.03, 0, 24);
    box(g, 1, 0.06, 1.4, 0xfbbf24, 0, 0.07, 1.8);
  },
  12: (g) => [0x3b82f6, 0x22c55e, 0xf59e0b].forEach((c, i) => {
    box(g, 0.7, 0.9, 0.7, c, (i - 1) * 0.9);
    box(g, 0.8, 0.12, 0.8, 0x475569, (i - 1) * 0.9, 0.96);
  }),
  13: (g) => {
    cyl(g, 0.1, 0.18, 3.2, 0xe6eef5);
    const rotor = new THREE.Group();
    rotor.position.set(0, 3.2, 0.2);
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI * 2) / 3;
      box(arm, 0.16, 1.4, 0.05, 0xf8fafc, 0, 0.7);
      rotor.add(arm);
    }
    g.add(rotor);
    g.userData.rotor = rotor;
  },
  14: (g) => {
    cyl(g, 1.6, 1.7, 0.12, 0xd6c49d, 0, 0.06, 0, 16);
    cyl(g, 1.35, 1.35, 0.06, 0x1ea8c7, 0, 0.14, 0, 16);
    const fish = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const x = Math.cos(i * 1.57) * 0.7;
      const z = Math.sin(i * 1.57) * 0.7;
      cyl(fish, 0, 0.12, 0.4, 0xfb923c, x, 0.24, z, 5).rotation.set(Math.PI / 2, Math.atan2(z, -x), 0, 'YXZ');
    }
    g.add(fish);
    g.userData.fish = fish;
  },
  15: (g) => [[-0.9, -0.5], [0.9, -0.6], [0, 0.8]].forEach(([x, z]) => {
    const tree = createTree();
    tree.position.set(x, 0, z);
    g.add(tree);
  }),
  16: (g) => {
    box(g, 2.8, 0.15, 1.9, 0xc0b9aa);
    box(g, 2.4, 1.2, 1.3, 0xf0e9d8, 0, 0.75, -0.2);
    [-1, -0.35, 0.35, 1].forEach((x) => cyl(g, 0.08, 0.08, 1.2, 0xffffff, x, 0.75, 0.7));
    box(g, 2.8, 0.15, 1.9, 0xe0d6c0, 0, 1.42);
    roof(g, 1.9, 0.7, 0x3a5a78, 0, 1.85);
  },
  17: (g) => {
    cyl(g, 0.4, 0.55, 0.7, 0x9aa4b2);
    add(g, new THREE.IcosahedronGeometry(0.55, 1), 0x2568ab, 0, 1.25, 0);
    add(g, new THREE.TorusGeometry(0.8, 0.05, 6, 32), 0x32c36b, 0, 1.25, 0).rotation.x = 1.2;
  },
};

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,190,90,0.8)');
  grad.addColorStop(0.7, 'rgba(255,170,60,0.4)');
  grad.addColorStop(1, 'rgba(255,170,60,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function createWorldScene({ onBack, audio }) {
  const $ = (name) => document.getElementById(`world-${name}`);
  const host = $('canvas-container');
  const toggle = $('toggle');
  const caption = $('caption');
  const rippleContainer = $('ripple-pills');
  const tooltipEl = $('tooltip');
  $('back-btn').addEventListener('click', () => onBack());

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xd9ecff, 0x5c4a38, 1.2);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff5e4, 1.6);
  sun.position.set(-14, 24, 15);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 });
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.maxPolarAngle = 1.5;

  let camTween = null;
  function cancelCameraTween() {
    camTween = null;
  }
  function animateCameraTo(targetPos, targetLook, duration = 1.1) {
    camTween = {
      startPos: camera.position.clone(),
      endPos: targetPos.clone(),
      startTarget: controls.target.clone(),
      endTarget: targetLook.clone(),
      elapsed: 0,
      duration,
    };
  }
  controls.addEventListener('start', cancelCameraTween);

  const island = createIsland();
  island.scale.set(1.4, 1, 1.4);
  scene.add(island);

  const items = {};
  const clickableGroups = [];
  Object.entries(BUILD).forEach(([key, build]) => {
    const g = new THREE.Group();
    build(g);
    enableShadows(g);
    const idNum = Number(key);
    g.traverse((o) => {
      o.userData.landmarkSdgId = idNum;
    });
    const i = RING.indexOf(idNum);
    if (i >= 0) {
      const a = (i * Math.PI) / 6;
      g.position.set(R * Math.sin(a), 0, R * Math.cos(a));
      g.rotation.y = a + Math.PI;
    }
    scene.add(g);
    clickableGroups.push(g);
    const mats = new Set();
    g.traverse((o) => o.isMesh && mats.add(o.material));
    items[key] = { g, mats: [...mats].map((m) => ({ m, ok: m.color.clone(), bad: m.color.clone().lerp(DULL, 0.75) })) };
  });

  const MOTE_COUNT = 55;
  const motePositions = new Float32Array(MOTE_COUNT * 3);
  const moteSeeds = [];
  for (let i = 0; i < MOTE_COUNT; i++) {
    const r = Math.sqrt(Math.random()) * 10.5;
    const th = Math.random() * Math.PI * 2;
    moteSeeds.push({
      x: Math.cos(th) * r,
      z: Math.sin(th) * r,
      y: 0.6 + Math.random() * 4.2,
      speed: 0.3 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
    });
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    map: createSoftParticleTexture('rgba(205,255,220,0.9)', 'rgba(82,216,144,0.35)'),
    size: 0.34,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const breezeMotes = new THREE.Points(moteGeo, moteMat);
  scene.add(breezeMotes);

  const DUST_COUNT = 85;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustSeeds = [];
  for (let i = 0; i < DUST_COUNT; i++) {
    const r = Math.sqrt(Math.random()) * 10.8;
    const th = Math.random() * Math.PI * 2;
    dustSeeds.push({
      x: Math.cos(th) * r,
      z: Math.sin(th) * r,
      y: 0.4 + Math.random() * 4.5,
      speed: 0.45 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
    });
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: createSoftParticleTexture('rgba(236,195,135,0.85)', 'rgba(198,142,84,0.35)'),
    size: 0.56,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const dustParticles = new THREE.Points(dustGeo, dustMat);
  scene.add(dustParticles);

  const students = [0, 1, 2, 3, 4, 5].map((i) => {
    const girl = i % 2 === 0;
    const p = createPerson({ shirtColor: girl ? 0xd96e43 : 0x3e83b8 });
    if (girl) add(p, new THREE.ConeGeometry(0.17, 0.2, 8), 0xc45c7a, 0, 0.24, 0);
    p.position.set(i * 0.5 - 1.25, 0, 6);
    scene.add(p);
    return { p, girl };
  });
  const villagers = [0xcf4e3f, 0x42997a, 0xd99b38, 0x7a62a8, 0x3b91a6, 0x5b9b49].map((shirtColor, i) => {
    const p = createPerson({ shirtColor });
    const a = i * 1.047 + 0.5;
    p.position.set(3.6 * Math.sin(a), 0, 3.6 * Math.cos(a));
    scene.add(p);
    return { p, a };
  });

  const walkers = RING.filter((id) => id !== 4).map((id, n) => {
    const p = createPerson({ shirtColor: [0xcf4e3f, 0x3e83b8, 0xd99b38, 0x42997a][n % 4] });
    scene.add(p);
    return { p, id, phase: n };
  });

  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  glow.rotation.x = -Math.PI / 2;
  scene.add(glow);

  let current = 11;
  let t = 0;
  let target = 0;

  function renderRipplePills() {
    if (!rippleContainer) return;
    const goal = sdgById.get(current);
    const related = (goal?.related ?? []).map((id) => sdgById.get(id)).filter(Boolean);
    const isFail = target === 1;
    rippleContainer.innerHTML = related
      .map(
        (g, idx) => `
        <span class="ripple-pill${isFail ? ' is-impacted' : ''}" style="transition-delay: ${idx * 65}ms;">
          <span class="ripple-dot"></span>
          <span>SDG ${g.id}: ${g.shortName}</span>
          <span class="ripple-arrow" aria-hidden="true">${isFail ? '↓' : '↑'}</span>
        </span>`
      )
      .join('');
  }

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let activeLandmarkId = null;
  let downPos = { x: 0, y: 0 };

  function hideTooltip() {
    activeLandmarkId = null;
    if (tooltipEl) tooltipEl.classList.remove('visible');
  }

  function renderTooltipContent() {
    if (!activeLandmarkId || !tooltipEl) return;
    const title = LANDMARK_TITLES[activeLandmarkId] || `SDG ${activeLandmarkId} Landmark`;
    const pair = TEXT[activeLandmarkId] || TEXT[current];
    const isFail = target === 1;
    tooltipEl.innerHTML = `
      <div class="tooltip-header">
        <span class="tooltip-title">${title}</span>
        <span class="tooltip-badge${isFail ? ' dry' : ''}">${isFail ? 'Service Failure' : 'Healthy'}</span>
        <button class="tooltip-close" type="button" aria-label="Close tooltip">&times;</button>
      </div>
      <p class="tooltip-body">${isFail ? pair[1] : pair[0]}</p>
      <p class="tooltip-compare"><strong>${isFail ? 'When healthy:' : 'If services fail:'}</strong> ${isFail ? pair[0] : pair[1]}</p>
    `;
    tooltipEl.querySelector('.tooltip-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      hideTooltip();
    });
  }

  function showTooltip(sdgId, clientX, clientY) {
    activeLandmarkId = sdgId;
    renderTooltipContent();
    if (!tooltipEl) return;

    const rect = host.getBoundingClientRect();
    const pad = 16;
    const tipW = 268;
    const tipH = 148;
    const relX = THREE.MathUtils.clamp(clientX - rect.left + 14, pad, Math.max(pad, rect.width - tipW - pad));
    const relY = THREE.MathUtils.clamp(clientY - rect.top - tipH * 0.5, 68, Math.max(68, rect.height - tipH - 120));

    tooltipEl.style.left = `${relX}px`;
    tooltipEl.style.top = `${relY}px`;
    tooltipEl.classList.add('visible');

    const item = items[sdgId];
    if (item) {
      const pos = item.g.position;
      const radial = pos.length() > 0.1 ? pos.clone().normalize() : new THREE.Vector3(0, 0, 1);
      const camPos = pos.clone().addScaledVector(radial, -9.5).add(new THREE.Vector3(0, 7.2, 0));
      animateCameraTo(camPos, pos.clone().add(new THREE.Vector3(0, 0.8, 0)), 0.9);
    }
  }

  function getHitLandmark(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(clickableGroups, true);
    if (!hits.length) return null;
    return hits[0].object.userData.landmarkSdgId || null;
  }

  renderer.domElement.addEventListener('pointerdown', (e) => {
    downPos = { x: e.clientX, y: e.clientY };
  });

  renderer.domElement.addEventListener('pointermove', (e) => {
    const hit = getHitLandmark(e.clientX, e.clientY);
    host.classList.toggle('is-hovering-landmark', Boolean(hit));
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    if (moved > 6) return;
    const hit = getHitLandmark(e.clientX, e.clientY);
    if (hit) showTooltip(hit, e.clientX, e.clientY);
    else hideTooltip();
  });

  function showText() {
    const goal = sdgById.get(current);
    $('title').textContent = `SDG ${goal.id}: ${goal.name}`;
    caption.textContent = TEXT[current][target];
    caption.classList.toggle('dry', target === 1);
    renderRipplePills();
    renderTooltipContent();
  }

  function computeCameraForGoal(isFailureZoom = false) {
    const focus = current === 5 ? 4 : current;
    const i = RING.indexOf(focus);
    const zoomScale = isFailureZoom ? 0.84 : 1.0;
    if (i < 0) {
      const wide = current === 11;
      const distY = (wide ? 22 : 10) * zoomScale;
      const distZ = (wide ? 28 : 13) * zoomScale;
      return {
        target: new THREE.Vector3(0, 0, 0),
        pos: new THREE.Vector3(isFailureZoom ? 4 : 0, distY, distZ),
      };
    }
    const a = (i * Math.PI) / 6;
    const offset = isFailureZoom ? 8.8 : 11.0;
    const height = isFailureZoom ? 7.4 : 9.0;
    return {
      target: new THREE.Vector3(R * Math.sin(a), 0.4, R * Math.cos(a)),
      pos: new THREE.Vector3((R - offset) * Math.sin(a), height, (R - offset) * Math.cos(a)),
    };
  }

  toggle.addEventListener('change', () => {
    target = toggle.checked ? 1 : 0;
    showText();
    audio?.setMode(target ? 'dry' : 'calm');
    const camGoal = computeCameraForGoal(target === 1);
    animateCameraTo(camGoal.pos, camGoal.target, 1.2);
  });

  function frame(animate = false) {
    const focus = current === 5 ? 4 : current;
    const camGoal = computeCameraForGoal(false);
    if (animate) {
      animateCameraTo(camGoal.pos, camGoal.target, 0.9);
    } else {
      cancelCameraTween();
      controls.target.copy(camGoal.target);
      camera.position.copy(camGoal.pos);
    }
    const p = items[focus] ? items[focus].g.position : new THREE.Vector3();
    glow.visible = current !== 11;
    glow.position.set(p.x, 0.1, current === 5 ? 6 : p.z);
    glow.scale.setScalar(current === 11 ? 23 : current === 10 ? 7 : 5);
    controls.update();
  }

  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.fov = w / h < 1.15 ? 62 : 40;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  return {
    id: 'world',
    viewId: 'view-world',
    resize,
    onEnter(sdgId) {
      current = WORLD_SDG_IDS.includes(sdgId) ? sdgId : 11;
      toggle.checked = false;
      t = 0;
      target = 0;
      hideTooltip();
      showText();
      resize();
      frame(false);
      audio?.setMode('calm');
    },
    onLeave() {
      hideTooltip();
      cancelCameraTween();
      audio?.setMode('off');
    },
    onEscape() {
      if (activeLandmarkId) {
        hideTooltip();
        return;
      }
      onBack();
    },
    update(dt, elapsed) {
      t = THREE.MathUtils.clamp(t + (target ? dt : -dt) / 1.5, 0, 1);
      const e = t * t * (3 - 2 * t);

      if (camTween) {
        camTween.elapsed += dt;
        const u = Math.min(1, camTween.elapsed / camTween.duration);
        const k = easeInOutCubic(u);
        camera.position.lerpVectors(camTween.startPos, camTween.endPos, k);
        controls.target.lerpVectors(camTween.startTarget, camTween.endTarget, k);
        if (u >= 1) camTween = null;
      }

      for (const [key, item] of Object.entries(items)) {
        const id = Number(key);
        const lit = current === 11 || id === current || (current === 5 && id === 4);
        const fail = lit && current !== 5 ? e : 0;
        for (const { m, ok, bad } of item.mats) {
          m.color.lerpColors(ok, bad, fail);
          m.emissive.setHex(lit ? 0xff9a3c : 0);
          m.emissiveIntensity = current === 11 ? 0.06 : 0.14;
        }
        item.g.scale.y = 1 - 0.18 * fail;
      }
      const spin = current === 13 || current === 11 ? 2 - 1.8 * e : 2;
      items[13].g.userData.rotor.rotation.z -= dt * spin;
      const away = [4, 5, 11].includes(current) ? e : 0;
      const calm = 1 - 0.8 * e;
      villagers.forEach((v, n) => {
        v.a += dt * 0.22 * calm;
        v.p.position.set(3.6 * Math.sin(v.a), Math.abs(Math.sin(v.a * 30 + n)) * 0.06, 3.6 * Math.cos(v.a));
        v.p.rotation.y = v.a + Math.PI / 2;
      });
      walkers.forEach((w) => {
        const item = items[w.id].g;
        w.phase += dt * (current === 11 || w.id === current ? calm : 1);
        w.p.position
          .set(Math.sin(w.phase * 0.8) * 1.2, Math.abs(Math.sin(w.phase * 8)) * 0.07, 2.3)
          .applyAxisAngle(THREE.Object3D.DEFAULT_UP, item.rotation.y)
          .add(item.position);
        w.p.rotation.y = item.rotation.y + Math.sign(Math.cos(w.phase * 0.8)) * Math.PI / 2;
      });
      students.forEach(({ p, girl }, n) => {
        const stays = current === 5 && !girl;
        const walks = away > 0 && t > 0 && t < 1 && !stays;
        p.position.z = 6 - 1.2 * (stays ? 0 : away);
        p.position.y = Math.abs(Math.sin(elapsed * (walks ? 11 : 2) + n)) * (walks ? 0.08 : 0.02);
        p.rotation.y = walks && target ? Math.PI : 0;
      });
      items[2].g.children.forEach((c, n) => {
        if (c.geometry.parameters.radiusTop === 0) c.rotation.z = Math.sin(elapsed * 2 + n) * 0.12 * calm;
      });
      items[15].g.children.forEach((c, n) => (c.rotation.z = Math.sin(elapsed * 1.5 + n) * 0.06 * calm));
      items[14].g.userData.fish.rotation.y += dt * 0.9 * calm;
      items[17].g.children[2].rotation.y += dt * 0.9 * calm;

      const dry = current === 5 ? 0 : 0.7 * e;
      island.userData.grassMat.color.set(0x7cb852).lerp(DRY, dry);
      sun.color.set(0xfff5e4).lerp(DUSK, dry);
      sun.intensity = THREE.MathUtils.lerp(1.6, 1.08, e);
      hemi.intensity = THREE.MathUtils.lerp(1.2, 0.82, e);
      glow.material.color.setRGB(1, 1 - 0.5 * e, 1 - 0.6 * e);

      const healthyFade = THREE.MathUtils.clamp(1 - e * 1.2, 0, 1);
      breezeMotes.visible = healthyFade > 0.02;
      if (breezeMotes.visible) {
        moteMat.opacity = 0.55 * healthyFade;
        const mAttr = moteGeo.attributes.position;
        for (let i = 0; i < MOTE_COUNT; i++) {
          const s = moteSeeds[i];
          mAttr.setXYZ(
            i,
            s.x + Math.sin(elapsed * s.speed + s.phase) * 0.7,
            s.y + Math.sin(elapsed * s.speed * 0.8 + s.phase) * 0.35,
            s.z + Math.cos(elapsed * s.speed + s.phase) * 0.7
          );
        }
        mAttr.needsUpdate = true;
      }

      dustParticles.visible = e > 0.05;
      if (dustParticles.visible) {
        dustMat.opacity = THREE.MathUtils.clamp((e - 0.05) * 0.65, 0, 0.58);
        const dAttr = dustGeo.attributes.position;
        for (let i = 0; i < DUST_COUNT; i++) {
          const s = dustSeeds[i];
          dAttr.setXYZ(
            i,
            s.x + Math.sin(elapsed * s.speed + s.phase) * 1.1,
            s.y + Math.sin(elapsed * s.speed * 0.7 + s.phase) * 0.4,
            s.z + Math.cos(elapsed * s.speed * 0.85 + s.phase) * 1.0
          );
        }
        dAttr.needsUpdate = true;
      }

      controls.update();
      renderer.render(scene, camera);
    },
  };
}
