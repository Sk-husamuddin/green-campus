import { createWaterScene } from './waterScene.js';
import { createWorldScene, WORLD_SDG_IDS } from './worldScene.js';

/**
 * Lazy-initialized registry of interactive SDG scenes.
 * Each WebGL scene is instantiated only on first visit to save GPU memory
 * and stay well within browser WebGL context limits.
 */
export const SCENE_ENTRIES = [
  { id: 'world', viewId: 'view-world', sdgIds: WORLD_SDG_IDS, create: createWorldScene },
  {
    id: 'island',
    viewId: 'view-island',
    sdgId: 6,
    create: createWaterScene,
  },
];

export function createScenes({ onBack, audio }) {
  const entryById = new Map();
  const instances = new Map();
  const sceneIdBySdg = new Map();

  for (const entry of SCENE_ENTRIES) {
    entryById.set(entry.id, entry);
    for (const id of entry.sdgIds ?? [entry.sdgId]) {
      sceneIdBySdg.set(id, entry.id);
    }
  }

  function getOrCreateScene(id) {
    if (instances.has(id)) return instances.get(id);
    const entry = entryById.get(id);
    if (!entry) return null;
    const instance = entry.create({ onBack, audio });
    instances.set(id, instance);
    return instance;
  }

  return {
    getScene: (id) => instances.get(id) ?? null,
    getOrCreateScene,
    getSceneIdForSdg: (sdgId) => sceneIdBySdg.get(sdgId) ?? null,
    getInitializedScenes: () => Array.from(instances.values()),
    getViewMap: () =>
      Object.fromEntries(SCENE_ENTRIES.map((entry) => [entry.id, entry.viewId])),
  };
}
