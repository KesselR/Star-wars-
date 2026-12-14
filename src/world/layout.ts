/** Geometrie der Arena (Meter). Alle Oberflächen liegen auf y = 0. */
export const CORE_R = 13;
export const SAT_R = 6;
export const SAT_DIST = 30;
export const BRIDGE_W = 3.4;
export const BRIDGE_START = CORE_R - 0.5;
export const BRIDGE_END = SAT_DIST - SAT_R + 0.5;
export const RAIL_R = CORE_R - 0.45;
export const RAIL_SEGMENTS = 24;
export const BRIDGE_COUNT = 4;

export const bridgeAngle = (k: number): number => (k * Math.PI) / 2;
export const satCenter = (k: number): { x: number; z: number } => ({
  x: Math.cos(bridgeAngle(k)) * SAT_DIST,
  z: Math.sin(bridgeAngle(k)) * SAT_DIST,
});
/** Fläche der begehbaren Teile (für „Arena 60 %“-Anzeige). */
export const AREA_CORE = Math.PI * CORE_R * CORE_R;
export const AREA_SAT = Math.PI * SAT_R * SAT_R;
export const AREA_BRIDGE = BRIDGE_W * (BRIDGE_END - BRIDGE_START);
