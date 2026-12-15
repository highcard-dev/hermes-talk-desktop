import type { Config } from "./call";
export class Sounds {
  private timer = 0;
  private ctx?: AudioContext;
  constructor(private cfg: Config) {}
  private play(notes: number[], level = 1) {
    if (!this.cfg.sound || !this.cfg.volume) return;
    try {
      const ctx = (this.ctx ??= new AudioContext());
      void ctx.resume().catch(() => {});
      notes.forEach((hz, i) => {
        const t = ctx.currentTime + i * 0.095,
          osc = ctx.createOscillator(),
          gain = ctx.createGain();
        osc.frequency.value = hz;
        osc.connect(gain);
        gain.connect(ctx.destination);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(
          this.cfg.volume * 0.001 * level,
          t + 0.012,
        );
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
        osc.start(t);
        osc.stop(t + 0.27);
      });
    } catch {
      /* Continue without sound if the output device is unavailable. */
    }
  }
  start() {
    if (this.cfg.ack) this.play([520, 660], 0.7);
    if (this.cfg.sound && this.cfg.pulse)
      this.timer = window.setInterval(() => this.play([440, 554], 0.36), 1800);
  }
  ready() {
    clearInterval(this.timer);
    if (this.cfg.readytone) this.play([660, 880]);
  }
  stop(error: boolean, connected: boolean) {
    clearInterval(this.timer);
    if (error) this.play([420, 320, 220]);
    else if (connected && this.cfg.disconnect) this.play([490, 310]);
    const ctx = this.ctx;
    if (ctx) window.setTimeout(() => void ctx.close().catch(() => {}), 550);
  }
}
