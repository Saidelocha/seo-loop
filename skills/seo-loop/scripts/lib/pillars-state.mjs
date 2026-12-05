// The honest state of a pillar, beside its colour. The colour says what the checks found; the state says what that is
// worth: "healthy" means measured in full with nothing wrong, "thin" means measured but too little to call it a pass
// (partly measured, a low volume, a handful of linking sites), "problem" means a finding, "unmeasured" means no data.
// A green that only meant "read" is therefore never shown as healthy.
const THIN = new Set(['LOW_VOLUME', 'LINK_FEW_SOURCES']);
export function stateOf(p, own = []) {
  if (!p || typeof p !== 'object' || p.colour === 'grey') return 'unmeasured';
  if (p.colour === 'red' || p.errors > 0 || p.warnings > 0) return 'problem';
  if (p.colour === 'amber' || own.some((f) => THIN.has(f.code))) return 'thin';
  return 'healthy';
}
