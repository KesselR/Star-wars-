# Wipfelfall (Arbeitstitel)

Spielbare Browser-Demo eines Third-Person-Kraft-Action-Spiels: Baumkronen-Arena, Seilbrücken, Kräne, Abgrund, drei Wellen und ein Bosskampf („Der Wächter“).
Technik: TypeScript (strict), Vite, Three.js, Rapier (WASM), Fixed-Timestep-Simulation mit 60 Hz.

> Nicht-kommerzielles Fan-/Lernprojekt, stilistisch von Kraft-Action-Spielen inspiriert. Es enthält **keine** Original-Assets, -Namen oder -Marken von Lucasfilm/Disney. Alle Figuren, Texturen und Klänge sind eigene, prozedural erzeugte Platzhalter. Der Spieler ist ein namenloser „Schüler“.

## Starten

```bash
npm ci
npm run dev        # Entwicklungsserver (http://localhost:5173)
npm run build      # Typecheck + Produktionsbuild
npm run preview    # Build lokal ansehen (Port 4173)
npm run lint && npm test && npm run e2e
FULLRUN=1 npm run e2e -- fullrun   # Bot-Durchlauf Welle 1 → Boss (langsam, nicht im CI)
```

Das Audio startet erst nach dem ersten Klick (Browser-Vorgabe).

## Steuerung

| Aktion                                          | Tastatur/Maus     | Gamepad |
| ----------------------------------------------- | ----------------- | ------- |
| Bewegen / Kamera                                | WASD / Maus       | Sticks  |
| Leichter / schwerer Angriff (3er-Kombo)         | LMB / RMB         | X / Y   |
| Kraftstoß (halten = aufladen)                   | Q                 | LB      |
| Kraftgriff (halten, zielen, loslassen = werfen) | E                 | RB      |
| Kraftblitz (halten)                             | F                 | LT      |
| Springen / Rolle                                | Leertaste / Shift | A / B   |
| Blocken (kurz vor Treffer = Parade)             | R                 | RT      |
| Pause                                           | Esc / P           | Start   |

Hinweis: Die Blocktaste R ist eine Ergänzung zum Konzept (Phase A des Bosses verlangt Block/Parade).

## Spielablauf

Welle 1 (6 Späher) → Welle 2 (8 Gegner inkl. 2 Schildträger, eine Brücke wird beschossen) → Welle 3 (10 Gegner, 2 Schützen auf Türmen, Kräne aktiv, Arena ≈ 60 %) → Boss mit drei Phasen (Duell, Kraftstoß/Kraftgriff auf den Spieler, Haltungsbruch und Finisher) → Ergebnisbildschirm mit Rang D–S.

Schildträger lassen sich nur mit Kraftgriff (Schild entreißen), Kraftblitz oder Kraftstoß aus der Deckung brechen.

## Qualitätsstufen und Debug

Low/Medium/High im Menü. Für Tests existiert `window.__wipfel` (Simulation vorspulen, Eingaben setzen, Statistik). Gemessen: ca. 185–230 Draw Calls (Welle 1). **F3** (oder `?perf` an der URL) blendet ein Leistungs-Overlay ein: FPS (Mittel und 1 % Low), Frame-Zeit, Draw Calls, Dreiecke, GPU-Name. Damit lassen sich die 60 FPS auf der eigenen GPU prüfen (siehe `docs/ENTSCHEIDUNGEN.md`, „Offene Messung“).

## Lizenz/Credits

Siehe [CREDITS.md](CREDITS.md), Entwurfsnotizen in [docs/DESIGN.md](docs/DESIGN.md), Entscheidungsprotokoll in [docs/ENTSCHEIDUNGEN.md](docs/ENTSCHEIDUNGEN.md).
Screenshots entstehen beim lokalen Start (`npm run dev`); im Repo sind keine Binärdateien abgelegt.

## Deployment

`.github/workflows/deploy.yml` baut, prüft (Typecheck, Lint, Vitest, Playwright) und deployt auf GitHub Pages, **nur vom Branch `main`**. In den Repo-Einstellungen unter Pages die Quelle „GitHub Actions“ wählen.
