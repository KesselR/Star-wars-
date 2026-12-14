/**
 * Vollständig synthetisches Audio (Web Audio): keine Dateien, keine Lizenzfragen.
 * Der AudioContext wird erst nach einer Nutzerinteraktion erzeugt (Autoplay-Richtlinien der Browser).
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private noiseBuf!: AudioBuffer;
  private lightningNodes: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private grabNodes: { osc: OscillatorNode[]; gain: GainNode } | null = null;
  volume = 0.7;
  musicVolume = 0.5;
  intensity = 0;
  private beat = 0;
  private nextBeat = 0;
  private timer = 0;
  dispose(): void {
    window.clearInterval(this.timer);
    void this.ctx?.close();
    this.ctx = null;
  }

  get ready(): boolean {
    return !!this.ctx;
  }

  init(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    this.master.connect(comp).connect(c.destination);
    this.sfxBus = c.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus = c.createGain();
    this.musicBus.gain.value = this.musicVolume * 0.5;
    this.musicBus.connect(this.master);
    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbience();
    this.nextBeat = c.currentTime + 0.2;
    this.timer = window.setInterval(() => this.musicTick(), 120);
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }
  setMusicVolume(v: number): void {
    this.musicVolume = v;
    if (this.musicBus) this.musicBus.gain.value = v * 0.5;
  }
  suspend(on: boolean): void {
    if (!this.ctx) return;
    if (on) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  // --------------------------------------------------------------------------- Bausteine
  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    slideTo?: number,
    delay = 0,
  ): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  private noise(
    dur: number,
    vol: number,
    type: BiquadFilterType,
    f0: number,
    f1: number,
    delay = 0,
    q = 1,
  ): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
  }

  // ------------------------------------------------------------------------------- Effekte
  swing(heavy: boolean): void {
    this.noise(heavy ? 0.32 : 0.2, heavy ? 0.4 : 0.28, 'bandpass', 600, 2600, 0, 2);
    this.tone(heavy ? 110 : 160, 0.25, 'sawtooth', 0.05, 60);
  }
  hit(p: number): void {
    this.noise(0.14, 0.5 * p + 0.2, 'lowpass', 3200, 300);
    this.tone(180, 0.12, 'square', 0.15 * p + 0.05, 60);
  }
  clang(): void {
    this.tone(1320, 0.25, 'triangle', 0.18, 900);
    this.tone(1980, 0.18, 'sine', 0.1, 1500);
    this.noise(0.08, 0.2, 'highpass', 4000, 6000);
  }
  parry(): void {
    this.tone(2200, 0.35, 'triangle', 0.25, 1700);
    this.tone(1100, 0.3, 'sine', 0.2, 800);
    this.noise(0.1, 0.35, 'highpass', 3000, 7000);
  }
  thud(p: number): void {
    this.tone(90, 0.28, 'sine', 0.5 * p, 40);
    this.noise(0.18, 0.3 * p, 'lowpass', 800, 120);
  }
  boom(size: number): void {
    this.tone(70, 0.9 * size + 0.3, 'sine', 0.7, 28);
    this.noise(0.8 * size + 0.2, 0.6, 'lowpass', 1800, 80);
  }
  crumble(): void {
    for (let i = 0; i < 4; i++)
      this.noise(0.18, 0.28, 'bandpass', 500 + Math.random() * 900, 200, i * 0.07, 3);
    this.tone(60, 0.5, 'sawtooth', 0.15, 35);
  }
  push(charge: number): void {
    this.noise(0.5 + charge * 0.3, 0.55, 'lowpass', 2400, 160);
    this.tone(120 + charge * 40, 0.5, 'sine', 0.55, 40);
    this.tone(400, 0.25, 'sawtooth', 0.08, 80);
  }
  grab(): void {
    this.tone(220, 0.35, 'sine', 0.3, 660);
    this.tone(330, 0.35, 'triangle', 0.15, 990);
    this.grabLoop(true);
  }
  throwSound(): void {
    this.grabLoop(false);
    this.noise(0.3, 0.5, 'bandpass', 400, 4000, 0, 1.5);
    this.tone(300, 0.3, 'sawtooth', 0.18, 80);
  }
  denied(): void {
    this.tone(140, 0.15, 'square', 0.12, 100);
  }
  telegraph(p: number): void {
    this.tone(700, 0.22, 'sine', 0.12 * p + 0.04, 1400);
    this.tone(1050, 0.22, 'triangle', 0.06 * p, 2100);
  }
  shot(): void {
    this.tone(900, 0.14, 'sawtooth', 0.14, 160);
    this.noise(0.08, 0.15, 'highpass', 2000, 4000);
  }
  cannon(): void {
    this.tone(200, 1.1, 'sawtooth', 0.12, 60);
    this.noise(1.1, 0.2, 'bandpass', 300, 1800, 0, 1);
  }
  hurt(): void {
    this.tone(150, 0.25, 'sawtooth', 0.35, 70);
    this.noise(0.15, 0.3, 'lowpass', 1500, 200);
  }
  roll(): void {
    this.noise(0.28, 0.2, 'bandpass', 300, 900, 0, 1);
  }
  jump(force: boolean): void {
    this.tone(force ? 320 : 220, 0.2, 'sine', force ? 0.3 : 0.15, force ? 900 : 440);
    if (force) this.noise(0.25, 0.3, 'lowpass', 2000, 300);
  }
  bell(): void {
    this.tone(660, 1.2, 'sine', 0.15, 655);
    this.tone(990, 1.0, 'sine', 0.08, 985);
  }
  fanfare(): void {
    [0, 0.18, 0.36, 0.6].forEach((d, i) =>
      this.tone([392, 494, 587, 784][i], 0.6, 'triangle', 0.2, undefined, d),
    );
  }
  defeat(): void {
    [0, 0.3, 0.6].forEach((d, i) => this.tone([330, 262, 196][i], 0.9, 'sawtooth', 0.12, undefined, d));
  }

  // ------------------------------------------------------------------------------ Schleifen
  lightningLoop(on: boolean): void {
    const c = this.ctx;
    if (!c) return;
    if (on && !this.lightningNodes) {
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2400;
      f.Q.value = 0.8;
      const g = c.createGain();
      g.gain.value = 0.0001;
      g.gain.linearRampToValueAtTime(0.35, c.currentTime + 0.05);
      const lfo = c.createOscillator();
      lfo.frequency.value = 36;
      const lg = c.createGain();
      lg.gain.value = 0.18;
      lfo.connect(lg).connect(g.gain);
      lfo.start();
      src.connect(f).connect(g).connect(this.sfxBus);
      src.start();
      this.lightningNodes = { src, gain: g };
      this.tone(80, 0.3, 'sawtooth', 0.2, 400);
    } else if (!on && this.lightningNodes) {
      const n = this.lightningNodes;
      this.lightningNodes = null;
      n.gain.gain.cancelScheduledValues(c.currentTime);
      n.gain.gain.linearRampToValueAtTime(0.0001, c.currentTime + 0.1);
      n.src.stop(c.currentTime + 0.15);
    }
  }
  private grabLoop(on: boolean): void {
    const c = this.ctx;
    if (!c) return;
    if (on && !this.grabNodes) {
      const g = c.createGain();
      g.gain.value = 0.0001;
      g.gain.linearRampToValueAtTime(0.12, c.currentTime + 0.1);
      const osc = [90, 135.5].map((f) => {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 500;
        o.connect(lp).connect(g);
        o.start();
        return o;
      });
      g.connect(this.sfxBus);
      this.grabNodes = { osc, gain: g };
    } else if (!on && this.grabNodes) {
      const n = this.grabNodes;
      this.grabNodes = null;
      n.gain.gain.linearRampToValueAtTime(0.0001, c.currentTime + 0.12);
      n.osc.forEach((o) => o.stop(c.currentTime + 0.2));
    }
  }
  stopGrabLoop(): void {
    this.grabLoop(false);
  }

  // ---------------------------------------------------------------------- Ambiente & Musik
  private startAmbience(): void {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 520;
    const g = c.createGain();
    g.gain.value = 0.12;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.13;
    const lg = c.createGain();
    lg.gain.value = 0.06;
    lfo.connect(lg).connect(g.gain);
    lfo.start();
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start();
    // Dauerton (Pad)
    const chordRoots = [73.4, 58.3, 87.3, 65.4];
    const pad = c.createGain();
    pad.gain.value = 0.0001;
    pad.gain.linearRampToValueAtTime(0.5, c.currentTime + 4);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    lp.connect(pad).connect(this.musicBus);
    const oscs: OscillatorNode[] = [];
    for (const m of [1, 1.5, 2, 3]) {
      const o = c.createOscillator();
      o.type = m === 1 ? 'sawtooth' : 'triangle';
      o.frequency.value = chordRoots[0] * m;
      o.detune.value = (Math.random() - 0.5) * 12;
      const og = c.createGain();
      og.gain.value = m === 1 ? 0.25 : 0.14;
      o.connect(og).connect(lp);
      o.start();
      oscs.push(o);
    }
    let ci = 0;
    window.setInterval(() => {
      ci = (ci + 1) % chordRoots.length;
      const t = c.currentTime;
      [1, 1.5, 2, 3].forEach((m, i) => oscs[i].frequency.linearRampToValueAtTime(chordRoots[ci] * m, t + 3));
    }, 8000);
  }

  private musicTick(): void {
    const c = this.ctx;
    if (!c) return;
    const lookahead = c.currentTime + 0.4;
    const spb = 0.5 - this.intensity * 0.12;
    while (this.nextBeat < lookahead) {
      const t = this.nextBeat;
      const b = this.beat % 8;
      if (this.intensity > 0.15) {
        // Pauke
        if (b % 2 === 0 || this.intensity > 0.7) this.drum(t, b === 0 ? 1 : 0.6);
        if (this.intensity > 0.5 && b % 4 === 2) this.drum(t + spb / 2, 0.4);
      }
      if (this.intensity > 0.4 && b % 2 === 1)
        this.pluck(t, [293.7, 349.2, 440, 523.3][(this.beat >> 1) % 4]);
      this.nextBeat += spb;
      this.beat++;
    }
  }
  private drum(t: number, v: number): void {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.25);
    g.gain.setValueAtTime(0.5 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(this.musicBus);
    o.start(t);
    o.stop(t + 0.4);
  }
  private pluck(t: number, f: number): void {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(g).connect(this.musicBus);
    o.start(t);
    o.stop(t + 0.7);
  }
}
