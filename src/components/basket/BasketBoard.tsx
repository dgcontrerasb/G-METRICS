import React, { useEffect, useMemo, useState } from 'react';
import { getColombiaDateString } from '../../services/apiService';
import {
  BASKETBALL_TOPICS, buildBasketballPicks, gameClock, gameTeamName, isFinishedGame, isLiveGame, isNBA, topicPick,
  type BasketballPicks, type BasketballTopic
} from '../../services/basketballTopics';
import { fetchNBAFixtures } from '../../services/nbaApiService';
import { calculateNBAAnalysis } from '../../services/nbaEngine';
import type { NBAAnalysis, NBAMatchFixture } from '../../types';
import type { MainTab, SoccerView } from '../soccer/SoccerBoard';
import {
  Crest, DayHits, DayPicker, ExportBar, FeaturedCard, HitBar, LeagueSection, Mark, matchCount, NO_HITS, pct, tally
} from '../soccer/shared';
import { basketLeague, groupByBasketLeague } from './leagues';

interface Props {
  view: SoccerView;
  isLoading: boolean;
  loadIssue: { failed: boolean; savedAt?: number };
  onRetry: () => void;
  fixtures: NBAMatchFixture[];
  totalFixtures: number;
  analysesMap: Record<string, NBAAnalysis>;
  leagueLabel: string | null;
  onClearFilters: () => void;
  searchQuery: string;
  currentDate: string;
  onDateChange: (date: string) => void;
  mainTab: MainTab;
  onSelectMainTab: (tab: MainTab) => void;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onClearSelection: () => void;
  onDownloadExcel: (onlySelected: boolean) => void;
  onDownloadPDF: (onlySelected: boolean) => void;
  updatedIds: Set<string>;
  activeId: string | null;
  onOpen: (fixture: NBAMatchFixture, analysis: NBAAnalysis, topic: BasketballTopic) => void;
  onOpenAudit: () => void;
}

const GameRow: React.FC<{
  f: NBAMatchFixture;
  pick: { label: string; short?: string; prob: number; hit: boolean | null } | null;
  active: boolean;
  updated: boolean;
  picking: boolean;
  picked: boolean;
  first: boolean;
  onClick: () => void;
}> = ({ f, pick, active, updated, picking, picked, first, onClick }) => {
  const live = isLiveGame(f);
  const done = isFinishedGame(f);
  const score = live || done ? f.currentScore : undefined;
  const clock = gameClock(f);
  const side = (key: 'home' | 'away') => (
    <span className={`gx-tm${done && score && score[key] < score[key === 'home' ? 'away' : 'home'] ? ' lose' : ''}`}>
      <Crest src={(key === 'home' ? f.homeTeam : f.awayTeam).logo} />
      <span>{gameTeamName(f, key)}</span>
      {score ? <span className="gx-d">{score[key]}</span> : <span />}
    </span>
  );
  return (
    <button
      type="button"
      data-tour={first ? 'match' : undefined}
      className={`gx-row${active ? ' sel' : ''}${updated ? ' goal' : ''}${picked ? ' picked' : ''}`}
      aria-pressed={picking ? picked : undefined}
      aria-current={active || undefined}
      onClick={onClick}
    >
      {picking ? (
        <span className={`gx-check${picked ? ' on' : ''}`}>
          {picked && <svg viewBox="0 0 20 20"><path d="M4 11l4 4 8-10" /></svg>}
        </span>
      ) : (
        <time className={live ? 'live' : ''} aria-label={clock.label}>{clock.period ? <>{clock.period}{clock.time && <><br />{clock.time}</>}</> : clock.label}</time>
      )}
      <span>{side('home')}{side('away')}</span>
      {!pick ? <span className="gx-pk"><small>Sin pronóstico guardado</small></span> : (
        <span className="gx-pk">
          <span className="gx-d">{pct(pick.prob)}<Mark hit={pick.hit} /></span>
          <small>{pick.short || pick.label}</small>
        </span>
      )}
    </button>
  );
};

