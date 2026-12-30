/** Jugadas de un partido listas para la cancha en vivo. Solo lugares que publica ESPN: sin lugar, `at` queda vacío. */
import { describePlay, toField, type MatchPlay } from './matchCenter';
import { readableClock } from './basketballCenter';

export type CourtSport = 'f' | 'b';
export type CourtKind =
  | 'gol' | 'remate' | 'penal' | 'amarilla' | 'roja' | 'cambio' | 'corner' | 'fuera' | 'falta' | 'accion'
  | 'tiro' | 'libre' | 'rebote' | 'perdida' | 'salto' | 'pausa' | 'sigue' | 'fin' | 'final';
export type Spot = [along: number, across: number];

export interface CourtEvent {
  id: string;
  /** Hora real en segundos. */
  t: number;
  period: number;
  clock: string;
  /** 0: local. 1: visitante. */
  side: 0 | 1 | null;
  kind: CourtKind;
  title: string;
  detail?: string;
  /** Punto visto desde arriba, de 0 a 1: el local ataca hacia la derecha. */
  at?: Spot;
  to?: Spot;
  /** Aro al que va el tiro: 0 el que ataca el local. */
  hoop?: 0 | 1;
  made?: boolean;
  points?: number;
  /** Balón por alto. */
  high?: boolean;
  /** Vale la pena un botón para volver a verlo. */
  key?: string;
  /** Minuto, solo en partidos sin posiciones. */
  minute?: number;
}

export interface CourtFeed {
  state: 'pre' | 'in' | 'post';
  /** Nombre del estado en ESPN, como STATUS_DELAYED. */
  status: string;
  /** Posición del primer elemento de `events` dentro del partido. */
  from: number;
  total: number;
  events: CourtEvent[];
  /** Hora del servidor, para medir el retraso sin depender del reloj del teléfono. */
  now: number;
}

const list = (value: any): any[] => (Array.isArray(value) ? value : []);
const seconds = (play: any): number => Date.parse(play?.wallclock || '') / 1000;

const ACTIONS: Record<string, string> = {
  Pass: 'Pase', Cross: 'Centro', 'Throw In': 'Saque de banda', 'Goal Kick': 'Saque de arco', 'Free Kick': 'Cobro de falta', Clear: 'Despeje',
  Interception: 'Recuperación', Tackle: 'Quite', Aerial: 'Disputa aérea', 'Ball touch': 'Toque', Save: 'Atajada', Claim: 'Balón al arquero',
  Punch: 'Despeje de puños', Out: 'Balón fuera', 'Take On': 'Regate', Dispossessed: 'Pierde el balón', 'Blocked Pass': 'Pase bloqueado',
  'Keeper Sweeper': 'Salida del arquero', 'Shot On Target': 'Remate al arco', 'Shot Off Target': 'Remate desviado', 'Shot Blocked': 'Remate bloqueado',
  'Shot Hit Woodwork': 'Remate al palo', Foul: 'Falta', Offside: 'Fuera de lugar', 'Corner Awarded': 'Tiro de esquina',
  'Yellow Card': 'Tarjeta amarilla', 'Red Card': 'Tarjeta roja', Substitution: 'Cambio'
};
const KINDS: Record<string, CourtKind> = {
  'Yellow Card': 'amarilla', 'Red Card': 'roja', Substitution: 'cambio', 'Corner Awarded': 'corner', Offside: 'fuera', Foul: 'falta'
};

