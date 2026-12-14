# Design

## Architektur

- `src/core`: reine Logik ohne Three/Rapier (Combo, Kraftmeter, Token-Pool, Rang, StateMachine, EventBus, FixedLoop). Vollständig mit Vitest getestet.
- `src/systems`: Eingabe, Physik-Wrapper, Audio, Kamera, Projektile, UI, Wellenregie.
- `src/world`: Arena (analytische Bodenabfrage `surfaceAt`, `resolveMove`), Brücken, Kräne, Türme, Props, Umgebung.
- `src/entities`: Rig (prozedurales Kapsel-Skelett), Spieler, Gegner, Boss, Kraftfähigkeiten.
- `src/render`: Renderer, Post-FX, GPU-Partikel, Effekte.
- `src/game.ts`: verdrahtet alles, besitzt die Fixed-Timestep-Schleife (60 Hz, Rendering interpoliert, Zeitskalierung für Hitstop/Slow-Mo/Rausch).

## Kernentscheidungen

- **Kinematische Figuren, dynamische Props:** Spieler/Gegner laufen kinematisch auf analytischem Boden (deterministisch, billig); Rapier simuliert Brücken (Revolute-Gelenke), Kranlasten (Seilgelenke), Trümmer und Ragdoll-light.
- **Brücken:** intakt als statische Collider und Instanced Meshes (2 Draw Calls); beim Zerstören werden Planken dynamisch, Anker gelöst.
- **KI:** Zustandsautomat je Gegner, max. 3 gleichzeitige Angreifer über Attack-Token, Wegfindung über einen Wegpunktgraphen (Kern–Brücke–Satellit).
- **Look:** ACES, Bloom über HDR-Schwelle (pseudo-selektiv), Colour-Grade-Shader mit Shockwave-Verzerrung, Vignette; Partikel im Vertex-Shader.
- **Kraftgriff/-stoß/-blitz:** siehe `src/entities/abilities.ts`; Blitz mit Kettenwirkung (3 Ziele) und Rüstungsabbau.
