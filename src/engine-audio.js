/** 纯 Web Audio API 合成多层次 F1 涡轮引擎、轮胎啸叫、风噪、路肩与 CO₂ 发射音效。 */
export function createEngineAudio() {
  let ctx = null;
  let master = null;
  let engineGain = null;
  let oscMain = null;
  let oscHarm = null;
  let oscSub = null;
  let oscTurbo = null;
  let turboGain = null;
  let engineFilter = null;
  let kerbGain = null;
  let kerbOsc = null;
  let tireGain = null;
  let tireFilter = null;
  let windGain = null;
  let noiseSource = null;
  let muted = false;
  let engineRunning = false;

  function ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.34;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function startEngine() {
    const audio = ensureContext();
    if (!audio || engineRunning) return;
    engineRunning = true;

    engineFilter = audio.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 620;
    engineFilter.Q.value = 3.4;

    engineGain = audio.createGain();
    engineGain.gain.value = 0.0001;

    oscMain = audio.createOscillator();
    oscMain.type = 'sawtooth';
    oscMain.frequency.value = 110;

    oscHarm = audio.createOscillator();
    oscHarm.type = 'triangle';
    oscHarm.frequency.value = 220;

    oscSub = audio.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.value = 55;

    // 涡轮增压高频轻哨
    oscTurbo = audio.createOscillator();
    oscTurbo.type = 'sine';
    oscTurbo.frequency.value = 1400;
    turboGain = audio.createGain();
    turboGain.gain.value = 0.0001;

    const harmGain = audio.createGain();
    harmGain.gain.value = 0.44;
    const subGain = audio.createGain();
    subGain.gain.value = 0.56;

    oscMain.connect(engineFilter);
    oscHarm.connect(harmGain);
    harmGain.connect(engineFilter);
    oscSub.connect(subGain);
    subGain.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    oscTurbo.connect(turboGain);
    turboGain.connect(master);

    // 路肩低频震动声
    kerbOsc = audio.createOscillator();
    kerbOsc.type = 'square';
    kerbOsc.frequency.value = 38;
    const kerbFilter = audio.createBiquadFilter();
    kerbFilter.type = 'lowpass';
    kerbFilter.frequency.value = 115;
    kerbGain = audio.createGain();
    kerbGain.gain.value = 0.0001;
    kerbOsc.connect(kerbFilter);
    kerbFilter.connect(kerbGain);
    kerbGain.connect(master);

    // 循环白噪：一路给轮胎高侧滑啸叫，一路给高速气动破风声
    const bufLen = audio.sampleRate * 2;
    const noiseBuf = audio.createBuffer(1, bufLen, audio.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = Math.random() * 2 - 1;
    noiseSource = audio.createBufferSource();
    noiseSource.buffer = noiseBuf;
    noiseSource.loop = true;

    tireFilter = audio.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = 1450;
    tireFilter.Q.value = 6.5;
    tireGain = audio.createGain();
    tireGain.gain.value = 0.0001;
    noiseSource.connect(tireFilter);
    tireFilter.connect(tireGain);
    tireGain.connect(master);

    const windFilter = audio.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.8;
    windGain = audio.createGain();
    windGain.gain.value = 0.0001;
    noiseSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);

    oscMain.start();
    oscHarm.start();
    oscSub.start();
    oscTurbo.start();
    kerbOsc.start();
    noiseSource.start();
  }

  function updateEngine({
    rpm = 4500,
    throttle = 0,
    surface = 'asphalt',
    speedKmh = 0,
    shiftFlash = 0,
    slipIntensity = 0,
    downshiftBlip = 0,
  }) {
    if (!engineRunning || !ctx) return;
    const now = ctx.currentTime;
    const rpmNorm = Math.min(1, Math.max(0, rpm / 12800));
    const baseFreq = 58 + rpmNorm * 315;
    oscMain.frequency.setTargetAtTime(baseFreq, now, 0.025);
    oscHarm.frequency.setTargetAtTime(baseFreq * 1.995, now, 0.025);
    oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.035);

    const cutoff = 420 + rpmNorm * 2100 + throttle * 680 + (downshiftBlip > 0.01 ? 520 : 0);
    engineFilter.frequency.setTargetAtTime(cutoff, now, 0.035);

    const shiftDip = shiftFlash > 0.02 ? 0.52 : 1;
    const vol = (0.12 + throttle * 0.21 + rpmNorm * 0.14 + (downshiftBlip > 0.01 ? 0.08 : 0)) * shiftDip;
    engineGain.gain.setTargetAtTime(vol, now, 0.035);

    oscTurbo.frequency.setTargetAtTime(1100 + rpmNorm * 2600, now, 0.05);
    turboGain.gain.setTargetAtTime(0.004 + throttle * rpmNorm * 0.028, now, 0.05);

    const kerbVol = surface === 'kerb' && speedKmh > 15 ? 0.16 : surface === 'offtrack' && speedKmh > 10 ? 0.12 : 0.0001;
    kerbGain.gain.setTargetAtTime(kerbVol, now, 0.035);
    kerbOsc.frequency.setTargetAtTime(surface === 'kerb' ? 34 + speedKmh * 0.24 : 24, now, 0.05);

    const tireVol = surface === 'offtrack'
      ? Math.min(0.18, (speedKmh / 140) * 0.16)
      : Math.min(0.18, slipIntensity * 0.17);
    tireFilter.frequency.setTargetAtTime(surface === 'offtrack' ? 680 : 1250 + slipIntensity * 520, now, 0.04);
    tireGain.gain.setTargetAtTime(Math.max(0.0001, tireVol), now, 0.04);

    const windVol = Math.pow(Math.min(1, speedKmh / 350), 2) * 0.16;
    windGain.gain.setTargetAtTime(Math.max(0.0001, windVol), now, 0.06);
  }

  function stopEngine() {
    if (!engineRunning || !ctx) return;
    engineRunning = false;
    const now = ctx.currentTime;
    try {
      engineGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      turboGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      kerbGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      tireGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      windGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      const stopAt = now + 0.14;
      oscMain?.stop(stopAt);
      oscHarm?.stop(stopAt);
      oscSub?.stop(stopAt);
      oscTurbo?.stop(stopAt);
      kerbOsc?.stop(stopAt);
      noiseSource?.stop(stopAt);
    } catch {
      // 忽略已停止振荡器异常
    }
    oscMain = oscHarm = oscSub = oscTurbo = kerbOsc = noiseSource = null;
    engineGain = turboGain = kerbGain = tireGain = windGain = engineFilter = tireFilter = null;
  }

  function playBeep(freq = 540, duration = 0.11, volume = 0.28) {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playCo2Launch() {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime;
    const length = Math.floor(audio.sampleRate * 0.65);
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.42));
    }
    const noise = audio.createBufferSource();
    noise.buffer = buffer;

    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 0.55);
    filter.Q.value = 1.4;

    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.75, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    noise.start(now);
  }

  function setMuted(next) {
    muted = Boolean(next);
    if (ctx && master) {
      master.gain.setTargetAtTime(muted ? 0 : 0.34, ctx.currentTime, 0.03);
    }
  }

  return {
    get muted() {
      return muted;
    },
    startEngine,
    updateEngine,
    stopEngine,
    playBeep,
    playCo2Launch,
    setMuted,
  };
}
