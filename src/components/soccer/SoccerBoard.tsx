import React, { useEffect, useMemo, useState } from 'react';
import type { ActiveSport, MatchAnalysis, MatchFixture } from '../../types';
import { fetchFinishedToday, fetchUpcomingFixtures, getColombiaDateString } from '../../services/apiService';
import { calculateMatchAnalysis } from '../../services/mathEngine';
import {
  TOPICS, buildMatchPicks, clockLabel, isFinishedMatch, isLiveMatch, offInfo, teamColor, teamName,
  type TopicKey, type TopicPick
} from '../../services/soccerTopics';
import { groupByLeague } from './leagueLook';
import { Crest, LeagueMark, LeagueTag, Mark, pct } from './shared';

export type SoccerView = 'games' | 'hits' | 'favorites';
export type MainTab = 'TOP_PICKS' | 'ALL_LEAGUES' | 'LIVE';

interface Props {
  view: SoccerView;
  onSelectView: (view: SoccerView) => void;
  isLoading: boolean;
  fixtures: MatchFixture[];
  totalFixtures: number;
  analysesMap: Record<string, MatchAnalysis>;
  isMainLeaguesFilter: boolean;
  leagueLabel: string | null;
  hasOtherFilters: boolean;
  onShowMainLeagues: () => void;
  onClearFilters: () => void;
  searchQuery: string;
  isSearchingOtherDays: boolean;
  otherDayMatches: { dateLabel: string; fixture: MatchFixture; analysis: MatchAnalysis }[];
  currentDate: string;
  onDateChange: (date: string) => void;
  mainTab: MainTab;
  onSelectMainTab: (tab: MainTab) => void;
  onSelectSport: (sport: ActiveSport) => void;
  favoriteIds: Set<string>;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onClearSelection: () => void;
  onDownloadExcel: (onlySelected: boolean) => void;
  onDownloadPDF: (onlySelected: boolean) => void;
  updatedIds: Set<string>;
  activeId: string | null;
  onOpen: (fixture: MatchFixture, analysis: MatchAnalysis, topic: TopicKey) => void;
  onOpenAudit: () => void;
}

const dayLabel = (offset: number, date: string): string => {
  const d = new Date(`${date}T12:00:00`);
  if (offset <= 1) return `${offset < 0 ? 'Ayer' : offset ? 'Mañana' : 'Hoy'} ${d.getDate()}`;
  return `${['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][d.getDay()]} ${d.getDate()}`;
};

const matches = (n: number) => `${n} ${n === 1 ? 'partido' : 'partidos'}`;
const tally = (hits: (boolean | null)[]) => {
  const done = hits.filter((h) => h !== null);
  return { won: done.filter(Boolean).length, total: done.length };
};

const MatchRow: React.FC<{
  f: MatchFixture;
  pick: TopicPick;
  active: boolean;
  updated: boolean;
  picking: boolean;
  picked: boolean;
  first: boolean;
  onClick: () => void;
}> = ({ f, pick, active, updated, picking, picked, first, onClick }) => {
  const score = isLiveMatch(f) || isFinishedMatch(f) ? f.currentScore : undefined;
  const off = offInfo(f);
  const side = (key: 'home' | 'away') => {
    const team = key === 'home' ? f.homeTeam : f.awayTeam;
    const other = key === 'home' ? 'away' : 'home';
    const lost = isFinishedMatch(f) && score && score[key] < score[other];
    return (
      <span className={`gx-tm${lost ? ' lose' : ''}`}>
        <Crest src={team.logo} />
        <span>{teamName(f, key)}</span>
        {score ? <span className="gx-d">{score[key]}</span> : <span />}
      </span>
    );
  };
  return (
    <button
      type="button"
      data-tour={first ? 'tour-match-card' : undefined}
      className={`gx-row${off ? ' off' : ''}${active ? ' sel' : ''}${updated ? ' goal' : ''}${picked ? ' picked' : ''}`}
      aria-pressed={picking ? picked : undefined}
      aria-current={active || undefined}
      onClick={onClick}
    >
      {picking ? (
        <span className={`gx-check${picked ? ' on' : ''}`}>
          {picked && <svg viewBox="0 0 20 20"><path d="M4 11l4 4 8-10" /></svg>}
        </span>
      ) : (
        <time className={isLiveMatch(f) ? 'live' : ''}>{clockLabel(f)}</time>
      )}
      <span>{side('home')}{side('away')}</span>
      {off ? <span className="gx-pk"><b>{off.label}</b><small>{off.short}</small></span> : (
        <span className="gx-pk">
          <span className="gx-d">{pct(pick.prob)}<Mark hit={pick.hit} /></span>
          <small>{pick.label}</small>
        </span>
      )}
    </button>
  );
};

