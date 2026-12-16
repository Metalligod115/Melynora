// Approximate classical ranges, expressed as MIDI notes. Range alone cannot
// distinguish overlapping voice types or establish a singer's tessitura.
export const VOICE_TYPES = [
  { name: 'Bass', low: 40, high: 64 },
  { name: 'Baritone', low: 41, high: 65 },
  { name: 'Tenor', low: 48, high: 72 },
  { name: 'Contralto (alto)', low: 53, high: 77 },
  { name: 'Mezzo-soprano', low: 57, high: 81 },
  { name: 'Soprano', low: 60, high: 84 },
];

export function estimateVoiceType(lowHz, highHz) {
  if (!Number.isFinite(lowHz) || !Number.isFinite(highHz) || lowHz <= 0 || highHz <= 0) return [];
  const low = Math.round(69 + 12 * Math.log2(lowHz / 440));
  const high = Math.round(69 + 12 * Math.log2(highHz / 440));
  if (high - low < 12) return [];
  const matches = VOICE_TYPES.map((type) => ({ ...type, distance: Math.abs(type.low - low) + Math.abs(type.high - high) }));
  const best = Math.min(...matches.map((match) => match.distance));
  if (best > 12) return [];
  return matches.filter((match) => match.distance === best).map((match) => match.name);
}
