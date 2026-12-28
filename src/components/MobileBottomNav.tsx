import React from 'react';
import type { SoccerView } from './soccer/SoccerBoard';

interface MobileBottomNavProps {
  view: SoccerView;
  onView: (view: SoccerView) => void;
  liveMatchesCount: number;
  onOpenDrawer: () => void;
}

const ITEMS: [SoccerView, string, React.ReactNode][] = [
  ['games', 'Partidos', <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>],
  ['hits', 'Cumplidos', <><path d="M12 3l8 2.5v6c0 5-3.5 8-8 9.5-4.5-1.5-8-4.5-8-9.5v-6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>],
  ['favorites', 'Favoritos', <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />]
];

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ view, onView, liveMatchesCount, onOpenDrawer }) => (
  <nav className="gx gx-nav" aria-label="Navegación principal">
    {ITEMS.map(([key, name, icon]) => (
      <button type="button" key={key} aria-pressed={view === key} onClick={() => onView(key)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>
        {name}
        {key === 'games' && liveMatchesCount > 0 && <i title="Partidos en vivo">{liveMatchesCount}</i>}
      </button>
    ))}
    <button type="button" data-tour="tour-mobile-menu" onClick={onOpenDrawer}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
      Ligas y menú
    </button>
  </nav>
);
