import React, { useEffect, useState } from 'react';
import type { ActiveSport } from '../types';
import type { SoccerView } from './soccer/SoccerBoard';
import type { BasketLeagueBlock } from './basket/leagues';
import type { LeagueBlock } from './soccer/leagueLook';
import { Brand } from './Brand';
import { LeagueMark } from './soccer/shared';
import { useThemeMode } from '../services/themeService';

interface SideMenuProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  open: boolean;
  onClose: () => void;
  sport: ActiveSport;
  onSelectSport: (sport: ActiveSport) => void;
  view: SoccerView;
  onSelectView: (view: SoccerView) => void;
  isLive: boolean;
  onSelectLive: () => void;
  matchesCount: number;
  liveCount: number;
  leagues: LeagueBlock[];
  selectedLeague: string;
  /** Tocar el torneo ya elegido quita el filtro ('ALL'). */
  onSelectLeague: (key: string) => void;
  basketballLeagues: BasketLeagueBlock[];
  selectedBasketballLeague: string;
  onSelectBasketballLeague: (key: string) => void;
  isAdmin: boolean;
  onLogoClick: () => void;
  onOpenAdmin: () => void;
  onOpenGuide: () => void;
  onLogout: () => void;
}

const ICONS = {
  games: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  hits: <><path d="M12 3l8 2.5v6c0 5-3.5 8-8 9.5-4.5-1.5-8-4.5-8-9.5v-6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
  favorites: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  live: <><circle cx="12" cy="12" r="2.5" /><path d="M7.5 7.5a6.4 6.4 0 000 9M16.5 7.5a6.4 6.4 0 010 9M4.7 4.7a10.3 10.3 0 000 14.6M19.3 4.7a10.3 10.3 0 010 14.6" /></>,
  ball: <><circle cx="12" cy="12" r="8.5" /><path d="M12 8l3.8 2.8-1.5 4.4H9.7l-1.5-4.4zM12 3.5V8M20 10l-4.2.8M17 19l-2.7-3.8M7 19l2.7-3.8M4 10l4.2.8" /></>,
  basket: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5v17M6 6c3.5 3.5 3.5 8.5 0 12M18 6c-3.5 3.5-3.5 8.5 0 12" /></>,
  panel: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 018 0v2.5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" /></>,
  moon: <path d="M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z" />,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.7 9.5a2.4 2.4 0 114 2c-1 .8-1.7 1.2-1.7 2.3M12 16.6v.1" /></>,
  exit: <path d="M14 4H6v16h8M10 12h10M16.5 8.5L20 12l-3.5 3.5" />,
  side: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M9.5 4.5v15" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />
};

const Icon: React.FC<{ name: keyof typeof ICONS }> = ({ name }) => (
  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>
);

export const SideMenu: React.FC<SideMenuProps> = (p) => {
  const [showAll, setShowAll] = useState(false);
  const { isLight, toggleTheme } = useThemeMode();
  const soccer = p.sport === 'SOCCER';

  useEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.open, p.onClose]);

  /** En el celular, elegir algo cierra el menú. */
  const go = (action: () => void) => () => {
    action();
    p.onClose();
  };

  const view = (key: SoccerView, name: string, count?: number) => (
    <button type="button" className="it" data-tour={key} title={name} aria-pressed={p.view === key && !p.isLive} onClick={go(() => p.onSelectView(key))}>
      <Icon name={key} />
      <span>{name}</span>
      <span className="n">{count}</span>
    </button>
  );

  const league = (key: string, name: string, place: string, count: number, mark: React.ReactNode, on: boolean, select: (key: string) => void) => (
    <button type="button" className="it t" key={key} title={name} aria-pressed={on} onClick={go(() => select(on ? 'ALL' : key))}>
      <span className="gx-tile">{mark}</span>
      <span>{name}{place && <small>{place}</small>}</span>
      <span className="n">{count}</span>
    </button>
  );

  const rows = soccer
    ? p.leagues.map((b) =>
        league(b.key, b.league.name, b.place, b.fixtures.length, <LeagueMark key={b.key} league={b.league} />, p.selectedLeague === b.key, p.onSelectLeague))
    : p.basketballLeagues.map((b) =>
        league(b.key, b.league.name, b.league.country, b.fixtures.length, <LeagueMark key={b.key} league={b.league} />, p.selectedBasketballLeague === b.key, p.onSelectBasketballLeague));
  const tooMany = rows.length > 12;
  const collapseLabel = p.collapsed ? 'Agrandar el menú' : 'Achicar el menú';

  return (
    <>
      <button type="button" className={`gx-scrim${p.open ? ' open' : ''}`} tabIndex={-1} aria-label="Cerrar el menú" onClick={p.onClose} />
      <aside className={`gx gx-menu${p.open ? ' open' : ''}${p.collapsed ? ' rail' : ''}`} aria-label="Menú" data-tour="menu">
        <div className="brand">
          <img className="mark" src="/icon.png" alt="" onClick={p.onLogoClick} />
          <Brand />
          <button type="button" className="icb pc" title={collapseLabel} aria-label={collapseLabel} onClick={p.onToggleCollapsed}><Icon name="side" /></button>
          <button type="button" className="icb cel" aria-label="Cerrar el menú" onClick={p.onClose}><Icon name="close" /></button>
        </div>

        <div className="sport" role="group" aria-label="Deporte">
          <button type="button" title="Fútbol" aria-pressed={soccer} onClick={go(() => p.onSelectSport('SOCCER'))}><Icon name="ball" /><span>Fútbol</span></button>
          <button type="button" title="Baloncesto" aria-pressed={!soccer} onClick={go(() => p.onSelectSport('NBA'))}><Icon name="basket" /><span>Baloncesto</span></button>
        </div>

        <nav className="list" aria-label="Secciones y torneos">
          <div className="pc">
            {view('games', 'Partidos', p.matchesCount)}
            {view('hits', 'Cumplidos')}
            {view('favorites', 'Favoritos')}
          </div>
          <button type="button" className="it" title="En vivo" aria-pressed={p.isLive} onClick={go(p.onSelectLive)}>
            <Icon name="live" />
            <span>En vivo</span>
            <span className="n">{p.liveCount}</span>
          </button>
          {rows.length > 0 && (
            <div className="grp">
              <h3>Torneos del día <span>{rows.length}</span></h3>
              {tooMany && !showAll ? rows.slice(0, 10) : rows}
              {tooMany && (
                <button type="button" className="more" onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Ver menos' : `Ver los ${rows.length} torneos`}
                </button>
              )}
            </div>
          )}
        </nav>

        <div className={`foot${p.isAdmin ? ' admin' : ''}`}>
          {p.isAdmin && <button type="button" title="Panel privado" onClick={go(p.onOpenAdmin)}><Icon name="panel" /><span>Panel</span></button>}
          <button type="button" title={isLight ? 'Pasar a modo oscuro' : 'Pasar a modo claro'} onClick={toggleTheme}>
            <Icon name={isLight ? 'moon' : 'sun'} /><span>{isLight ? 'Oscuro' : 'Claro'}</span>
          </button>
          <button type="button" title="Guía y ayuda" onClick={go(p.onOpenGuide)}><Icon name="help" /><span>Ayuda</span></button>
          <button type="button" title="Cerrar sesión" onClick={go(p.onLogout)}><Icon name="exit" /><span>Salir</span></button>
        </div>
      </aside>
    </>
  );
};
