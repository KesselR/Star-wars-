import { Game } from './game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;

Game.create(canvas, ui)
  .then((game) => {
    (window as unknown as { __wipfel: unknown }).__wipfel = game.debugApi();
  })
  .catch((err) => {
    console.error('Start fehlgeschlagen', err);
    ui.innerHTML = `<div style="padding:40px;color:#fff">Start fehlgeschlagen: ${String(err)}<br>WebGL2 erforderlich.</div>`;
  });
