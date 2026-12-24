/** Squad colors and patterns shared by characters, wake ribbons, markers and the HUD. */
export type SquadPattern = 'solid' | 'chevron' | 'dash' | 'dots' | 'bars';

export interface SquadStyle {
  color: string;
  pattern: SquadPattern;
  name: string;
}

/** Your own squad always uses this style, whatever its index. */
export const ALLY_STYLE: SquadStyle = { color: '#38e0c0', pattern: 'solid', name: 'Your squad' };

const ENEMY_STYLES: SquadStyle[] = [
  { color: '#ff7a4d', pattern: 'chevron', name: 'Ember' },
  { color: '#ff5fa2', pattern: 'dash', name: 'Rose' },
  { color: '#ffd23f', pattern: 'dots', name: 'Amber' },
  { color: '#a78bfa', pattern: 'bars', name: 'Violet' },
  { color: '#f2555a', pattern: 'chevron', name: 'Coral' },
  { color: '#c6e05a', pattern: 'dash', name: 'Lime' },
  { color: '#ff9bd2', pattern: 'dots', name: 'Orchid' },
  { color: '#e0a370', pattern: 'bars', name: 'Clay' },
];

export function squadStyle(squad: number, viewerSquad: number): SquadStyle {
  if (squad === viewerSquad) return ALLY_STYLE;
  return ENEMY_STYLES[(squad > viewerSquad ? squad - 1 : squad) % ENEMY_STYLES.length]!;
}
