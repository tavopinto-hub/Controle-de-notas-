export const PREDEFINED_AGENTES = [
  'Andre Brito',
  'Cadu Quintanilha',
  'Felipe Bittencourt',
  'Márcio Bittencourt',
  'Gustavo Vianna',
  'Rodrigo Rodrigues',
  'Gabriel Martins',
  'Thomas Bedinelli',
  'Joga 10'
] as const;

export const PREDEFINED_CAPTADORES = PREDEFINED_AGENTES;

export type AgenteName = typeof PREDEFINED_AGENTES[number];
export type CaptadorName = AgenteName;

// Restrained neutral styling to keep the interface clean and uncluttered
const NEUTRAL_STYLE = { bg: 'bg-zinc-100', text: 'text-zinc-700', border: 'border-zinc-200' };

export function getAgenteColor(_name: string) {
  return NEUTRAL_STYLE;
}

export const getCaptadorColor = getAgenteColor;
