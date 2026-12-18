class SoundFx {
  constructor() {
    this.muted = false;
    this.ctx = null;
  }

  ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, dur = 0.14, type = 'sine', gainVal = 0.16, slideTo = null, delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    }
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playCoin() {
    this.tone(880, 0.09, 'triangle', 0.13, 1320);
  }

  playCrystal() {
    this.tone(620, 0.12, 'sine', 0.14, 1080);
    this.tone(980, 0.15, 'triangle', 0.11, 1480, 0.07);
  }

  playEggGrab() {
    this.tone(520, 0.11, 'triangle', 0.17, 780, 0);
    this.tone(780, 0.15, 'sine', 0.16, 1180, 0.08);
  }

  playPortalBank() {
    this.tone(523, 0.12, 'triangle', 0.16, null, 0);
    this.tone(659, 0.12, 'triangle', 0.16, null, 0.09);
    this.tone(1046, 0.24, 'triangle', 0.18, null, 0.18);
  }

  playCloak() {
    this.tone(420, 0.28, 'sine', 0.16, 190);
    this.tone(740, 0.24, 'triangle', 0.1, 310, 0.04);
  }

  playDash() {
    this.tone(240, 0.16, 'sawtooth', 0.14, 820);
  }

  playFrost() {
    this.tone(1120, 0.22, 'sine', 0.16, 460);
    this.tone(1680, 0.18, 'triangle', 0.12, 840, 0.06);
  }

  playShield() {
    this.tone(330, 0.16, 'square', 0.11, 510);
    this.tone(660, 0.22, 'sine', 0.15, 880, 0.05);
  }

  playAlert() {
    this.tone(210, 0.18, 'sawtooth', 0.18, 160, 0);
    this.tone(460, 0.16, 'square', 0.14, 540, 0.06);
  }

  playHit() {
    this.tone(150, 0.26, 'sawtooth', 0.22, 65);
  }

  playWin() {
    [523, 659, 784, 1046].forEach((f, i) => {
      this.tone(f, 0.2, 'triangle', 0.18, null, i * 0.11);
    });
  }

  playLose() {
    this.tone(320, 0.2, 'sawtooth', 0.16, 220, 0);
    this.tone(220, 0.25, 'sawtooth', 0.16, 110, 0.18);
  }

  playSlash() {
    this.tone(540, 0.08, 'sawtooth', 0.14, 180, 0);
    this.tone(860, 0.10, 'triangle', 0.11, 290, 0.04);
  }

  playStun() {
    this.tone(240, 0.14, 'square', 0.16, 110, 0);
    this.tone(680, 0.16, 'sine', 0.14, 920, 0.05);
  }
}

export const soundFx = new SoundFx();
