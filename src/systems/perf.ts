/** Leistungs-Overlay (F3): FPS (Mittel, 1 % Low), Frame-Zeit, Draw Calls, Dreiecke, GPU-Name. */
export class PerfOverlay {
  private readonly el: HTMLPreElement;
  private readonly times: number[] = [];
  private acc = 0;
  private visible = false;
  private readonly gpu: string;

  constructor(
    root: HTMLElement,
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    private readonly stats: () => { calls: number; tris: number; quality: string },
  ) {
    this.el = document.createElement('pre');
    this.el.style.cssText =
      'position:fixed;left:8px;bottom:8px;margin:0;padding:6px 8px;font:11px/1.4 monospace;color:#cfe8a0;' +
      'background:rgba(8,14,6,.78);border-radius:4px;pointer-events:none;display:none;z-index:50;white-space:pre';
    root.appendChild(this.el);
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unbekannt';
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.toggle();
      }
    });
    if (new URLSearchParams(location.search).has('perf')) this.toggle();
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
    this.times.length = 0;
  }

  /** Pro gerendertem Frame mit der echten Frame-Zeit (Sekunden) aufrufen. */
  frame(dt: number): void {
    if (!this.visible || dt <= 0 || dt > 1) return;
    this.times.push(dt);
    if (this.times.length > 600) this.times.shift();
    this.acc += dt;
    if (this.acc < 0.5) return;
    this.acc = 0;
    const n = this.times.length;
    const sorted = [...this.times].sort((a, b) => a - b);
    const mean = this.times.reduce((a, b) => a + b, 0) / n;
    const p99 = sorted[Math.min(n - 1, Math.floor(n * 0.99))];
    const s = this.stats();
    this.el.textContent =
      `FPS ${(1 / mean).toFixed(0)}  (1 % Low ${(1 / p99).toFixed(0)})\n` +
      `Frame ${(mean * 1000).toFixed(1)} ms  max ${(sorted[n - 1] * 1000).toFixed(1)} ms\n` +
      `Draw Calls ${s.calls}  Dreiecke ${(s.tris / 1000).toFixed(0)}k\n` +
      `Qualität ${s.quality}  GPU ${this.gpu}`;
  }
}