const COUNT_NOTE = 'Los aciertos se cuentan solo con el pronóstico recomendado, que es el principal de cada partido. Los cancelados o aplazados no cuentan.';

const HitsView: React.FC<{ onOpenAudit: () => void }> = ({ onOpenAudit }) => {
  const [list, setList] = useState<{ f: MatchFixture; hits: Record<TopicKey, boolean | null> }[] | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetchUpcomingFixtures(getColombiaDateString(-1), { forceRefresh: false }).then((r) => r.fixtures).catch(() => []),
      fetchFinishedToday()
    ]).then((days) => {
      if (!alive) return;
      const seen = new Set<string>();
      setList(
        days.flat().filter((f) => isFinishedMatch(f) && !seen.has(f.id) && seen.add(f.id)).map((f) => {
          const { picks } = buildMatchPicks(f, calculateMatchAnalysis(f));
          return {
            f,
            hits: Object.fromEntries(TOPICS.map((t) => [t.key, picks[t.key].hit])) as Record<TopicKey, boolean | null>
          };
        })
      );
    });
    return () => { alive = false; };
  }, []);

  if (!list) return <div className="gx-blank"><p>Contando los pronósticos cumplidos…</p></div>;
  const rec = tally(list.map((x) => x.hits.rec));
  const line = (key: string, name: string, hits: (boolean | null)[]) => {
    const { won, total } = tally(hits);
    if (!total) return null;
    return (
      <div className="gx-ag" key={key}>
        <p><span>{name}</span><span>{won} de {total}</span></p>
        <div className="gx-bar"><i style={{ width: `${(won / total) * 100}%` }} /><i className="end" style={{ flex: 1 }} /></div>
      </div>
    );
  };
  return (
    <>
      <div className="gx-sec"><h2>Pronósticos cumplidos</h2></div>
      {rec.total ? (
        <>
          <div className="gx-hit" style={{ marginTop: 0 }}>
            <span className="gx-d">{rec.won} de {rec.total}</span>
            <span>aciertos entre ayer y hoy</span>
          </div>
          <div className="gx-box" style={{ margin: '14px 0' }}>
            <h3>Recomendados por torneo</h3>
            {groupByLeague(list.map((x) => x.f)).map((b) =>
              line(b.key, b.league.name, list.filter((x) => b.fixtures.includes(x.f)).map((x) => x.hits.rec))
            )}
          </div>
          <div className="gx-box" style={{ margin: '14px 0' }}>
            <h3>Pronósticos de prueba</h3>
            <p className="gx-empty">No suman en los aciertos de arriba. Los usamos para probar y mejorar la app.</p>
            {TOPICS.filter((t) => t.key !== 'rec').map((t) => line(t.key, t.name, list.map((x) => x.hits[t.key])))}
          </div>
        </>
      ) : (
        <div className="gx-blank"><h3>Todavía no hay resultados</h3><p>Aparecerán cuando terminen los partidos.</p></div>
      )}
      <p className="gx-note">{COUNT_NOTE}</p>
      <p className="gx-note" style={{ paddingTop: 0 }}>Dorado: cumplido. Burdeos: no cumplido. Córners y tarjetas solo cuentan cuando se publican los datos del partido.</p>
      <button type="button" className="gx-btn alt" style={{ width: '100%' }} onClick={onOpenAudit}>Ver los últimos 7 días</button>
    </>
  );
};

