import React, { useState } from 'react';
import type { MatchFixture } from '../../types';
import { countryFlagUrl } from './leagueLook';

export const pct = (p: number): string => `${Math.round(p)}%`;

export const Mark: React.FC<{ hit: boolean | null }> = ({ hit }) =>
  hit === null ? null : hit ? (
    <span className="gx-ok" role="img" aria-label="Cumplido"><svg viewBox="0 0 20 20"><path d="M4 11l4 4 8-10" /></svg></span>
  ) : (
    <span className="gx-no" role="img" aria-label="No cumplido"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15" /></svg></span>
  );

const EMPTY_CREST =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M20 3l14 4v12c0 9-6 15-14 18C12 34 6 28 6 19V7z" fill="#8b8578" stroke="#d8bb7a" stroke-width="2"/></svg>'
  );

export const Crest: React.FC<{ src?: string }> = ({ src }) => {
  const [failed, setFailed] = useState<string | null>(null);
  const ok = src && failed !== src;
  return (
    <img
      className="gx-crest"
      src={ok ? src : EMPTY_CREST}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => src && setFailed(src)}
    />
  );
};

/** Logo del torneo; si no hay, la bandera del país; si tampoco, un trofeo. */
export const LeagueMark: React.FC<{ league: MatchFixture['league'] }> = ({ league }) => {
  const sources = [league.logo, countryFlagUrl(league)].filter(Boolean) as string[];
  const [index, setIndex] = useState(0);
  const src = sources[index];
  if (!src) return <>🏆</>;
  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setIndex((i) => i + 1)} />;
};

export const LeagueTag: React.FC<{ league: MatchFixture['league'] }> = ({ league }) => (
  <span className="gx-cup"><b><LeagueMark key={league.name} league={league} /></b><span>{league.name}</span></span>
);
