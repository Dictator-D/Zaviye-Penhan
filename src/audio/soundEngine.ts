import type { AudioSettings } from '../types/game';

/**
 * Background music: an original procedural loop (scripts/music/generate_ambient.py),
 * shipped as public/audio/noir_ambient.ogg. The file holds MUSIC_PAD_S of wrapped audio
 * on both sides of a MUSIC_LOOP_S loop; every pass plays [PAD - XF, PAD + LOOP] and the
 * next pass starts LOOP later, so consecutive passes crossfade over XF seconds in
 * well-conditioned audio (gapless and click-free whatever the context sample rate).
 */
export const MUSIC_URL = 'audio/noir_ambient.ogg';
export const MUSIC_LOOP_S = 64;
export const MUSIC_PAD_S = 0.5;
export const MUSIC_XF_S = 0.06;
/** Music bus level at volume 1.0 (the file is mastered at about -20 LUFS). */
const MUSIC_BUS_MAX = 0.55;

export type MusicPauseReason = 'background' | 'ad' | 'preview_ad';

class NoirSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private isMusicRunning = false;
  private unlocked = false;

  private musicBuffer: AudioBuffer | null = null;
  private musicLoading: Promise<AudioBuffer | null> | null = null;
  private musicSources: Array<{ src: AudioBufferSourceNode; gain: GainNode }> = [];
  private nextPassAt = 0;
  private musicTimer: number | null = null;
  private musicVolume = 0.6;
  private duckLevel = 1;
  private pauseReasons = new Set<MusicPauseReason>();
  private suspendTimer: number | null = null;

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
      this.musicDuckGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain.gain.value = 0;

      this.musicDuckGain.connect(this.musicGain);
      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applySettings();
    }
    if (this.ctx.state === 'suspended' && !this.pauseReasons.has('background')) {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public updateSettings(next: AudioSettings): void {
    this.settings = { ...next };
    this.applySettings();
    if (this.settings.masterMuted || !this.settings.musicEnabled) {
      this.stopMusic();
    } else if (this.unlocked) {
      this.startMusic();
    }
  }

  /** 0..1 music volume (settings slider). */
  public setMusicVolume(volume: number): void {
    const v = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.6;
    this.musicVolume = v;
    this.applySettings();
  }

  /** Softly lowers the music (e.g. while the player reads a case). 1 = no ducking. */
  public setMusicDuck(level: number): void {
    this.duckLevel = Math.min(1, Math.max(0, level));
    if (!this.ctx || !this.musicDuckGain) return;
    this.musicDuckGain.gain.setTargetAtTime(this.duckLevel, this.ctx.currentTime, 0.6);
  }

  /** Pause / resume the music for a reason (app in background, an ad on screen). */
  public setMusicPaused(reason: MusicPauseReason, paused: boolean): void {
    const had = this.pauseReasons.size > 0;
    if (paused) this.pauseReasons.add(reason);
    else this.pauseReasons.delete(reason);
    const has = this.pauseReasons.size > 0;
    if (!this.ctx) return;
    this.applySettings();
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (this.pauseReasons.has('background')) {
      // fade out, then freeze the whole audio clock so scheduled passes stay aligned
      this.suspendTimer = window.setTimeout(() => {
        this.suspendTimer = null;
        if (this.ctx && this.pauseReasons.has('background')) this.ctx.suspend().catch(() => {});
      }, 350);
    } else if (had && !this.pauseReasons.has('background') && this.ctx.state === 'suspended' && this.unlocked) {
      this.ctx.resume().catch(() => {});
    }
    if (!has && this.unlocked) this.startMusic();
  }

  public isMusicPaused(): boolean {
    return this.pauseReasons.size > 0;
  }

  private targetMusicLevel(): number {
    if (this.settings.masterMuted || !this.settings.musicEnabled || this.pauseReasons.size > 0) return 0;
    // perceptual (squared) slider curve
    return MUSIC_BUS_MAX * this.musicVolume * this.musicVolume;
  }

  private applySettings(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.masterMuted ? 0 : 0.85, now, 0.04);
    this.musicGain.gain.setTargetAtTime(this.targetMusicLevel(), now, 0.25);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxEnabled ? 0.72 : 0, now, 0.03);
    if (this.musicDuckGain) this.musicDuckGain.gain.setTargetAtTime(this.duckLevel, now, 0.6);
  }

  /** Called on the first user gesture: audio may only start after one. */
  public unlockAndStartAmbience(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.unlocked = true;
    if (!this.settings.masterMuted && this.settings.musicEnabled) {
      this.startMusic();
    }
  }

  private loadMusic(ctx: AudioContext): Promise<AudioBuffer | null> {
    if (this.musicBuffer) return Promise.resolve(this.musicBuffer);
    if (!this.musicLoading) {
      const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
      this.musicLoading = fetch(`${base}${MUSIC_URL}`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then(
          (data) =>
            new Promise<AudioBuffer>((resolve, reject) => {
              // callback form for older Android WebViews
              const p = ctx.decodeAudioData(data, resolve, reject);
              if (p && typeof (p as Promise<AudioBuffer>).catch === 'function') {
                (p as Promise<AudioBuffer>).catch(reject);
              }
            })
        )
        .then((buf) => {
          this.musicBuffer = buf;
          return buf;
        })
        .catch(() => {
          this.musicLoading = null; // allow a retry on the next start
          return null;
        });
    }
    return this.musicLoading;
  }

  public startMusic(): void {
    if (this.isMusicRunning || this.settings.masterMuted || !this.settings.musicEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicDuckGain) return;
    this.isMusicRunning = true;
    this.applySettings();
    this.loadMusic(ctx).then((buf) => {
      if (!buf || !this.isMusicRunning || !this.ctx) {
        if (!buf) this.isMusicRunning = false;
        return;
      }
      if (this.musicSources.length === 0) {
        this.nextPassAt = this.ctx.currentTime + 0.05;
        this.scheduleMusicPasses();
      }
      if (this.musicTimer === null) {
        this.musicTimer = window.setInterval(() => this.scheduleMusicPasses(), 2000);
      }
    });
  }

  /** Keeps one pass queued ahead of the audio clock. */
  private scheduleMusicPasses(): void {
    if (!this.ctx || !this.musicBuffer || !this.musicDuckGain || !this.isMusicRunning) return;
    const ctx = this.ctx;
    const buf = this.musicBuffer;
    const loop = Math.min(MUSIC_LOOP_S, buf.duration - 2 * MUSIC_PAD_S);
    if (!(loop > 1)) return;
    // if the clock jumped past our schedule (e.g. throttled timers), restart cleanly
    if (this.nextPassAt < ctx.currentTime - 0.5) this.nextPassAt = ctx.currentTime + 0.05;
    while (this.nextPassAt < ctx.currentTime + 10) {
      const startAt = this.nextPassAt;
      const xf = MUSIC_XF_S;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      const first = this.musicSources.length === 0;
      gain.gain.setValueAtTime(0, startAt);
      gain.gain.linearRampToValueAtTime(1, startAt + (first ? 1.5 : xf));
      gain.gain.setValueAtTime(1, startAt + loop);
      gain.gain.linearRampToValueAtTime(0, startAt + loop + xf);
      src.connect(gain);
      gain.connect(this.musicDuckGain);
      src.start(startAt, MUSIC_PAD_S - xf, loop + xf);
      const entry = { src, gain };
      this.musicSources.push(entry);
      src.onended = () => {
        try {
          gain.disconnect();
        } catch {
          // ignore
        }
        this.musicSources = this.musicSources.filter((e) => e !== entry);
      };
      this.nextPassAt = startAt + loop;
    }
  }

  public stopMusic(): void {
    this.isMusicRunning = false;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    const ctx = this.ctx;
    const sources = this.musicSources;
    this.musicSources = [];
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const { src, gain } of sources) {
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.4);
        src.stop(now + 0.45);
      } catch {
        // Ignore already stopped
      }
    }
  }

  /** Runs a native ad with the music paused, then resumes it. */
  public async withMusicPausedForAd<T>(run: () => Promise<T>): Promise<T> {
    this.setMusicPaused('ad', true);
    try {
      return await run();
    } finally {
      this.setMusicPaused('ad', false);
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

