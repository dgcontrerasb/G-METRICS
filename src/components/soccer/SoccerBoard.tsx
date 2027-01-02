import React, { useEffect, useMemo, useState } from 'react';
import type { MatchAnalysis, MatchFixture } from '../../types';
import { fetchFinishedToday, fetchUpcomingFixtures, getColombiaDateString } from '../../services/apiService';
import { calculateMatchAnalysis } from '../../services/mathEngine';
import {
  TOPICS, buildMatchPicks, clockLabel, isFinishedMatch, isLiveMatch, offInfo, teamName,
  type TopicKey, type TopicPick
} from '../../services/soccerTopics';
import { groupByLeague } from './leagueLook';
import { Crest, DayHits, DayPicker, EasyNote, ExportBar, FeaturedCard, HitBar, LeagueSection, Mark, matchCount, NO_HITS, OldNote, pct, splitOld, tally } from './shared';

export type SoccerView = 'games' | 'hits' | 'favorites';
export type MainTab = 'TOP_PICKS' | 'ALL_LEAGUES' | 'LIVE';

interface Props {
  view: SoccerView;
  isLoading: boolean;
  fixtures: MatchFixture[];
  totalFixtures: number;
  analysesMap: Record<string, MatchAnalysis>;
  isMainLeaguesFilter: boolean;
  leagueLabel: string | null;
  onShowMainLeagues: () => void;
  onClearFilters: () => void;
  searchQuery: string;
  isSearchingOtherDays: boolean;
  otherDayMatches: { dateLabel: string; fixture: MatchFixture; analysis: MatchAnalysis }[];
  currentDate: string;
  onDateChange: (date: string) => void;
  mainTab: MainTab;
  onSelectMainTab: (tab: MainTab) => void;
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

const MatchRow: React.FC<{
  f: MatchFixture;
  pick?: TopicPick | null;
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
      data-tour={first ? 'match' : undefined}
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
      {off ? <span className="gx-pk"><b>{off.label}</b><small>{off.short}</small></span> : !pick ? <span className="gx-pk"><small>{pick === null ? 'Sin recomendado' : 'Sin pronóstico guardado'}</small></span> : (
        <span className="gx-pk">
          <span className="gx-d">{pct(pick.prob)}<Mark hit={pick.hit} /></span>
          <small>{pick.label}</small>
        </span>
      )}
    </button>
  );
};

const COUNT_NOTE = 'Los aciertos se cuentan solo con el pronóstico recomendado que guardamos antes de cada partido. Los cancelados o aplazados no cuentan.';