const HitsView: React.FC<{ onOpenAudit: () => void }> = ({ onOpenAudit }) => {
  const [list, setList] = useState<{ f: NBAMatchFixture; picks: BasketballPicks }[] | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([-1, 0].map((day) => fetchNBAFixtures(getColombiaDateString(day)).then((r) => r.fixtures).catch(() => []))).then((days) => {
      if (!alive) return;
      const seen = new Set<string>();
      setList(days.flat().filter((f) => f.forecast && isFinishedGame(f) && !seen.has(f.id) && seen.add(f.id))
        .map((f) => ({ f, picks: buildBasketballPicks(f, calculateNBAAnalysis(f))! })));
    });
    return () => { alive = false; };
  }, []);

  if (!list) return <div className="gx-blank"><p>Contando los pronósticos cumplidos…</p></div>;
  const main = tally(list.map((x) => x.picks.win.hit));
  const trials = list.filter((x) => x.picks.trial);
  return (
    <>
      <div className="gx-sec"><h2>Pronósticos cumplidos</h2></div>
      {main.total ? (
        <>
          <div className="gx-hit" style={{ marginTop: 0 }}>
            <span className="gx-d">{main.won} de {main.total}</span>
            <span>aciertos entre ayer y hoy</span>
          </div>
          <div className="gx-box" style={{ margin: '14px 0' }}>
            <h3>Ganador por torneo</h3>
            {groupByBasketLeague(list.map((x) => x.f)).map((b) => (
              <HitBar key={b.key} name={b.league.name} hits={list.filter((x) => b.fixtures.includes(x.f)).map((x) => x.picks.win.hit)} />
            ))}
          </div>
          {trials.length > 0 && (
            <div className="gx-box" style={{ margin: '14px 0' }}>
              <h3>Pronósticos de prueba</h3>
              <p className="gx-empty">Solo NBA. No suman en los aciertos de arriba.</p>
              {BASKETBALL_TOPICS.filter((t) => t.key !== 'win').map((t) => (
                <HitBar key={t.key} name={t.name} hits={trials.map((x) => topicPick(x.picks, t.key)!.hit)} />
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="gx-blank"><h3>{NO_HITS.title}</h3><p>{NO_HITS.text}</p></div>
      )}
      <p className="gx-note">Verde: cumplido. Burdeos: no cumplido. Los aciertos se cuentan solo con el ganador que guardamos antes de cada partido.</p>
      <button type="button" className="gx-btn alt" style={{ width: '100%' }} onClick={onOpenAudit}>Ver los últimos 5 días</button>
    </>
  );
};

const savedDate = (at: number) =>
  new Date(at).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });

export const BasketBoard: React.FC<Props> = (p) => {
  const [chosenTopic, setTopic] = useState<BasketballTopic>('win');
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [picking, setPicking] = useState(false);
  const [lastOpened, setLastOpened] = useState<string | null>(null);
  const { view, mainTab, analysesMap } = p;

  const searching = p.searchQuery.trim().length > 0;
  const onlyLive = mainTab === 'LIVE' && view === 'games' && !searching;
  const items = useMemo(
    () => p.fixtures.filter((f) => !onlyLive || isLiveGame(f)).map((f) => {
      const analysis = analysesMap[f.id] || calculateNBAAnalysis(f);
      return { f, analysis, picks: buildBasketballPicks(f, analysis) };
    }),
    [p.fixtures, onlyLive, analysesMap]
  );
  // Los pronósticos de prueba solo existen en la NBA; sin partidos de la NBA queda solo el ganador.
  const hasTrial = items.some((x) => x.picks?.trial);
  const topic = hasTrial ? chosenTopic : 'win';
  const shown = useMemo(() => items.filter((x) => topic === 'win' || topicPick(x.picks, topic) || (!x.picks && isNBA(x.f))), [items, topic]);
  const byId = useMemo(() => new Map(items.map((x) => [x.f.id, x])), [items]);
  const blocks = useMemo(() => groupByBasketLeague(shown.map((x) => x.f)), [shown]);
  const featured = useMemo(
    () => items.flatMap(({ f, picks }) => (picks ? [{ f, win: picks.win }] : [])).sort((a, b) =>
      Number(isFinishedGame(a.f)) - Number(isFinishedGame(b.f)) || Number(isNBA(b.f)) - Number(isNBA(a.f)) || b.win.prob - a.win.prob
    ).slice(0, 6),
    [items]
  );
  const liveCount = p.fixtures.filter(isLiveGame).length;
  const byProb = mainTab === 'TOP_PICKS';
  const activeId = p.activeId || lastOpened;

  const open = (id: string, key: BasketballTopic) => {
    const x = byId.get(id)!;
    setLastOpened(id);
    p.onOpen(x.f, x.analysis, key);
  };
  const stopPicking = () => { setPicking(false); p.onClearSelection(); };
  const row = (f: NBAMatchFixture, first: boolean) => (
    <GameRow
      key={f.id}
      f={f}
      pick={topicPick(byId.get(f.id)!.picks, topic)}
      active={!picking && activeId === f.id}
      updated={p.updatedIds.has(f.id)}
      picking={picking}
      picked={p.selectedIds.has(f.id)}
      first={first}
      onClick={() => (picking ? p.onToggleSelect(f.id) : open(f.id, topic))}
    />
  );

  if (view === 'hits') return <main className="gx w-full max-w-2xl mx-auto"><HitsView onOpenAudit={p.onOpenAudit} /></main>;

  return (
    <main className="gx w-full max-w-2xl mx-auto">
      <DayPicker current={p.currentDate} onChange={p.onDateChange} />
      {p.isLoading ? (
        <div className="gx-blank"><h3>Cargando los partidos…</h3></div>
      ) : p.loadIssue.failed ? (
        <div className="gx-blank" role="alert">
          <h3>No pudimos cargar los partidos</h3>
          <p>Los marcadores de baloncesto no responden en este momento. Intenta de nuevo en unos minutos.</p>
          <button type="button" className="gx-btn" onClick={p.onRetry}>Intentar de nuevo</button>
        </div>
      ) : (
        <>
          {p.loadIssue.savedAt && (
            <p className="gx-note" role="status">
              Sin conexión con los marcadores. Estás viendo los datos guardados el {savedDate(p.loadIssue.savedAt)}.{' '}
              <button type="button" className="gx-link" onClick={p.onRetry}>Intentar de nuevo</button>
            </p>
          )}
          {view === 'favorites' && <div className="gx-sec"><h2>Tus favoritos</h2></div>}
          {view === 'games' && !searching && !onlyLive && items.length > 0 && (
            <>
              <DayHits hits={items.map((x) => x.picks?.win.hit ?? null)} />
              {featured.length > 0 && <div className="gx-sec"><h2>Recomendados</h2><span>Desliza para ver más</span></div>}
              <div className="gx-car">
                {featured.map(({ f, win }) => (
                  <FeaturedCard
                    key={f.id}
                    league={basketLeague(f)}
                    home={{ ...f.homeTeam, name: gameTeamName(f, 'home') }}
                    away={{ ...f.awayTeam, name: gameTeamName(f, 'away') }}
                    middle={(isLiveGame(f) || isFinishedGame(f)) && f.currentScore ? `${f.currentScore.home} - ${f.currentScore.away}` : f.time}
                    pick={win}
                    active={activeId === f.id}
                    onClick={() => open(f.id, 'win')}
                  />
                ))}
              </div>
            </>
          )}

          {items.length > 0 ? (
            <>
              {hasTrial && (
                <div className="gx-tabs" role="group" aria-label="Qué pronóstico ver">
                  {BASKETBALL_TOPICS.map((t) => (
                    <button type="button" key={t.key} aria-pressed={topic === t.key} onClick={() => setTopic(t.key)}>{t.name}</button>
                  ))}
                </div>
              )}
              {topic !== 'win' && (
                <p className="gx-trial">
                  Pronóstico de prueba: nos sirve para mejorar la app y no suma en los aciertos.
                  {shown.length < items.length && ' Solo está en la NBA; en los demás torneos damos el ganador.'}
                </p>
              )}
              <div className="gx-ord">
                <span>{matchCount(shown.length)}</span>
                {onlyLive ? (
                  <button type="button" className="gx-link" onClick={() => p.onSelectMainTab('ALL_LEAGUES')}>Ver todos</button>
                ) : (
                  <button type="button" className="gx-link" onClick={() => p.onSelectMainTab(byProb ? 'ALL_LEAGUES' : 'TOP_PICKS')}>
                    {byProb ? 'Agrupar por torneo' : 'Ordenar por probabilidad'}
                  </button>
                )}
                {liveCount > 0 && mainTab !== 'LIVE' && view === 'games' && (
                  <button type="button" className="gx-link" style={{ color: 'var(--gx-wine)' }} onClick={() => p.onSelectMainTab('LIVE')}>{liveCount} en vivo</button>
                )}
                <button type="button" className="gx-link" onClick={() => (picking ? stopPicking() : setPicking(true))}>
                  {picking ? 'Cancelar' : 'Elegir para PDF o Excel'}
                </button>
              </div>
              {byProb ? (
                <div className="gx-lg">
                  {[...shown].sort((a, b) => (topicPick(b.picks, topic)?.prob ?? -1) - (topicPick(a.picks, topic)?.prob ?? -1)).map((x, i) => row(x.f, i === 0))}
                </div>
              ) : blocks.map((b, i) => {
                const closed = shut[b.key] ?? (i > 1 && !searching && !b.fixtures.some(isLiveGame));
                return (
                  <LeagueSection
                    key={b.key}
                    league={b.league}
                    place={b.league.country}
                    closed={closed}
                    onToggle={() => setShut((s) => ({ ...s, [b.key]: !closed }))}
                    hits={topic === 'win' ? b.fixtures.map((f) => byId.get(f.id)!.picks?.win.hit ?? null) : []}
                    count={b.fixtures.length}
                  >
                    {b.fixtures.map((f, j) => row(f, i === 0 && j === 0))}
                  </LeagueSection>
                );
              })}
              {p.leagueLabel && view === 'games' && !searching && (
                <p className="gx-note">
                  Estás viendo: {p.leagueLabel}.{' '}
                  <button type="button" className="gx-link" onClick={p.onClearFilters}>Ver los {p.totalFixtures} partidos del día</button>
                </p>
              )}
            </>
          ) : (
            <div className="gx-blank">
              <h3>
                {searching ? 'No encontramos partidos con esa búsqueda'
                  : view === 'favorites' ? 'No tienes favoritos este día'
                  : onlyLive ? 'No hay partidos en vivo ahora' : 'No hay partidos para mostrar este día'}
              </h3>
              <p>{view === 'favorites' && !searching ? 'Abre un partido y toca la estrella para guardarlo aquí.' : 'Prueba con otro día o mira todos los partidos.'}</p>
              {onlyLive ? (
                <button type="button" className="gx-btn" onClick={() => p.onSelectMainTab('ALL_LEAGUES')}>Ver todos los partidos</button>
              ) : view === 'games' && p.totalFixtures > 0 && (
                <button type="button" className="gx-btn" onClick={p.onClearFilters}>Ver los {p.totalFixtures} partidos del día</button>
              )}
            </div>
          )}

          {picking && (
            <ExportBar count={p.selectedIds.size} onPDF={() => p.onDownloadPDF(true)} onExcel={() => p.onDownloadExcel(true)} onCancel={stopPicking} />
          )}
        </>
      )}
    </main>
  );
};
