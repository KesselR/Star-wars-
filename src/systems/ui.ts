import type { RunStats } from '../core/scoring';

const CSS = `
:root{--g:#cfe8a0;--gold:#f3c969;--hp:#d8503a;--fo:#52a8ff;--st:#8ad46a;--bg:rgba(8,14,6,.72)}
#ui *{box-sizing:border-box;font-family:'Segoe UI',system-ui,-apple-system,Roboto,sans-serif}
#ui .layer{position:absolute;inset:0;pointer-events:none}
#ui .panel{background:var(--bg);border:1px solid rgba(207,232,160,.25);border-radius:6px;backdrop-filter:blur(4px)}
#ui .bar{height:12px;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.18);border-radius:2px;overflow:hidden;position:relative}
#ui .bar>i{display:block;height:100%;width:100%;transition:width .08s linear}
#ui .hudbl{position:absolute;left:28px;bottom:26px;width:330px;display:flex;flex-direction:column;gap:6px}
#ui .hudbl .lab{font-size:11px;letter-spacing:.2em;color:var(--g);opacity:.8;text-transform:uppercase}
#ui .combo{position:absolute;right:34px;bottom:26px;text-align:right;color:var(--g);min-width:260px}
#ui .combo .mult{font-size:54px;font-weight:800;line-height:1;color:var(--gold);text-shadow:0 0 18px rgba(243,201,105,.55)}
#ui .combo .mult.rush{color:#9ee0ff;text-shadow:0 0 22px rgba(80,170,255,.9);animation:pulse .5s infinite alternate}
#ui .combo .score{font-size:20px;letter-spacing:.12em;margin-top:2px}
#ui .combo .bar{margin-top:6px}
#ui .wave{position:absolute;left:28px;top:22px;color:var(--g);font-size:14px;letter-spacing:.14em;text-transform:uppercase;padding:8px 14px}
#ui .wave b{color:var(--gold)}
#ui .banner{position:absolute;left:0;right:0;top:20%;text-align:center;color:#fff;opacity:0;transition:opacity .4s}
#ui .banner.on{opacity:1}
#ui .banner h1{margin:0;font-size:60px;letter-spacing:.3em;font-weight:300;text-shadow:0 0 30px rgba(243,201,105,.7);color:var(--gold)}
#ui .banner p{margin:8px 0 0;font-size:20px;letter-spacing:.12em;color:var(--g)}
#ui .hint{position:absolute;left:0;right:0;bottom:150px;text-align:center;color:#fff;font-size:18px;opacity:0;transition:opacity .3s;text-shadow:0 2px 8px #000}
#ui .hint.on{opacity:1}
#ui .cross{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:rgba(255,255,255,.75);box-shadow:0 0 6px rgba(0,0,0,.8)}
#ui .target{position:absolute;width:54px;height:54px;margin:-27px 0 0 -27px;border:2px solid var(--gold);border-radius:50%;opacity:0;transition:opacity .15s;box-shadow:0 0 12px rgba(243,201,105,.6)}
#ui .target .hp{position:absolute;left:-8px;right:-8px;top:-14px;height:5px;background:rgba(0,0,0,.6)}
#ui .target .hp i{display:block;height:100%;background:var(--hp)}
#ui .target .arm{position:absolute;left:-8px;right:-8px;top:-20px;height:3px;background:rgba(0,0,0,.6)}
#ui .target .arm i{display:block;height:100%;background:#9aa3ad}
#ui .boss{position:absolute;left:25%;right:25%;top:26px;color:var(--g);text-align:center;display:none}
#ui .boss .nm{font-size:16px;letter-spacing:.35em;text-transform:uppercase;margin-bottom:6px}
#ui .boss .bar{height:14px}
#ui .boss .post{height:6px;margin-top:4px}
#ui .mash{position:absolute;left:50%;top:58%;width:340px;margin-left:-170px;text-align:center;color:#fff;display:none}
#ui .mash .t{font-size:26px;letter-spacing:.2em;text-shadow:0 0 12px #f00}
#ui .mash .bar{height:18px;margin-top:8px}
#ui .fin{position:absolute;left:0;right:0;bottom:30%;text-align:center;color:var(--gold);font-size:26px;letter-spacing:.14em;display:none;text-shadow:0 0 16px rgba(243,201,105,.8);animation:pulse .45s infinite alternate}
#ui .dmg{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 45%,rgba(190,20,10,.55));opacity:0;transition:opacity .35s}
#ui .overlay{position:absolute;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;pointer-events:auto;background:radial-gradient(ellipse at center,rgba(10,18,8,.55),rgba(4,8,3,.9));color:var(--g);text-align:center}
#ui .overlay.on{display:flex}
#ui .overlay h1{margin:0;font-size:84px;font-weight:200;letter-spacing:.38em;color:var(--gold);text-shadow:0 0 40px rgba(243,201,105,.55)}
#ui .overlay h2{margin:4px 0 26px;font-weight:300;letter-spacing:.3em;font-size:17px;text-transform:uppercase}
#ui button{pointer-events:auto;cursor:pointer;background:rgba(243,201,105,.14);color:var(--gold);border:1px solid var(--gold);padding:12px 34px;font-size:17px;letter-spacing:.25em;text-transform:uppercase;border-radius:3px;margin:6px}
#ui button:hover{background:rgba(243,201,105,.32)}
#ui .opts{display:flex;gap:18px;align-items:center;margin:10px;font-size:14px;letter-spacing:.1em;flex-wrap:wrap;justify-content:center}
#ui select,#ui input[type=range]{pointer-events:auto;background:#142010;color:var(--g);border:1px solid rgba(207,232,160,.4);padding:4px 6px}
#ui .keys{display:grid;grid-template-columns:auto auto auto auto;gap:4px 22px;font-size:13px;margin:14px 0;text-align:left;opacity:.9}
#ui .keys b{color:var(--gold);font-weight:600}
#ui .rank{font-size:130px;font-weight:800;line-height:1;color:var(--gold);text-shadow:0 0 40px rgba(243,201,105,.6)}
#ui table{border-collapse:collapse;margin:14px auto;font-size:18px}
#ui td{padding:4px 18px;text-align:left}
#ui td+td{text-align:right;color:#fff}
#ui .small{font-size:12px;opacity:.65;margin-top:18px;letter-spacing:.08em;max-width:640px}
#ui .load{position:absolute;inset:0;background:#0b1208;display:flex;align-items:center;justify-content:center;color:var(--g);letter-spacing:.3em;font-size:16px}
@keyframes pulse{from{opacity:.65}to{opacity:1}}
body.lowfx #ui .dmg{display:none}
#ui .vig{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.55));display:none}
body.lowfx #ui .vig{display:block}
`;

