/**
 * 大坑舞火龍传统锣鼓与街坊人潮 Web Audio API 实时合成器。
 * 120 BPM「咚咚咚咚鏘」大鼓、非谐波铜锣、高频铜镲、街坊底噪与打龍餅高潮欢呼。
 */
export function createFestivalAudio() {
  let ctx = null;
  let master = null;
  let crowdGain = null;
  let crowdFilter = null;
  let crowdSource = null;
  let noiseBuffer = null;
  let pinkBuffer = null;
  let timerId = 0;
  let nextStepTime = 0;
  let stepIndex = 0;
  let running = false;
  let muted = false;
  let intensity = 0.55;

  function ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.36;
      master.connect(ctx.destination);

      // 预生成 2 秒白噪声与粉红噪声采样缓冲
      const len = ctx.sampleRate * 2;
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const wData = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) wData[i] = Math.random() * 2 - 1;

      pinkBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const pData = pinkBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
        b6 = white * 0.115926;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playDrum(time, accent = 1) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92 * (0.96 + Math.random() * 0.08), time);
    osc.frequency.exponentialRampToValueAtTime(52, time + 0.18);

    const amp = (0.34 + intensity * 0.34) * accent;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(amp, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.32);

    osc.connect(gain);
    gain.connect(master);
    osc.start(time);
    osc.stop(time + 0.34);

    // 鼓面击皮瞬态
    const hit = ctx.createBufferSource();
    hit.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 540;
    bp.Q.value = 1.4;
    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(0.0001, time);
    hGain.gain.linearRampToValueAtTime(amp * 0.36, time + 0.002);
    hGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
    hit.connect(bp);
    bp.connect(hGain);
    hGain.connect(master);
    hit.start(time);
    hit.stop(time + 0.05);
  }

  function playGong(time, accent = 1) {
    const ratios = [212, 294, 408, 558, 742];
    const amp = (0.07 + intensity * 0.08) * accent;
    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(ratios[i] * (0.99 + Math.random() * 0.02), time);
      const partAmp = amp / (1 + i * 0.55);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(partAmp, time + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.92 - i * 0.1);
      osc.connect(gain);
      gain.connect(master);
      osc.start(time);
      osc.stop(time + 0.96);
    }
  }

  function playCymbal(time, accent = 1) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const gain = ctx.createGain();
    const amp = (0.10 + intensity * 0.12) * accent;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(amp, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.17);
    src.connect(hp);
    hp.connect(gain);
    gain.connect(master);
    src.start(time);
    src.stop(time + 0.19);
  }

  function scheduleStep(step, time) {
    const climax = intensity > 0.72;
    const drumHits = climax ? [0, 2, 4, 6, 8, 9, 10, 11, 12, 14] : [0, 4, 6, 8, 10, 12];
    const gongHits = [0, 8, 12];
    const cymbalHits = climax ? [2, 4, 6, 10, 12, 13, 14, 15] : [4, 12, 13, 14];

    if (drumHits.includes(step)) {
      playDrum(time, step === 0 || step === 12 ? 1.15 : 0.88);
    }
    if (gongHits.includes(step)) {
      playGong(time, step === 12 ? 1.2 : 0.92);
    }
    if (cymbalHits.includes(step)) {
      playCymbal(time, step === 12 ? 1.25 : 0.86);
    }
  }

  function schedulerTick() {
    if (!running || !ctx) return;
    const lookahead = 0.11;
    const stepSec = 0.125; // 120 BPM 十六分音符
    while (nextStepTime < ctx.currentTime + lookahead) {
      scheduleStep(stepIndex % 16, nextStepTime);
      nextStepTime += stepSec;
      stepIndex++;
    }
  }

  function start() {
    const audio = ensureContext();
    if (!audio || running) return;
    running = true;

    crowdFilter = audio.createBiquadFilter();
    crowdFilter.type = 'bandpass';
    crowdFilter.frequency.value = 740;
    crowdFilter.Q.value = 0.85;

    crowdGain = audio.createGain();
    crowdGain.gain.value = 0.065;

    crowdSource = audio.createBufferSource();
    crowdSource.buffer = pinkBuffer;
    crowdSource.loop = true;
    crowdSource.connect(crowdFilter);
    crowdFilter.connect(crowdGain);
    crowdGain.connect(master);
    crowdSource.start();

    stepIndex = 0;
    nextStepTime = audio.currentTime + 0.06;
    timerId = setInterval(schedulerTick, 25);
  }

  function stop() {
    if (!running) return;
    running = false;
    clearInterval(timerId);
    timerId = 0;
    try {
      crowdSource?.stop();
    } catch {
      // ignore stopped node
    }
    crowdSource?.disconnect();
    crowdFilter?.disconnect();
    crowdGain?.disconnect();
    crowdSource = null;
    crowdFilter = null;
    crowdGain = null;
  }

  function setIntensity(val) {
    intensity = Math.max(0.15, Math.min(1, Number(val) || 0));
    if (crowdGain && ctx) {
      crowdGain.gain.setTargetAtTime(0.05 + intensity * 0.075, ctx.currentTime, 0.15);
    }
  }

  function cheer() {
    if (!running || !ctx || !pinkBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = pinkBuffer;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(950, now);
    bp.frequency.linearRampToValueAtTime(1250, now + 0.7);
    bp.frequency.linearRampToValueAtTime(860, now + 2.6);
    bp.Q.value = 0.9;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.45);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(master);
    src.start(now);
    src.stop(now + 2.85);
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.36, ctx.currentTime, 0.04);
    }
    return muted;
  }

  return {
    start,
    stop,
    setIntensity,
    cheer,
    setMuted,
    get muted() {
      return muted;
    },
  };
}
