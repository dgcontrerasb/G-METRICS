import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { LiveGoalAlertItem } from '../../services/favoritesService';

/** Avisos de los partidos favoritos. */
export const LiveAlertsOverlay: React.FC<{
  liveGoalAlerts: LiveGoalAlertItem[]; onAlertClick: (alert: LiveGoalAlertItem) => void; onDismissAlert: (alertId: string) => void;
}> = ({ liveGoalAlerts, onAlertClick, onDismissAlert }) => {
  useEffect(() => {
    if (liveGoalAlerts.length) navigator.vibrate?.([60, 40, 100]);
  }, [liveGoalAlerts]);

  if (!liveGoalAlerts.length) return null;
  return createPortal(
    <div className="gx gx-alerts" role="status">
      {liveGoalAlerts.map((a) => (
        <div className="gx-toast" key={a.id}>
          <button type="button" onClick={() => onAlertClick(a)}>
            <b>{a.badgeText || (a.sport === 'SOCCER' ? 'Gol' : 'Canasta')} · {a.minuteOrQuarter}</b>
            <span>{a.homeTeam} {a.homeScore} - {a.awayScore} {a.awayTeam}</span>
            {a.subtitleText && <small>{a.subtitleText}</small>}
          </button>
          <button type="button" className="gx-close" aria-label="Cerrar el aviso" onClick={() => onDismissAlert(a.id)}><X /></button>
        </div>
      ))}
    </div>,
    document.body
  );
};
