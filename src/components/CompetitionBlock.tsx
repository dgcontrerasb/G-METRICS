import React from 'react';
import { CompetitionGroup } from '../services/leagueCategorizer';
import { MatchFixture, MatchAnalysis } from '../types';
import { FriendlyPredictionCard } from './FriendlyPredictionCard';
import { CompactMatchRow } from './CompactMatchRow';
import { CountryFlag } from './CountryFlag';
import { ChevronDown, ChevronUp, CheckSquare, Square } from 'lucide-react';
import { identifyCompetitionCategory } from '../services/leagueCategorizer';

interface CompetitionBlockProps {
  group: CompetitionGroup;
  analysesMap: Record<string, MatchAnalysis>;
  selectedFixtureIds: Set<string>;
  favoriteFixtureIds?: Set<string>;
  expandedCardIds: Set<string>;
  isGroupCollapsed: boolean;
  viewMode: 'SIMPLE' | 'EXPERT';
  isLightweightMode?: boolean;
  densityView?: 'CARDS' | 'COMPACT';
  recentlyUpdatedIds?: Set<string>;
  onToggleGroupCollapse: (groupKey: string) => void;
  onToggleSelectFixture: (fixtureId: string) => void;
  onToggleFavoriteFixture?: (fixtureId: string) => void;
  onToggleSelectGroupFixtures: (fixtureIds: string[], selectAll: boolean) => void;
  onOpenSimulator: (fixture: MatchFixture) => void;
  onToggleCardExpand: (fixtureId: string) => void;
  onOpenDetailModal?: (fixture: MatchFixture, analysis: MatchAnalysis) => void;
  onSelectSpotlight?: (fixture: MatchFixture, analysis: MatchAnalysis) => void;
  activeSpotlightFixtureId?: string | null;
}

