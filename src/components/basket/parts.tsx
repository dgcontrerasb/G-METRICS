import React from 'react';
import { teamColor } from '../../services/soccerTopics';
import type { NBAMatchFixture } from '../../types';

export const courtColors = (f: NBAMatchFixture) => ({
  home: teamColor(f.homeTeam.color, f.homeTeam.alternateColor),
  away: teamColor(f.awayTeam.color, f.awayTeam.alternateColor, '#45413b')
});

export const Note: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="gx-box">{title && <h3>{title}</h3>}<p className="gx-empty">{children}</p></div>
);