/** Lista completa de acciones de un partido de fútbol (API «core» de ESPN). */
export function parseSoccerActions(plays: any[], teamIds: [string, string]): CourtEvent[] {
  const ordered = plays.map((play, n) => ({ play, n, t: seconds(play) })).filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t || a.n - b.n);
  const events: CourtEvent[] = [];
  for (const { play, t } of ordered) {
    if (play.shootout === true) continue;
    const type = String(play.type?.text || '');
    const text = String(play.text || '');
    const found = teamIds.indexOf(String(play.team?.$ref || '').match(/teams\/(\d+)/)?.[1] || play.team?.id || '');
    const side = found < 0 ? null : (found as 0 | 1);
    const base = { id: String(play.id), t, period: Number(play.period?.number) || 1, clock: String(play.clock?.displayValue || '') };
    const neutral = (kind: CourtKind, title: string, more: Partial<CourtEvent> = {}) => events.push({ ...base, side: null, kind, title, ...more });
    const last = events.at(-1)?.kind;

    if (type === 'Kickoff') neutral('salto', 'Empieza el partido', { at: [0.5, 0.5] });
    else if (/^Start 2nd Half/.test(type)) neutral('salto', 'Empieza el segundo tiempo', { at: [0.5, 0.5] });
    else if (type === 'Halftime') neutral('fin', 'Descanso');
    else if (type === 'Start Delay') {
      const hurt = text.match(/injury (.+?) \(/)?.[1];
      // ESPN repite el aviso: el que trae la explicación completa al primero.
      if (last === 'pausa') { if (hurt) events.at(-1)!.detail ||= `lesión de ${hurt}`; } else neutral('pausa', 'Partido detenido', hurt ? { detail: `lesión de ${hurt}` } : {});
    } else if (type === 'End Delay') { if (last !== 'sigue') neutral('sigue', 'Se reanuda el partido'); }
    else if (/^VAR/.test(type)) {
      const verdict = /Decision: No Goal/i.test(text) ? 'gol anulado' : /Decision: Goal/i.test(text) ? 'el gol vale' : undefined;
      neutral('pausa', 'Revisión del VAR', { detail: verdict, key: 'VAR' });
    } else if (side !== null) {
      const own = /^Own Goal/i.test(type);
      const penalty = /^Penalty/i.test(type);
      const goal = own || /^Goal( -|$)/i.test(type) || (penalty && /Scored/i.test(type));
      if (!goal && !penalty && !ACTIONS[type]) continue;
      const kind: CourtKind = goal ? 'gol' : penalty ? 'penal' : KINDS[type] || (/^Shot/.test(type) ? 'remate' : 'accion');
      const x = play.fieldPositionX;
      const y = play.fieldPositionY;
      const cornerKick = (type === 'Cross' || type === 'Pass') && x >= 99 && (y <= 1 || y >= 99);
      const name = own ? 'Autogol' : goal ? (penalty ? 'Gol de penal' : 'Gol') : penalty ? 'Penal fallado' : cornerKick ? 'Cobro del córner' : ACTIONS[type];
      const who = text.replace(/^(Own )?Goal!.*?\d\. /, '').replace(/^Own Goal by /, '').match(/^([^(]+?)(?: \(|,)/)?.[1];
      const apart = kind === 'amarilla' || kind === 'roja' || kind === 'cambio';
      const event: CourtEvent = { ...base, side, kind, title: who && !apart && kind !== 'corner' ? `${name} de ${who}` : name };
      if (who && apart) event.detail = who;
      if (goal) event.made = true;
      if (goal || penalty || kind === 'roja') event.key = own ? 'Autogol' : goal ? (penalty ? 'Gol de penal' : 'Gol') : penalty ? 'Penal' : 'Roja';
      // ESPN ubica el córner donde salió la jugada; el cobro llega después, desde el banderín.
      const attack = side === 0 ? 'home' : 'away';
      if (kind !== 'corner') {
        event.at = toField(attack, x, y);
        if (event.at) event.to = toField(attack, play.fieldPosition2X, play.fieldPosition2Y);
      }
      if (/^(Cross|Goal Kick|Free Kick)$/.test(type)) event.high = true;
      events.push(event);
    }
  }
  return events;
}

const seen = (minute: string): number => minute.split('+').reduce((sum, n) => sum + (parseInt(n, 10) || 0), 0);

/** Torneos sin posiciones: goles, penales, tarjetas y cambios por minuto. */
export function minuteEvents(plays: MatchPlay[]): CourtEvent[] {
  return plays.flatMap((play): CourtEvent[] => {
    const goal = play.kind === 'goal' || play.kind === 'own-goal' || play.kind === 'penalty-goal';
    const kind = goal ? 'gol' : play.kind === 'penalty-miss' ? 'penal' : play.kind === 'yellow' ? 'amarilla' : play.kind === 'red' ? 'roja' : play.kind === 'sub' ? 'cambio' : null;
    if (!kind || play.side === null || !play.clock) return [];
    const { title, detail } = describePlay(play);
    const card = kind === 'amarilla' || kind === 'roja';
    const minute = seen(play.clock);
    return [{
      id: play.id, t: minute * 60, minute, period: (parseInt(play.clock, 10) || 0) > 45 ? 2 : 1, clock: play.clock, side: play.side === 'home' ? 0 : 1, kind,
      title: card ? (kind === 'roja' ? 'Tarjeta roja' : 'Tarjeta amarilla') : title, detail: card ? play.player : detail,
      ...(goal && { made: true }), ...((goal || kind === 'penal' || kind === 'roja') && { key: goal ? 'Gol' : kind === 'penal' ? 'Penal' : 'Roja' })
    }];
  }).sort((a, b) => a.t - b.t);
}

/** Pies desde el aro que ataca `side`, como los mide ESPN. */
const courtSpot = (side: 0 | 1, x: number, y: number): Spot => {
  const along = (5.25 + y) / 94;
  return side === 0 ? [1 - along, x / 50] : [along, 1 - x / 50];
};

/** Jugadas de un partido de la NBA a partir del resumen de ESPN. */
export function parseBasketballActions(summary: any): CourtEvent[] {
  const teams = list(summary?.header?.competitions?.[0]?.competitors);
  const ids = ['home', 'away'].map((key) => String(teams.find((c) => c?.homeAway === key)?.team?.id || key));
  const names = new Map<string, string>();
  for (const team of list(summary?.boxscore?.players)) for (const block of list(team?.statistics)) for (const { athlete } of list(block?.athletes)) {
    if (athlete?.id) names.set(String(athlete.id), athlete.shortName || athlete.displayName);
  }
  const events: CourtEvent[] = [];
  for (const play of list(summary?.plays)) {
    const t = seconds(play);
    const period = Number(play?.period?.number) || 0;
    if (!Number.isFinite(t) || !period) continue;
    const type = String(play.type?.text || '').replace(/\s+/g, ' ');
    const text = String(play.text || '').replace(/\s+/g, ' ');
    const found = ids.indexOf(String(play.team?.id));
    const side = found < 0 ? null : (found as 0 | 1);
    const who = names.get(String(play.participants?.[0]?.athlete?.id));
    const by = (title: string) => (who ? `${title} de ${who}` : title);
    const { x, y } = play.coordinate || {};
    const placed = x >= 0 && x <= 50 && y >= -6 && y <= 90;
    const made = play.scoringPlay === true;
    const add = (kind: CourtKind, title: string, more: Partial<CourtEvent> = {}) =>
      events.push({ id: String(play.id), t, period, clock: readableClock(String(play.clock?.displayValue || '')), side, kind, title, ...more });

    if (/^Free Throw/.test(type) && side !== null) {
      const turn = type.match(/(\d) of (\d)/);
      add('libre', by(made ? 'Tiro libre' : 'Tiro libre fallado'), { made, points: 1, hoop: side, at: courtSpot(side, 25, 13.75), ...(turn && { detail: `${turn[1]} de ${turn[2]}` }) });
    } else if (play.shootingPlay && side !== null) {
      const three = Number(play.pointsAttempted) === 3 || /three point/i.test(text);
      const feet = Number(text.match(/(\d+)-foot/)?.[1]);
      add('tiro', by(three ? (made ? 'Triple' : 'Triple fallado') : made ? 'Canasta' : 'Tiro fallado'), {
        made, points: three ? 3 : 2, ...(feet && { detail: `desde ${(Math.round(feet * 3.048) / 10).toLocaleString('es-CO')} metros` }), ...(placed && { at: courtSpot(side, x, y), hoop: side })
      });
    // ESPN copia en el rebote el lugar del tiro: no es un dato del rebote.
    } else if (/Rebound/.test(type)) add('rebote', who ? by('Rebote') : 'Rebote del equipo');
    else if (/Offensive Foul Turnover/.test(type)) continue;
    else if (/Turnover|Traveling/.test(type)) {
      const thief = text.match(/\((.+?) steals\)/)?.[1];
      add('perdida', by('Balón perdido'), { ...(thief && { detail: `robo de ${thief}` }), ...(placed && side !== null && { at: courtSpot(side, x, y) }) });
    } else if (/Foul|Charge/.test(type)) {
      const attack = /^Offensive/.test(type);
      const hard = /Flagrant/.test(type);
      // El lugar se mide desde el aro que ataca quien tiene el balón: si no es claro quién lo tenía, no se ubica.
      const clear = placed && side !== null && /^(Shooting|Personal|Personal Take|Offensive) (Foul|Charge)$/.test(type);
      add('falta', by(hard ? 'Falta flagrante' : attack ? 'Falta en ataque' : 'Falta'), { ...(hard && { key: 'Flagrante' }), ...(clear && { at: courtSpot(attack ? side! : side === 0 ? 1 : 0, x, y) }) });
    } else if (/Timeout/.test(type)) add('pausa', 'Tiempo muerto');
    else if (/Challenge|Review/.test(type)) add('pausa', 'Revisión en video', { detail: /Challenge/.test(type) ? 'la pidió el entrenador' : 'la pidieron los árbitros', key: 'Revisión' });
    else if (/End Period/.test(type)) add('fin', period === 2 ? 'Descanso' : period > 4 ? 'Fin del tiempo extra' : `Fin del cuarto ${period}`, { side: null });
    else if (/End Game/.test(type)) add('final', 'Partido terminado', { side: null });
    else if (/Jump/i.test(type)) add('salto', 'Salto entre dos', { side: null, ...(period === 1 && !events.length && { at: [0.5, 0.5] as Spot }) });
  }
  return events;
}

/** Aviso para los estados en los que el partido no corre con normalidad. */
export function statusNotice(status: string, state: CourtFeed['state']): [title: string, text: string] | null {
  if (/POSTPONED/.test(status)) return ['Partido aplazado', 'Se jugará otro día.'];
  if (/CANCEL/.test(status)) return ['Partido cancelado', 'No se jugará.'];
  if (/ABANDONED/.test(status)) return ['Partido abandonado', 'Se paró y no va a seguir.'];
  if (/SUSPENDED/.test(status)) return ['Partido suspendido', 'Se paró. El marcador queda como iba.'];
  if (/DELAY/.test(status)) return state === 'pre' ? ['Empieza más tarde', 'Se retrasó el inicio.'] : ['Partido detenido', 'Está en pausa por ahora.'];
  return null;
}