export interface Hud {
  hp: number;
  stamina: number;
  force: number;
  mult: number;
  comboMeter: number;
  rush: boolean;
  score: number;
  wave: string;
  enemies: number;
  area: number;
  fps?: number;
}

export interface UICallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
  onQuality: (q: 'low' | 'medium' | 'high') => void;
  onVolume: (v: number) => void;
  onMusic: (v: number) => void;
  onSens: (v: number) => void;
}

export class UI {
  private el: Record<string, HTMLElement> = {};
  private hintTimer = 0;
  private bannerTimer = 0;
  private lastHint = '';

  constructor(
    root: HTMLElement,
    private readonly cb: UICallbacks,
    quality: string,
  ) {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    root.innerHTML = `
    <div class="layer vig"></div>
    <div class="layer dmg" id="u-dmg"></div>
    <div class="layer" id="u-hud" style="display:none">
      <div class="cross"></div>
      <div class="wave panel" id="u-wave"></div>
      <div class="hudbl panel" style="padding:12px 14px">
        <div class="lab">Leben</div><div class="bar"><i id="u-hp" style="background:linear-gradient(#f2705a,#b8301f)"></i></div>
        <div class="lab">Kraft</div><div class="bar"><i id="u-fo" style="background:linear-gradient(#7cc4ff,#2a73d6)"></i></div>
        <div class="lab">Ausdauer</div><div class="bar" style="height:7px"><i id="u-st" style="background:linear-gradient(#b0ea8a,#5cae3e)"></i></div>
      </div>
      <div class="combo"><div class="mult" id="u-mult">x1.0</div><div class="score" id="u-score">0</div><div class="bar"><i id="u-cm" style="background:linear-gradient(90deg,#c58a2a,#ffe08a)"></i></div></div>
      <div class="boss" id="u-boss"><div class="nm" id="u-bossnm"></div><div class="bar"><i id="u-bosshp" style="background:linear-gradient(#e45a4a,#8f1d14)"></i></div><div class="bar post"><i id="u-bosspost" style="background:#e8d27a"></i></div></div>
      <div class="target" id="u-target"><div class="hp"><i id="u-thp"></i></div><div class="arm"><i id="u-tarm"></i></div></div>
      <div class="mash" id="u-mash"><div class="t">LEERTASTE HÄMMERN!</div><div class="bar"><i id="u-mashbar" style="background:#ffd36a"></i></div></div>
      <div class="fin" id="u-fin">E · Kraftgriff-Finisher &nbsp;|&nbsp; LMB · Schwert-Finisher</div>
      <div class="banner" id="u-banner"><h1></h1><p></p></div>
      <div class="hint" id="u-hint"></div>
    </div>
    <div class="overlay on" id="u-menu">
      <h1>WIPFELFALL</h1><h2>Eine Kraft-Action-Demo · Fan- und Lernprojekt</h2>
      <button id="b-start">Spiel starten</button>
      <div class="opts">
        <label>Grafik <select id="o-q"><option value="low">Niedrig</option><option value="medium">Mittel</option><option value="high">Hoch</option></select></label>
        <label>Effekte <input id="o-v" type="range" min="0" max="1" step="0.05" value="0.7"></label>
        <label>Musik <input id="o-m" type="range" min="0" max="1" step="0.05" value="0.5"></label>
        <label>Maus <input id="o-s" type="range" min="0.4" max="2" step="0.1" value="1"></label>
      </div>
      <div class="keys">
        <span><b>WASD</b> Bewegen</span><span><b>Maus</b> Kamera / Zielen</span><span><b>LMB</b> Leichter Hieb (3er-Kombo)</span><span><b>RMB</b> Schwerer Hieb</span>
        <span><b>Q</b> Kraftstoß (halten = aufladen)</span><span><b>E</b> Kraftgriff (halten, loslassen = Wurf)</span><span><b>F</b> Kraftblitz (halten)</span><span><b>R</b> Block / Parade (kurz vor Treffer)</span>
        <span><b>Leertaste</b> Sprung · 2× = Kraftsprung</span><span><b>Shift</b> Ausweichrolle</span><span><b>Esc</b> Pause</span><span><b>Gamepad</b> A/B/X/Y · LB/RB · LT/RT</span>
      </div>
      <div class="small">Seilhalter von Brücken lassen sich mit Schwert oder Kraftstoß kappen. Gegner in den Abgrund zu befördern gibt Bonus. Nicht-kommerzielles Fan-Projekt, stilistisch inspiriert von Star Wars: The Force Unleashed – ohne Originalassets.</div>
    </div>
    <div class="overlay" id="u-pause"><h1 style="font-size:56px">PAUSE</h1><br><button id="b-resume">Weiter</button><button id="b-restart">Neustart</button><button id="b-menu">Hauptmenü</button></div>
    <div class="overlay" id="u-result"></div>
    <div class="load" id="u-load">LADE …</div>`;
    root.querySelectorAll<HTMLElement>('[id]').forEach((e) => (this.el[e.id] = e));
    (this.el['o-q'] as HTMLSelectElement).value = quality;
    this.el['b-start'].onclick = () => cb.onStart();
    this.el['b-resume'].onclick = () => cb.onResume();
    this.el['b-restart'].onclick = () => cb.onRestart();
    this.el['b-menu'].onclick = () => cb.onMenu();
    this.el['o-q'].onchange = (e) =>
      cb.onQuality((e.target as HTMLSelectElement).value as 'low' | 'medium' | 'high');
    this.el['o-v'].oninput = (e) => cb.onVolume(parseFloat((e.target as HTMLInputElement).value));
    this.el['o-m'].oninput = (e) => cb.onMusic(parseFloat((e.target as HTMLInputElement).value));
    this.el['o-s'].oninput = (e) => cb.onSens(parseFloat((e.target as HTMLInputElement).value));
  }

