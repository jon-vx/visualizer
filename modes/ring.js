import { settings, follow, fit } from './shared.js';

// A circle that grows with volume. Quick check that sound is getting in.
export default {
  name: 'Test ring',
  init(c) { this.g = c.getContext('2d', { desynchronized: true, alpha: false }); },
  draw(dt, f) {
    const g = this.g, c = g.canvas, S = settings.smooth;
    this.v = follow(this.v || 0, f.volume, 0.02 + 0.3 * S, 0.1 + 1.5 * S, dt);
    this.b = follow(this.b || 0, f.brightness, 0.05 + 1.0 * S, 0.05 + 1.0 * S, dt);
    fit(c);
    const w = c.width, h = c.height;
    g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(0, 0, w, h);
    const r = Math.min(w, h) * (0.05 + this.v * 0.4);
    g.strokeStyle = `hsl(${220 - this.b * 180} 70% ${45 + this.v * 25}%)`;
    g.lineWidth = (1 + this.v * 6) * (devicePixelRatio || 1);
    g.beginPath(); g.arc(w / 2, h / 2, r, 0, Math.PI * 2); g.stroke();
  },
};
