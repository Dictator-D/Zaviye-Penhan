import type { AudioSettings } from '../types/game';

class NoirSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private vinylNode: AudioBufferSourceNode | null = null;
  private musicTimer: number | null = null;
  private noteIndex = 0;
  private isMusicRunning = false;

  private settings: AudioSettings = {
    masterMuted: false,
    musicEnabled: true,
    sfxEnabled: true,
  };

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applySettings();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public updateSettings(next: AudioSettings): void {
    this.settings = { ...next };
    this.applySettings();
    if (this.settings.masterMuted || !this.settings.musicEnabled) {
      this.stopMusic();
    } else if (this.ctx && this.ctx.state === 'running') {
      this.startMusic();
    }
  }

  private applySettings(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.masterMuted ? 0 : 0.85, now, 0.04);
    this.musicGain.gain.setTargetAtTime(this.settings.musicEnabled ? 0.22 : 0, now, 0.08);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxEnabled ? 0.72 : 0, now, 0.03);
  }

  public unlockAndStartAmbience(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (!this.settings.masterMuted && this.settings.musicEnabled) {
      this.startMusic();
    }
  }

  public startMusic(): void {
    if (this.isMusicRunning || this.settings.masterMuted || !this.settings.musicEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain) return;
    this.isMusicRunning = true;

    // Gentle vinyl crackle loop
    try {
      const sampleRate = ctx.sampleRate;
      const length = sampleRate * 3;
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        // Ultra-subtle dust & sparse warm pops
        const baseNoise = (Math.random() * 2 - 1) * 0.009;
        const pop = Math.random() > 0.9992 ? (Math.random() * 2 - 1) * 0.14 : 0;
        data[i] = baseNoise + pop;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1800;
      filter.Q.value = 0.7;

      const crackleGain = ctx.createGain();
      crackleGain.gain.value = 0.22;

      source.connect(filter);
      filter.connect(crackleGain);
      crackleGain.connect(this.musicGain);
      source.start();
      this.vinylNode = source;
    } catch {
      // Ignore audio hardware failures
    }

    // Dark noir minor chord progression arpeggio (D minor 9 -> Bb maj7 -> G minor 7 -> A7b9)
    const melodyHz = [
      293.66, 349.23, 440.0, 329.63,
      233.08, 293.66, 349.23, 440.0,
      196.0, 233.08, 293.66, 349.23,
      220.0, 277.18, 329.63, 293.66,
    ];
    const bassHz = [146.83, 116.54, 98.0, 110.0];

    const scheduleStep = () => {
      if (!this.isMusicRunning || !this.ctx || !this.musicGain || this.settings.masterMuted) return;
      const now = this.ctx.currentTime;
      const freq = melodyHz[this.noteIndex % melodyHz.length];

      // Muted noir electric keys voice
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(980, now);
      filter.frequency.exponentialRampToValueAtTime(340, now + 1.4);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      osc.start(now);
      osc.stop(now + 1.6);

      // Deep noir upright bass every 4 beats
      if (this.noteIndex % 4 === 0) {
        const bFreq = bassHz[Math.floor(this.noteIndex / 4) % bassHz.length];
        const bOsc = this.ctx.createOscillator();
        const bGain = this.ctx.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(bFreq, now);
        bGain.gain.setValueAtTime(0.0001, now);
        bGain.gain.linearRampToValueAtTime(0.24, now + 0.08);
        bGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
        bOsc.connect(bGain);
        bGain.connect(this.musicGain);
        bOsc.start(now);
        bOsc.stop(now + 2.5);
      }

      this.noteIndex += 1;
    };

    scheduleStep();
    this.musicTimer = window.setInterval(scheduleStep, 1180);
  }

  public stopMusic(): void {
    this.isMusicRunning = false;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.vinylNode) {
      try {
        this.vinylNode.stop();
        this.vinylNode.disconnect();
      } catch {
        // Ignore already stopped
      }
      this.vinylNode = null;
    }
  }

  private canPlaySfx(): boolean {
    return !this.settings.masterMuted && this.settings.sfxEnabled;
  }

  public playClick(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const pitch = 520 + (Math.random() - 0.5) * 45;
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.045);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playPaperRustle(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const length = Math.floor(ctx.sampleRate * 0.19);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const env = Math.sin((i / length) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * 0.35;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(2600, now + 0.18);
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
  }

  public playTypewriterTick(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [0, 0.06, 0.115].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(760 + idx * 110, now + offset);
      osc.frequency.exponentialRampToValueAtTime(210, now + offset + 0.025);
      gain.gain.setValueAtTime(0.09, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.03);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + offset);
      osc.stop(now + offset + 0.035);
    });
  }

  public playClockTick(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.022);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playCoinClink(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const notes = [1318.5, 1760.0, 2349.3];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.055);
      gain.gain.setValueAtTime(0.001, now + i * 0.055);
      gain.gain.linearRampToValueAtTime(0.17, now + i * 0.055 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.055 + 0.28);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.3);
    });
  }

  public playStampThud(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    // Deep resonant bass slam
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.32);
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.4);

    // Crisp stamp impact transient
    const len = Math.floor(ctx.sampleRate * 0.07);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 950;
    const nGain = ctx.createGain();
    nGain.gain.value = 0.36;
    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
  }

  public playWrongBuzz(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [0, 0.12].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(i === 0 ? 180 : 145, now + offset);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      gain.gain.setValueAtTime(0.16, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.11);
      osc.connect(lp);
      lp.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + offset);
      osc.stop(now + offset + 0.12);
    });
  }

  public playCrystalShatter(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    // Sharp crystalline crack tones
    [2280, 1740, 2960, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.025);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.65, now + i * 0.025 + 0.12);
      gain.gain.setValueAtTime(0.14, now + i * 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.025 + 0.14);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + i * 0.025);
      osc.stop(now + i * 0.025 + 0.15);
    });

    // High-pass fracture noise burst
    const len = Math.floor(ctx.sampleRate * 0.16);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2400;
    const nGain = ctx.createGain();
    nGain.gain.value = 0.22;
    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
  }

  public playShutterFocus(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.16);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  /** Crisp metallic peg-clapper tick synced to every Lucky Wheel slice divider */
  public playWheelTick(speedRatio: number = 0.5): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const basePitch = 820 + Math.min(1, Math.max(0, speedRatio)) * 380;
    osc.frequency.setValueAtTime(basePitch, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.028);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.038);
  }

  /** Celebratory chime + crisp pop fanfare for Surprise Celebration & Fireworks Modal */
  public playCelebrationFanfare(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    // Crisp gift-box pop burst
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(240, now);
    popOsc.frequency.exponentialRampToValueAtTime(780, now + 0.08);
    popGain.gain.setValueAtTime(0.26, now);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    popOsc.connect(popGain);
    popGain.connect(this.sfxGain);
    popOsc.start(now);
    popOsc.stop(now + 0.12);

    // Bright warm major arpeggio (C5 - E5 - G5 - C6 - E6)
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((freq, idx) => {
      const start = now + 0.05 + idx * 0.072;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === notes.length - 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  /** Lighthearted descending comedic "wah-wah" soft tone for Lucky Wheel "پوچ" */
  public playComedicPoof(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const steps = [
      { f1: 392, f2: 370, t: 0, d: 0.16 },
      { f1: 349, f2: 330, t: 0.17, d: 0.16 },
      { f1: 311, f2: 245, t: 0.34, d: 0.34 },
    ];
    steps.forEach((s) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const lp = ctx.createBiquadFilter();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(s.f1, now + s.t);
      osc.frequency.exponentialRampToValueAtTime(s.f2, now + s.t + s.d);
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      gain.gain.setValueAtTime(0.001, now + s.t);
      gain.gain.linearRampToValueAtTime(0.18, now + s.t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + s.t + s.d);
      osc.connect(lp);
      lp.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + s.t);
      osc.stop(now + s.t + s.d + 0.03);
    });
  }
}

export const soundEngine = new NoirSoundEngine();