const HitsView: React.FC<{ onOpenAudit: () => void }> = ({ onOpenAudit }) => {
  const [list, setList] = useState<{ f: MatchFixture; kind: string; old: boolean; hits: Record<TopicKey, boolean | null> }[] | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetchUpcomingFixtures(getColombiaDateString(-1), { forceRefresh: false }).then((r) => r.fixtures).catch(() => []),
      fetchFinishedToday()
    ]).then((days) => {
      if (!alive) return;
      const seen = new Set<string>();
      setList(
        days.flat().filter((f) => f.forecast && isFinishedMatch(f) && !seen.has(f.id) && seen.add(f.id)).map((f) => {
          const { picks, recKind } = buildMatchPicks(f, calculateMatchAnalysis(f))!;
          return {
            f,
            kind: recKind,
            old: f.forecast!.v !== 2,
            hits: Object.fromEntries(TOPICS.map((t) => [t.key, picks[t.key]?.hit ?? null])) as Record<TopicKey, boolean | null>
          };
        })
      );
    });
    return () => { alive = false; };
  }, []);

  if (!list) return <div className="gx-blank"><p>Contando los pronósticos cumplidos…</p></div>;
  const counted = list.filter((x) => x.hits.rec !== null);
  const { now, before } = splitOld(counted);
  const rec = tally(now.map((x) => x.hits.rec));
  return (
    <>
      <div className="gx-sec"><h2>Pronósticos cumplidos</h2></div>
      {rec.total ? (
        <>
          <div className="gx-hit" style={{ marginTop: 0 }}>
            <span className="gx-d">{rec.won} de {rec.total}</span>
            <span>aciertos entre ayer y hoy</span>
          </div>
          <OldNote hits={before.map((x) => x.hits.rec)} />
          <EasyNote picks={now.map((x) => ({ kind: x.kind, hit: x.hits.rec }))} />
          <div className="gx-box" style={{ margin: '14px 0' }}>
            <h3>Recomendados por torneo</h3>
            {groupByLeague(now.map((x) => x.f)).map((b) => (
              <HitBar key={b.key} name={b.league.name} hits={now.filter((x) => b.fixtures.includes(x.f)).map((x) => x.hits.rec)} />
            ))}
          </div>
          <div className="gx-box" style={{ margin: '14px 0' }}>
            <h3>Pronósticos de prueba</h3>
            <p className="gx-empty">No suman en los aciertos de arriba. Los usamos para probar y mejorar la app.</p>
            {TOPICS.filter((t) => t.key !== 'rec').map((t) => <HitBar key={t.key} name={t.name} hits={list.map((x) => x.hits[t.key])} />)}
          </div>
        </>
      ) : (
        <div className="gx-blank"><h3>{NO_HITS.title}</h3><p>{NO_HITS.text}</p></div>
      )}
      <p className="gx-note">{COUNT_NOTE}</p>
      <p className="gx-note" style={{ paddingTop: 0 }}>Verde: cumplido. Burdeos: no cumplido. Córners y tarjetas solo cuentan cuando se publican los datos del partido.</p>
      <button type="button" className="gx-btn alt" style={{ width: '100%' }} onClick={onOpenAudit}>Ver los últimos 5 días</button>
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

  const items = useMemo(
    () =>
      p.fixtures
        .filter((f) => view !== 'favorites' || favoriteIds.has(f.id))
        .filter((f) => view !== 'games' || searching || mainTab !== 'LIVE' || isLiveMatch(f))
        .map((f) => {
          const analysis = analysesMap[f.id] || calculateMatchAnalysis(f);
          const data = buildMatchPicks(f, analysis);
          return { f, analysis, picks: data?.picks, kind: data?.recKind || '' };
        }),
    [p.fixtures, view, favoriteIds, searching, mainTab, analysesMap]
  );
  const activeId = p.activeId || lastOpened;
  const open = (f: MatchFixture, analysis: MatchAnalysis, key: TopicKey) => { setLastOpened(f.id); p.onOpen(f, analysis, key); };
  const byId = useMemo(() => new Map(items.map((x) => [x.f.id, x])), [items]);
  const blocks = useMemo(() => groupByLeague(items.map((x) => x.f)), [items]);
  const liveCount = p.fixtures.filter(isLiveMatch).length;
  // Primero lo que todavía se puede seguir; lo ya jugado queda al final. Máximo dos de cada tema.
  const featured = useMemo(
    () => items.flatMap(({ f, analysis, picks, kind }) => (picks?.rec && !offInfo(f) ? [{ f, analysis, kind, rec: picks.rec }] : []))
      .sort((a, b) => Number(isFinishedMatch(a.f)) - Number(isFinishedMatch(b.f)) || b.rec.prob - a.rec.prob)
      .filter((x, i, all) => all.slice(0, i).filter((y) => y.kind === x.kind).length < 2).slice(0, 6),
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
        pick={x.picks?.[topic]}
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
      {view === 'hits' ? (
        <HitsView onOpenAudit={p.onOpenAudit} />
      ) : (
        <>
          <DayPicker current={p.currentDate} onChange={p.onDateChange} />

          {p.isLoading ? (
            <div className="gx-blank"><h3>Cargando los partidos…</h3></div>
          ) : (
            <>
              {view === 'favorites' && <div className="gx-sec"><h2>Tus favoritos</h2></div>}
              {view === 'games' && !searching && mainTab !== 'LIVE' && items.length > 0 && (
                <>
                  <DayHits hits={items.map((x) => x.picks?.rec?.hit ?? null)} />
                  {featured.length > 0 && (<>
                  <div className="gx-sec"><h2>Recomendados</h2><span>Desliza para ver más</span></div>
                  <div className="gx-car">
                    {featured.map(({ f, analysis, rec }) => (
                      <FeaturedCard
                        key={f.id}
                        league={f.league}
                        home={{ ...f.homeTeam, name: teamName(f, 'home') }}
                        away={{ ...f.awayTeam, name: teamName(f, 'away') }}
                        middle={(isLiveMatch(f) || isFinishedMatch(f)) && f.currentScore ? `${f.currentScore.home} - ${f.currentScore.away}` : f.time}
                        pick={rec}
                        active={activeId === f.id}
                        onClick={() => open(f, analysis, 'rec')}
                      />
                    ))}
                  </div>
                  </>)}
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
                    <span>{matchCount(items.length)}</span>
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
                      {[...items].sort((a, b) => Number(Boolean(offInfo(a.f))) - Number(Boolean(offInfo(b.f))) || (b.picks?.[topic]?.prob ?? -1) - (a.picks?.[topic]?.prob ?? -1)).map((x, i) => row(x.f, i === 0))}
                    </div>
                  ) : (
                    blocks.map((b, i) => {
                      const live = b.fixtures.some(isLiveMatch);
                      const closed = shut[b.key] ?? (items.length > 12 && i > 0 && !live && !searching);
                      return (
                        <LeagueSection
                          key={b.key}
                          league={b.league}
                          place={b.place}
                          closed={closed}
                          onToggle={() => setShut((s) => ({ ...s, [b.key]: !closed }))}
                          hits={topic === 'rec' ? b.fixtures.map((f) => byId.get(f.id)!.picks?.rec?.hit ?? null) : []}
                          count={b.fixtures.length}
                        >
                          {b.fixtures.map((f) => row(f, f.id === firstId))}
                        </LeagueSection>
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
                    {p.otherDayMatches.map(({ dateLabel, fixture, analysis }) => {
                      const rec = buildMatchPicks(fixture, analysis)?.picks.rec;
                      return (
                      <button type="button" className="gx-row" key={`${dateLabel}-${fixture.id}`} onClick={() => open(fixture, analysis, 'rec')}>
                        <time>{dateLabel}<br />{fixture.time}</time>
                        <span>
                          <span className="gx-tm"><Crest src={fixture.homeTeam.logo} /><span>{teamName(fixture, 'home')}</span><span /></span>
                          <span className="gx-tm"><Crest src={fixture.awayTeam.logo} /><span>{teamName(fixture, 'away')}</span><span /></span>
                        </span>
                        {offInfo(fixture) ? <span className="gx-pk"><b>{offInfo(fixture)!.label}</b><small>{offInfo(fixture)!.short}</small></span> : rec && (
                          <span className="gx-pk">
                            <span className="gx-d">{pct(rec.prob)}</span>
                            <small>{rec.label}</small>
                          </span>
                        )}
                      </button>
                      );
                    })}
                  </div>
                </>
              )}

              {!searching && items.length > 0 && view === 'games' && (
                <p className="gx-note">
                  {p.leagueLabel ? (
                    <>
                      Estás viendo: {p.leagueLabel}.{' '}
                      <button type="button" className="gx-link" onClick={p.onClearFilters}>Ver los {p.totalFixtures} partidos del día</button>
                    </>
                  ) : !p.isMainLeaguesFilter ? (
                    <button type="button" className="gx-link" onClick={p.onShowMainLeagues}>Ver solo las ligas principales</button>
                  ) : null}
                </p>
              )}

              {picking && (
                <ExportBar count={p.selectedIds.size} onPDF={() => p.onDownloadPDF(true)} onExcel={() => p.onDownloadExcel(true)} onCancel={stopPicking} />
              )}
            </>
          )}
        </>
      )}
    </main>
  );
};