  private on(id: string, v: boolean): void {
    this.el[id].classList.toggle('on', v);
  }
  loaded(): void {
    this.el['u-load'].style.display = 'none';
  }
  showMenu(v: boolean): void {
    this.on('u-menu', v);
    this.el['u-hud'].style.display = v ? 'none' : 'block';
  }
  showPause(v: boolean): void {
    this.on('u-pause', v);
  }
  showHud(v: boolean): void {
    this.el['u-hud'].style.display = v ? 'block' : 'none';
  }

  update(h: Hud): void {
    const set = (id: string, ratio: number): void => {
      this.el[id].style.width = `${Math.max(0, Math.min(1, ratio)) * 100}%`;
    };
    set('u-hp', h.hp);
    set('u-fo', h.force);
    set('u-st', h.stamina);
    set('u-cm', h.comboMeter);
    this.el['u-mult'].textContent = h.rush ? 'KRAFTRAUSCH' : `x${h.mult.toFixed(1)}`;
    this.el['u-mult'].classList.toggle('rush', h.rush);
    this.el['u-score'].textContent = h.score.toLocaleString('de-DE');
    this.el['u-wave'].innerHTML =
      `${h.wave} · Gegner <b>${h.enemies}</b> · Arena <b>${Math.round(h.area * 100)} %</b>`;
  }

