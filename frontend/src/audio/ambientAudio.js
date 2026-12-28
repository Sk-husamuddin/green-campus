// ==================================================================
// Procedural Web Audio API Ambient Sound Engine (Zero external assets)
// Modes: 'off' | 'water' | 'calm' | 'dry'
// ==================================================================
const STORAGE_KEY = 'sdg_audio_muted';

function readInitialMuted() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function createAmbientAudio() {
  let ctx = null;
  let masterGain = null;
  let waterGain = null;
  let dryGain = null;
  let waterFilter = null;
  let initialized = false;

  let muted = readInitialMuted();
  let currentMode = 'off';
  const listeners = new Set();

  function notify() {
    for (const cb of listeners) cb({ muted, mode: currentMode });
  }

  function ensureGraph() {
    if (initialized) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      ctx = new AudioCtx();
    } catch {
      return false;
    }

    const duration = 3;
    const bufferSize = ctx.sampleRate * duration;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
      b6 = white * 0.115926;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 1;
    masterGain.connect(ctx.destination);

    waterFilter = ctx.createBiquadFilter();
    waterFilter.type = 'bandpass';
    waterFilter.frequency.value = 640;
    waterFilter.Q.value = 0.75;

    const waterSmooth = ctx.createBiquadFilter();
    waterSmooth.type = 'lowpass';
    waterSmooth.frequency.value = 1350;

    waterGain = ctx.createGain();
    waterGain.gain.value = 0;

    const waterLfo = ctx.createOscillator();
    waterLfo.frequency.value = 0.32;
    const waterLfoDepth = ctx.createGain();
    waterLfoDepth.gain.value = 140;
    waterLfo.connect(waterLfoDepth);
    waterLfoDepth.connect(waterFilter.frequency);

    noise.connect(waterFilter);
    waterFilter.connect(waterSmooth);
    waterSmooth.connect(waterGain);
    waterGain.connect(masterGain);

    const dryFilter = ctx.createBiquadFilter();
    dryFilter.type = 'bandpass';
    dryFilter.frequency.value = 260;
    dryFilter.Q.value = 2.4;

    dryGain = ctx.createGain();
    dryGain.gain.value = 0;

    const dryLfo = ctx.createOscillator();
    dryLfo.frequency.value = 0.17;
    const dryLfoDepth = ctx.createGain();
    dryLfoDepth.gain.value = 95;
    dryLfo.connect(dryLfoDepth);
    dryLfoDepth.connect(dryFilter.frequency);

    noise.connect(dryFilter);
    dryFilter.connect(dryGain);
    dryGain.connect(masterGain);

    noise.start();
    waterLfo.start();
    dryLfo.start();

    initialized = true;
    return true;
  }

  function applyTargets(fadeSeconds = 0.65) {
    if (!initialized || !ctx) return;
    const now = ctx.currentTime;

    const targetMaster = muted ? 0 : 1;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value, now);
    masterGain.gain.linearRampToValueAtTime(targetMaster, now + 0.25);

    let targetWater = 0;
    let targetDry = 0;
    let targetFreq = 640;

    if (currentMode === 'water') {
      targetWater = 0.42;
      targetFreq = 680;
    } else if (currentMode === 'calm') {
      targetWater = 0.22;
      targetFreq = 460;
    } else if (currentMode === 'dry') {
      targetDry = 0.36;
    }

    waterFilter.frequency.cancelScheduledValues(now);
    waterFilter.frequency.setValueAtTime(waterFilter.frequency.value, now);
    waterFilter.frequency.linearRampToValueAtTime(targetFreq, now + fadeSeconds);

    waterGain.gain.cancelScheduledValues(now);
    waterGain.gain.setValueAtTime(waterGain.gain.value, now);
    waterGain.gain.linearRampToValueAtTime(targetWater, now + fadeSeconds);

    dryGain.gain.cancelScheduledValues(now);
    dryGain.gain.setValueAtTime(dryGain.gain.value, now);
    dryGain.gain.linearRampToValueAtTime(targetDry, now + fadeSeconds);
  }

  function unlock() {
    if (!ensureGraph()) return;
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    applyTargets(0.45);
  }

  function setMode(mode) {
    currentMode = mode;
    if (mode !== 'off' && !muted) {
      unlock();
    } else if (initialized) {
      applyTargets(0.55);
    }
    notify();
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    try {
      localStorage.setItem(STORAGE_KEY, String(muted));
    } catch {
      // Ignore storage failures
    }
    if (!muted) {
      unlock();
    } else if (initialized) {
      applyTargets(0.25);
    }
    notify();
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  return {
    unlock,
    setMode,
    setMuted,
    toggleMute,
    isMuted: () => muted,
    getMode: () => currentMode,
    onChange(cb) {
      listeners.add(cb);
      cb({ muted, mode: currentMode });
      return () => listeners.delete(cb);
    },
  };
}
