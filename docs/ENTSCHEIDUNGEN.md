# Entscheidungsprotokoll

## Reihenfolge der Schritte

1. **Gerüst:** Vite, TypeScript strict, ESLint, Prettier, Vitest, CI. Begründung: Qualitätswerkzeuge vor Code, damit jede spätere Änderung geprüft wird.
2. **Kern (Schleife, Eingabe, Physik, Kamera):** feste 60-Hz-Simulation entkoppelt vom Rendering; ohne sie wären Physik und Tests nicht reproduzierbar.
3. **Arena, Brücken, Kräne:** Rapier-Gelenke für Seile/Planken; der intakte Zustand ist statisch, um Draw Calls und Rechenzeit zu sparen.
4. **Spieler und Fähigkeiten:** Kombo, Rolle, Block/Parade, Kraftstoß/-griff/-blitz.
5. **Gegner, KI, Wellen:** Token-System gegen Gegnerschwärme; Wellenregie skriptet Brückenbeschuss und Krane.
6. **Boss „Der Wächter“:** drei Phasen, Haltungsbruch, zwei Finisher (Kraftwurf in den Abgrund, Schwert).
7. **Post-Processing, Partikel, Audio:** Look und Feedback (Hitstop, Slow-Mo, Shake).
8. **Menü, Pause, Ergebnis, Rang.**
9. **Tests, Deployment, Doku.**

## Abweichungen und Zusätze

- Blocktaste R ergänzt (Phase A verlangt Block/Parade).
- Heilung bei Kill und Wellenende ergänzt (Balance der Demo).
- Selektiver Bloom über HDR-Schwelle statt Layer-Masken: weniger Passes, ausreichend für die Demo.
- Colour-Grading analytisch im Shader statt echter 3D-LUT.
- Restart per `location.reload()` mit Autostart-Flag in `sessionStorage`: robust, aber kein sauberer In-Process-Neuaufbau.
- Kein Pull Request pro Meilenstein: Das Remote hatte keinen Basis-Branch, und PRs wurden nicht ausdrücklich angefordert. Entwicklung auf `claude/zealous-turing-0w3xbr`; Deployment nur von `main`.

## Gefundene Fehler (Auswahl)

- Schwacher Bolzentreffer während eines Angriffs ließ den Spieler ohne Angriffsdaten im Zustand `attack` (Absturz): behoben.
- Nahe Partikel füllten den Bildschirm (Whiteout im Finisher): Near-Fade und Punktgrößen-Kappe im Vertex-Shader.
- Draw Calls 347–371: Brücken und Lampen instanziert, jetzt ca. 230.

## Bekannte Schwächen

- Charaktere sind Kapsel-Rigs mit Keyframe-Posen, keine Skelettmodelle.
- Kein SSAO, kein Depth of Field; Musik und Klang wurden nicht gehört, nur auf Fehlerfreiheit geprüft.
- Wegfindung über Graphen, keine Navmesh; Kämpfe in engen Winkeln können hakeln.
- Der Bot-Durchlauf (`tests/e2e/fullrun.spec.ts`, `FULLRUN=1`) ist ein Gottmodus-Bot: Er belegt die Spielbarkeit des Ablaufs, nicht Balance oder Schwierigkeit.

## Offene Messung: echte GPU

In dieser Entwicklungsumgebung steht keine GPU zur Verfügung (Software-Rendering, ~10 FPS). 60 FPS sind daher **nicht gemessen**. Zur Messung: `npm run dev` oder die Pages-Version öffnen, mit **F3** das Overlay einschalten, Qualität Low/Medium/High im Menü wechseln, Welle 3 und Boss spielen und FPS, 1 % Low, Draw Calls ablesen. Zielwerte: ≥ 60 FPS (Medium), 1 % Low ≥ 45, ≤ ~300 Draw Calls.

## Durchgehender Lauf (Bot)

Gottmodus-Bot, Software-Rendering: Welle 1 → 2 → 3 (Arena 60 %) → Boss (Phase A–C, Finisher) → Ergebnis, keine Konsolenfehler. Dabei gefundene und behobene Punkte:

- Gegner ohne Wegverbindung (Pistolenschütze auf abgetrenntem Satelliten) blieben dauerhaft stehen und blockierten das Wellenende. Jetzt: nach 8 s ohne Pfad Rückführung per Seilrutsche (`noPathT` in `enemy.ts`).
- Turmschützen sind mit Kraftblitz und Kraftgriff erreichbar (Zielkegel hängt an der Kameraausrichtung); der Bot braucht dafür gerenderte Frames, da die Kamera erst beim Rendern aktualisiert wird.

## Nächste Schritte

Echte Charaktermodelle/Animationen, sauberer In-Process-Restart, zweites Szenario, Fertigkeitenbaum, Controller-Rumble, Navmesh, Profiling auf echter Hardware.