  hint(text: string, ms = 1800): void {
    const e = this.el['u-hint'];
    if (text !== this.lastHint || !e.classList.contains('on')) e.textContent = text;
    this.lastHint = text;
    e.classList.add('on');
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => e.classList.remove('on'), ms);
  }
  banner(title: string, sub = '', ms = 2600): void {
    const e = this.el['u-banner'];
    e.querySelector('h1')!.textContent = title;
    e.querySelector('p')!.textContent = sub;
    e.classList.add('on');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => e.classList.remove('on'), ms);
  }
  bossBar(on: boolean, name = '', hp = 1, posture = 0, phase = 'A'): void {
    const b = this.el['u-boss'];
    b.style.display = on ? 'block' : 'none';
    if (!on) return;
    this.el['u-bossnm'].textContent = `${name} · Phase ${phase}`;
    this.el['u-bosshp'].style.width = `${hp * 100}%`;
    this.el['u-bosspost'].style.width = `${Math.min(1, posture) * 100}%`;
  }
  mash(p: number, on: boolean): void {
    this.el['u-mash'].style.display = on ? 'block' : 'none';
    this.el['u-mashbar'].style.width = `${Math.min(1, p) * 100}%`;
  }
  finisherPrompt(on: boolean): void {
    this.el['u-fin'].style.display = on ? 'block' : 'none';
  }
  setTarget(x: number, y: number, visible: boolean, hp = 1, armor = 0): void {
    const t = this.el['u-target'];
    t.style.opacity = visible ? '1' : '0';
    if (!visible) return;
    t.style.left = `${x}px`;
    t.style.top = `${y}px`;
    this.el['u-thp'].style.width = `${hp * 100}%`;
    this.el['u-tarm'].style.width = `${armor * 100}%`;
    this.el['u-tarm'].parentElement!.style.display = armor > 0 ? 'block' : 'none';
  }
  damageFlash(): void {
    const d = this.el['u-dmg'];
    d.style.transition = 'none';
    d.style.opacity = '1';
    requestAnimationFrame(() => {
      d.style.transition = 'opacity .5s';
      d.style.opacity = '0';
    });
  }

  showResult(victory: boolean, s: RunStats, rank: string): void {
    const r = this.el['u-result'];
    const m = Math.floor(s.seconds / 60),
      sec = Math.floor(s.seconds % 60);
    r.innerHTML = `<h1 style="font-size:54px">${victory ? 'SIEG' : 'GEFALLEN'}</h1><h2>${victory ? 'Der Wächter ist besiegt' : 'Der Wipfel fordert seinen Preis'}</h2>
      <div class="rank">${rank}</div>
      <table>
        <tr><td>Punkte</td><td>${s.score.toLocaleString('de-DE')}</td></tr>
        <tr><td>Kombo-Rekord</td><td>x${s.maxMultiplier.toFixed(1)}</td></tr>
        <tr><td>Abgrund-Kills</td><td>${s.abyssKills}</td></tr>
        <tr><td>Umgebungs-Kills</td><td>${s.envKills}</td></tr>
        <tr><td>Zeit</td><td>${m}:${String(sec).padStart(2, '0')}</td></tr>
      </table>
      <button id="b-again">Neustart (Enter)</button>`;
    (r.querySelector('#b-again') as HTMLElement).onclick = () => this.cb.onRestart();
    r.classList.add('on');
  }
  hideResult(): void {
    this.el['u-result'].classList.remove('on');
  }
}