export const SoccerBoard: React.FC<Props> = (p) => {
  const [topic, setTopic] = useState<TopicKey>('rec');
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [picking, setPicking] = useState(false);
  // En el celular el detalle tapa la lista: al volver queda marcado el último partido abierto.
  const [lastOpened, setLastOpened] = useState<string | null>(null);
  const { analysesMap, favoriteIds, view, mainTab } = p;

  const searching = p.searchQuery.trim().length > 0;
  const today = getColombiaDateString(0);
  const days = useMemo(() => [-1, 0, 1, 2, 3].map((o) => ({ o, date: getColombiaDateString(o) })), [today]);

  const items = useMemo(
    () =>
      p.fixtures
        .filter((f) => view !== 'favorites' || favoriteIds.has(f.id))
        .filter((f) => view !== 'games' || searching || mainTab !== 'LIVE' || isLiveMatch(f))
        .map((f) => {
          const analysis = analysesMap[f.id] || calculateMatchAnalysis(f);
          return { f, analysis, picks: buildMatchPicks(f, analysis).picks };
        }),
    [p.fixtures, view, favoriteIds, searching, mainTab, analysesMap]
  );
  const activeId = p.activeId || lastOpened;
  const open = (f: MatchFixture, analysis: MatchAnalysis, key: TopicKey) => { setLastOpened(f.id); p.onOpen(f, analysis, key); };
  const byId = useMemo(() => new Map(items.map((x) => [x.f.id, x])), [items]);
  const blocks = useMemo(() => groupByLeague(items.map((x) => x.f)), [items]);
  const liveCount = p.fixtures.filter(isLiveMatch).length;
  const day = tally(items.map((x) => x.picks.rec.hit));
  // Primero lo que todavía se puede seguir; lo ya jugado queda al final.
  const featured = useMemo(
    () => items.filter((x) => !offInfo(x.f)).sort((a, b) => Number(isFinishedMatch(a.f)) - Number(isFinishedMatch(b.f)) || b.picks.rec.prob - a.picks.rec.prob).slice(0, 6),
    [items]
  );
  const byProb = mainTab === 'TOP_PICKS';
  const firstId = byProb ? undefined : blocks[0]?.fixtures[0]?.id;

  const row = (f: MatchFixture, first = false) => {
    const x = byId.get(f.id)!;
    return (
      <MatchRow
        key={f.id}
        f={f}
        pick={x.picks[topic]}
        active={!picking && activeId === f.id}
        updated={p.updatedIds.has(f.id)}
        picking={picking}
        picked={p.selectedIds.has(f.id)}
        first={first}
        onClick={() => (picking ? p.onToggleSelect(f.id) : open(f, x.analysis, topic))}
      />
    );
  };

  const stopPicking = () => { setPicking(false); p.onClearSelection(); };

  return (
    <main className="gx w-full max-w-2xl mx-auto">
      <div className="gx-sw gx-sport" role="group" aria-label="Deporte">
        <button type="button" aria-pressed="true">Fútbol</button>
        <button type="button" aria-pressed="false" onClick={() => p.onSelectSport('NBA')}>Baloncesto</button>
      </div>

      <div className="gx-sw gx-views" role="group" aria-label="Sección">
        {([['games', 'Partidos'], ['hits', 'Cumplidos'], ['favorites', 'Favoritos']] as const).map(([k, n]) => (
          <button type="button" key={k} aria-pressed={view === k} onClick={() => p.onSelectView(k)}>{n}</button>
        ))}
      </div>

      {view === 'hits' ? (
        <HitsView onOpenAudit={p.onOpenAudit} />
      ) : (
        <>
          <div className="gx-days" role="group" aria-label="Día">
            {days.map(({ o, date }) => (
              <button type="button" key={date} aria-pressed={date === p.currentDate} onClick={() => p.onDateChange(date)}>
                {dayLabel(o, date)}
              </button>
            ))}
          </div>

          {p.isLoading ? (
            <div className="gx-blank"><h3>Cargando los partidos…</h3></div>
          ) : (
            <>
              {view === 'favorites' && <div className="gx-sec"><h2>Tus favoritos</h2></div>}
              {view === 'games' && !searching && mainTab !== 'LIVE' && items.length > 0 && (
                <>
                  {day.total > 0 && (
                    <div className="gx-hit">
                      <span className="gx-d">{day.won} de {day.total}</span>
                      <span>
                        aciertos del pronóstico principal
                        <span className="gx-ticks" aria-hidden="true">
                          {items.filter((x) => x.picks.rec.hit !== null).slice(0, 40).map((x) => (
                            <i key={x.f.id} className={x.picks.rec.hit ? '' : 'n'} />
                          ))}
                        </span>
                      </span>
                    </div>
                  )}
                  <div className="gx-sec"><h2>Recomendados</h2><span>Desliza para ver más</span></div>
                  <div className="gx-car">
                    {featured.map(({ f, analysis, picks }) => {
                      const played = isLiveMatch(f) || isFinishedMatch(f);
                      return (
                        <button type="button" className={`gx-rec${activeId === f.id ? ' sel' : ''}`} aria-current={activeId === f.id || undefined} key={f.id} onClick={() => open(f, analysis, 'rec')}>
                          <span>
                            <span
                              className="gx-art"
                              style={{
                                '--a': teamColor(f.homeTeam.color, f.homeTeam.alternateColor),
                                '--b': teamColor(f.awayTeam.color, f.awayTeam.alternateColor, '#45413b')
                              } as React.CSSProperties}
                            >
                              <LeagueTag league={f.league} />
                              <span><Crest src={f.homeTeam.logo} />{teamName(f, 'home')}</span>
                              <time className="gx-d">
                                {played && f.currentScore ? `${f.currentScore.home} - ${f.currentScore.away}` : f.time}
                              </time>
                              <span><Crest src={f.awayTeam.logo} />{teamName(f, 'away')}</span>
                            </span>
                            <span className="gx-plate">
                              <span>
                                <small>{picks.rec.hit === null ? 'Recomendado' : picks.rec.hit ? 'Se cumplió' : 'No se cumplió'}</small>
                                {picks.rec.label}
                              </span>
                              <span className="gx-d">{pct(picks.rec.prob)}</span>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {items.length > 0 && (
                <>
                  <div className="gx-tabs" role="group" aria-label="Qué pronóstico ver">
                    {TOPICS.map((t) => (
                      <button type="button" key={t.key} aria-pressed={topic === t.key} onClick={() => setTopic(t.key)}>{t.name}</button>
                    ))}
                  </div>
                  {topic !== 'rec' && (
                    <p className="gx-trial">Pronóstico de prueba: nos sirve para mejorar la app y no suma en los aciertos. Solo cuenta el recomendado.</p>
                  )}
                  <div className="gx-ord">
                    <span>{matches(items.length)}</span>
                    {mainTab === 'LIVE' && view === 'games' && !searching ? (
                      <button type="button" className="gx-link" onClick={() => p.onSelectMainTab('ALL_LEAGUES')}>Ver todos</button>
                    ) : (
                      <button type="button" className="gx-link" onClick={() => p.onSelectMainTab(byProb ? 'ALL_LEAGUES' : 'TOP_PICKS')}>
                        {byProb ? 'Agrupar por torneo' : 'Ordenar por probabilidad'}
                      </button>
                    )}
                    {liveCount > 0 && mainTab !== 'LIVE' && view === 'games' && (
                      <button type="button" className="gx-link" style={{ color: 'var(--gx-wine)' }} onClick={() => p.onSelectMainTab('LIVE')}>
                        {liveCount} en vivo
                      </button>
                    )}
                    <button type="button" className="gx-link" onClick={() => (picking ? stopPicking() : setPicking(true))}>
                      {picking ? 'Cancelar' : 'Elegir para PDF o Excel'}
                    </button>
                  </div>
                  {byProb ? (
                    <div className="gx-lg">
                      {[...items].sort((a, b) => Number(Boolean(offInfo(a.f))) - Number(Boolean(offInfo(b.f))) || b.picks[topic].prob - a.picks[topic].prob).map((x, i) => row(x.f, i === 0))}
                    </div>
                  ) : (
                    blocks.map((b, i) => {
                      const live = b.fixtures.some(isLiveMatch);
                      const closed = shut[b.key] ?? (items.length > 12 && i > 0 && !live && !searching);
                      const done = tally(b.fixtures.map((f) => byId.get(f.id)!.picks[topic].hit));
                      return (
                        <section className="gx-lg" key={b.key}>
                          <button
                            type="button"
                            className="gx-lh"
                            aria-expanded={!closed}
                            onClick={() => setShut((s) => ({ ...s, [b.key]: !closed }))}
                          >
                            <span className="gx-tile"><LeagueMark key={b.key} league={b.league} /></span>
                            <span><strong>{b.league.name}</strong><small>{b.place}</small></span>
                            <span className="n">
                              {topic === 'rec' && done.total ? <>{done.won} de {done.total}<br />aciertos</> : matches(b.fixtures.length)}
                            </span>
                            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 7l6 6 6-6" /></svg>
                          </button>
                          {!closed && b.fixtures.map((f) => row(f, f.id === firstId))}
                        </section>
                      );
                    })
                  )}
                </>
              )}

              {items.length === 0 && (!searching || p.otherDayMatches.length === 0) && (
                <div className="gx-blank">
                  <h3>
                    {searching
                      ? p.isSearchingOtherDays ? 'Buscando en los próximos días…' : 'No encontramos partidos con esa búsqueda'
                      : view === 'favorites' ? 'No tienes favoritos este día'
                      : mainTab === 'LIVE' ? 'No hay partidos en vivo ahora' : 'No hay partidos para mostrar este día'}
                  </h3>
                  <p>{view === 'favorites' && !searching ? 'Abre un partido y toca la estrella para guardarlo aquí.' : 'Prueba con otro día o mira todos los partidos.'}</p>
                  {view === 'games' && mainTab === 'LIVE' && !searching ? (
                    <button type="button" className="gx-btn" onClick={() => p.onSelectMainTab('ALL_LEAGUES')}>Ver todos los partidos</button>
                  ) : view === 'games' && p.totalFixtures > 0 && (
                    <button type="button" className="gx-btn" onClick={p.onClearFilters}>Ver los {p.totalFixtures} partidos del día</button>
                  )}
                </div>
              )}

              {searching && p.otherDayMatches.length > 0 && (
                <>
                  <div className="gx-sec"><h2>Otros días</h2></div>
                  <div className="gx-lg">
                    {p.otherDayMatches.map(({ dateLabel, fixture, analysis }) => (
                      <button type="button" className="gx-row" key={`${dateLabel}-${fixture.id}`} onClick={() => open(fixture, analysis, 'rec')}>
                        <time>{dateLabel}<br />{fixture.time}</time>
                        <span>
                          <span className="gx-tm"><Crest src={fixture.homeTeam.logo} /><span>{teamName(fixture, 'home')}</span><span /></span>
                          <span className="gx-tm"><Crest src={fixture.awayTeam.logo} /><span>{teamName(fixture, 'away')}</span><span /></span>
                        </span>
                        {offInfo(fixture) ? <span className="gx-pk"><b>{offInfo(fixture)!.label}</b><small>{offInfo(fixture)!.short}</small></span> : (
                          <span className="gx-pk">
                            <span className="gx-d">{pct(buildMatchPicks(fixture, analysis).picks.rec.prob)}</span>
                            <small>{buildMatchPicks(fixture, analysis).picks.rec.label}</small>
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {!searching && items.length > 0 && view === 'games' && (
                <p className="gx-note">
                  {p.leagueLabel || p.hasOtherFilters ? (
                    <>
                      {p.leagueLabel ? `Estás viendo: ${p.leagueLabel}. ` : 'Hay un filtro activo. '}
                      <button type="button" className="gx-link" onClick={p.onClearFilters}>Ver los {p.totalFixtures} partidos del día</button>
                    </>
                  ) : !p.isMainLeaguesFilter ? (
                    <button type="button" className="gx-link" onClick={p.onShowMainLeagues}>Ver solo las ligas principales</button>
                  ) : null}
                </p>
              )}

              {picking && (
                <div className="gx-export">
                  <span>{p.selectedIds.size ? `${matches(p.selectedIds.size)} para descargar` : 'Toca los partidos que quieras descargar'}</span>
                  <button type="button" className="gx-btn" disabled={!p.selectedIds.size} onClick={() => p.onDownloadPDF(true)}>PDF</button>
                  <button type="button" className="gx-btn" disabled={!p.selectedIds.size} onClick={() => p.onDownloadExcel(true)}>Excel</button>
                  <button type="button" className="gx-btn alt" onClick={stopPicking}>Cancelar</button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
};