export const CompetitionBlock: React.FC<CompetitionBlockProps> = ({
  group,
  analysesMap,
  selectedFixtureIds,
  favoriteFixtureIds,
  expandedCardIds,
  isGroupCollapsed,
  viewMode,
  isLightweightMode = false,
  densityView = 'CARDS',
  recentlyUpdatedIds,
  onToggleGroupCollapse,
  onToggleSelectFixture,
  onToggleFavoriteFixture,
  onToggleSelectGroupFixtures,
  onOpenSimulator,
  onToggleCardExpand,
  onOpenDetailModal,
  onSelectSpotlight,
  activeSpotlightFixtureId
}) => {
  const [expandedInternationalGroups, setExpandedInternationalGroups] = React.useState<Set<string>>(new Set());
  const groupFixtureIds = group.fixtures.map((f) => f.id);
  const selectedInGroupCount = groupFixtureIds.filter((id) => selectedFixtureIds.has(id)).length;
  const allSelectedInGroup = groupFixtureIds.length > 0 && selectedInGroupCount === groupFixtureIds.length;
  const someSelectedInGroup = selectedInGroupCount > 0 && !allSelectedInGroup;
  const hasLiveMatches = group.fixtures.some((f) => f.status === 'IN_PLAY');

  const handleToggleSelectAllInGroup = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleSelectGroupFixtures(groupFixtureIds, !allSelectedInGroup);
  };

  const displayTitle =
    group.category === 'INTERNATIONAL'
      ? group.name
      : group.leagues.length === 1
      ? group.leagues[0].name
      : group.name;

  const internationalSubgroups = React.useMemo(() => {
    if (group.category !== 'INTERNATIONAL') return [];
    const subgroups = new Map<string, { key: string; name: string; flag: string; fixtures: MatchFixture[] }>();

    group.fixtures.forEach((fixture) => {
      const category = identifyCompetitionCategory(
        fixture.league?.name || '',
        fixture.league?.country,
        fixture.homeTeam?.name,
        fixture.awayTeam?.name
      );
      const subgroup = subgroups.get(category.key) || {
        key: category.key,
        name: category.name,
        flag: category.flag,
        fixtures: []
      };
      subgroup.fixtures.push(fixture);
      subgroups.set(category.key, subgroup);
    });

    return Array.from(subgroups.values());
  }, [group.category, group.fixtures]);

  const renderFixture = (fixture: MatchFixture, idx: number, totalInList: number) => {
    const analysis = analysesMap[fixture.id];
    if (!analysis) return null;
    const isFullWidthDesktop = totalInList % 2 === 1 && idx === totalInList - 1;
    return densityView === 'COMPACT' ? (
      <CompactMatchRow
        key={fixture.id}
        fixture={fixture}
        analysis={analysis}
        isSelected={selectedFixtureIds.has(fixture.id)}
        onToggleSelect={onToggleSelectFixture}
        isFavorite={favoriteFixtureIds?.has(fixture.id)}
        onToggleFavorite={onToggleFavoriteFixture}
        onOpenSimulator={onOpenSimulator}
        isExpanded={expandedCardIds.has(fixture.id)}
        onToggleExpand={() => onToggleCardExpand(fixture.id)}
        onOpenDetail={onOpenDetailModal}
        onSelectSpotlight={onSelectSpotlight}
        isSpotlightActive={activeSpotlightFixtureId === fixture.id}
        viewMode={viewMode}
        isRecentlyUpdated={recentlyUpdatedIds?.has(fixture.id)}
        isFullWidthDesktop={isFullWidthDesktop}
      />
    ) : (
      <FriendlyPredictionCard
        key={fixture.id}
        fixture={fixture}
        analysis={analysis}
        isSelected={selectedFixtureIds.has(fixture.id)}
        onToggleSelect={onToggleSelectFixture}
        onOpenSimulator={onOpenSimulator}
        isExpanded={expandedCardIds.has(fixture.id)}
        onToggleExpand={() => onToggleCardExpand(fixture.id)}
        onOpenDetail={onOpenDetailModal}
        viewMode={viewMode}
        mobileLightweight={isLightweightMode}
        isRecentlyUpdated={recentlyUpdatedIds?.has(fixture.id)}
      />
    );
  };

  return (
    <section className="bg-transparent transition-colors content-visibility-auto">
      {/* Editorial League Header (línea fina 1px, cero caja contenedora) */}
      <div
        onClick={() => onToggleGroupCollapse(group.key)}
        className="w-full px-1.5 sm:px-2 py-2.5 bg-transparent hover:bg-[var(--bg-card-hover)] flex flex-nowrap items-center justify-between gap-2 cursor-pointer select-none border-b border-[var(--border-subtle)] transition-colors"
      >
        {/* Left: Flag inline + Title + Metadata */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
          <div className="w-5 h-5 flex items-center justify-center shrink-0">
            <CountryFlag country={group.key} fallbackEmoji={group.flag} size="md" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0 flex-nowrap">
              <h3 className="text-[11px] sm:text-xs font-sans font-extrabold uppercase tracking-[0.09em] text-[var(--text-primary)] truncate">
                {displayTitle}
              </h3>
              <span className="text-[#30363d] shrink-0" aria-hidden="true">·</span>
              <span className="text-[11px] sm:text-xs font-mono tabular-nums font-semibold text-[#8b949e] shrink-0">
                <span className="sm:hidden">{group.fixtures.length}P</span>
                <span className="hidden sm:inline">
                  {group.fixtures.length} {group.fixtures.length === 1 ? 'partido' : 'partidos'}
                </span>
              </span>
              {hasLiveMatches && (
                <>
                  <span className="text-[#30363d] shrink-0" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-rose-500 font-mono tabular-nums font-bold text-[10.5px] sm:text-[11px] shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                    <span className="hidden xs:inline sm:inline">En Vivo</span>
                    <span className="xs:hidden sm:hidden">Vivo</span>
                  </span>
                </>
              )}
            </div>

            {/* Sub-leagues list ONLY if multiple leagues in the group */}
            {group.category !== 'INTERNATIONAL' && group.leagues.length > 1 && (
              <div className="hidden sm:flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-[#8b949e] font-sans">
                {group.leagues.slice(0, 3).map((l, idx) => (
                  <span key={String(l.id || idx)} className="inline-flex items-center gap-1">
                    <span className="text-slate-300 font-medium">{l.name}</span>
                    <span className="text-[#8b949e] font-mono tabular-nums text-[10px]">({l.matchCount})</span>
                    {idx < Math.min(group.leagues.length, 3) - 1 && <span className="text-[#30363d]">·</span>}
                  </span>
                ))}
                {group.leagues.length > 3 && (
                  <span className="text-[#8b949e] text-[10px]">+{group.leagues.length - 3} más</span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Quick actions (Select all in league & Collapse chevron) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleSelectAllInGroup}
            className={`min-h-[26px] px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums tracking-tight font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              allSelectedInGroup
                ? 'bg-[#d9b114] text-slate-950 font-bold'
                : someSelectedInGroup
                ? 'text-[#d9b114] hover:bg-[var(--brand-gold-subtle)]'
                : 'text-[#8b949e] hover:text-white hover:bg-[var(--bg-card-hover)]'
            }`}
            title={allSelectedInGroup ? 'Deseleccionar todos en esta liga' : 'Seleccionar todos en esta liga'}
          >
            {allSelectedInGroup ? (
              <CheckSquare className="w-3.5 h-3.5 text-slate-950" strokeWidth={2} />
            ) : someSelectedInGroup ? (
              <Square className="w-3.5 h-3.5 text-[#d9b114]" strokeWidth={2} />
            ) : (
              <Square className="w-3.5 h-3.5 text-[#8b949e]" strokeWidth={2} />
            )}
            <span className="hidden sm:inline">
              {allSelectedInGroup ? 'Liga lista' : someSelectedInGroup ? `${selectedInGroupCount}/${groupFixtureIds.length}` : 'Seleccionar'}
            </span>
          </button>

          <button
            type="button"
            className="w-7 h-7 rounded-md hover:bg-[var(--bg-card-hover)] text-[#8b949e] hover:text-white transition-colors flex items-center justify-center cursor-pointer"
            aria-label={isGroupCollapsed ? 'Expandir grupo' : 'Colapsar grupo'}
          >
            {isGroupCollapsed ? (
              <ChevronDown className="w-4 h-4" strokeWidth={2} />
            ) : (
              <ChevronUp className="w-4 h-4 text-[#d9b114]" strokeWidth={2} />
            )}
          </button>
        </div>
      </div>

      {/* Fixtures Container (Collapsible — Continuous Editorial Hairline List) */}
      {!isGroupCollapsed && (
        <div className="bg-transparent">
          {group.category === 'INTERNATIONAL'
            ? internationalSubgroups.map((subgroup) => {
                const isExpanded = expandedInternationalGroups.has(subgroup.key);
                return (
                  <section key={subgroup.key} className="border-b border-[var(--border-hairline)] last:border-b-0">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedInternationalGroups((previous) => {
                          const next = new Set(previous);
                          if (next.has(subgroup.key)) next.delete(subgroup.key);
                          else next.add(subgroup.key);
                          return next;
                        });
                      }}
                      aria-expanded={isExpanded}
                      className="w-full min-h-9 px-2.5 py-1.5 flex items-center justify-between gap-3 text-left text-xs font-semibold text-slate-200 hover:bg-[var(--bg-card-hover)] cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0 truncate">
                        <CountryFlag country={subgroup.key} fallbackEmoji={subgroup.flag} size="xs" />
                        <span className="truncate">{subgroup.name}</span>
                      </span>
                      <span className="shrink-0 flex items-center gap-2 text-[#8b949e] font-mono tabular-nums">
                        {subgroup.fixtures.length}
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-[#d9b114]" strokeWidth={2} /> : <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />}
                      </span>
                    </button>
                    {isExpanded && (
                      <div className="pl-2 sm:pl-3 border-l border-[var(--border-hairline)] ml-2 divide-y divide-[var(--border-hairline)]">
                        {subgroup.fixtures.map((f, idx) => renderFixture(f, idx, subgroup.fixtures.length))}
                      </div>
                    )}
                  </section>
                );
              })
            : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {group.fixtures.map((f, idx) => renderFixture(f, idx, group.fixtures.length))}
              </div>
            )}
        </div>
      )}
    </section>
  );
};
