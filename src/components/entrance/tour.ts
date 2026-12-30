import type { EntranceMatch } from '../../services/matchOfDay';

/** El guion del recorrido automático: cuánto tarda cada tramo y cuánto se detiene para leer. */

export const STOPS = ['Camerino', 'Túnel', 'Pizarra', 'Cancha', 'Tu turno'];

interface Leg {
  stop: number;
  /** Lugar de la escena: 0 camerino, 1 túnel, 2 pizarra, 3 cancha, 4 tu turno. */
  from: number;
  to: number;
  seconds: number;
  topic?: number;
}

export interface TourMoment {
  place: number;
  stop: number;
  /** Qué parte de la parada ya pasó, de 0 a 1. */
  fill: number;
  topic: number;
}

export interface Tour {
  seconds: number;
  /** Segundo en que empieza cada parada. */
  starts: number[];
  topicStart(topic: number): number;
  at(time: number): TourMoment;
}

/** Pausa según el largo del texto. Es ágil a propósito: quien quiera leer con calma puede pausar o tocar un escudo. */
const glance = (text: string, perWord = 0.17) => 1 + text.split(/\s+/).filter(Boolean).length * perWord;

export function buildTour(match: EntranceMatch): Tour {
  const move = (stop: number, from: number, to: number, seconds: number): Leg => ({ stop, from, to, seconds });
  const reasons = match.main.reasons.slice(0, 2).join(' ');
  const legs: Leg[] = [
    move(0, 0, 1, 2.8),
    move(1, 1, 1, 1.6),
    // Frente a cada cartel la cámara sigue acercándose despacio.
    move(1, 1, 1.2, 1.9),
    move(1, 1.2, 1.3, 2.8),
    move(1, 1.3, 1.46, 1.9),
    move(1, 1.46, 1.56, 2.8),
    move(1, 1.56, 1.7, 1.9),
    move(1, 1.7, 1.8, glance(`${match.main.label} ${reasons}`)),
    move(2, 1.8, 2, 2.1),
    // La pizarra termina de dibujarse en unos 2 segundos; el resto es una mirada rápida.
    move(2, 2, 2, 2.9),
    move(3, 2, 3, 3.3),
    ...match.topics.map((t, topic) => ({ ...move(3, 3, 3, glance(`${t.title} ${t.why}`, 0.11)), topic })),
    move(4, 3, 4, 2.8)
  ];
  const ends: number[] = [];
  for (const leg of legs) ends.push((ends.at(-1) ?? 0) + leg.seconds);
  const seconds = ends[ends.length - 1];
  const startOf = (found: (leg: Leg) => boolean) => {
    const i = legs.findIndex(found);
    return i > 0 ? ends[i - 1] : 0;
  };
  const starts = STOPS.map((_, stop) => startOf((leg) => leg.stop === stop));

  return {
    seconds,
    starts,
    topicStart: (topic) => startOf((leg) => leg.topic === topic),
    at(time) {
      const now = Math.min(seconds, Math.max(0, time));
      const i = ends.findIndex((end) => now < end);
      const k = i < 0 ? legs.length - 1 : i;
      const leg = legs[k];
      const share = i < 0 ? 1 : (now - (ends[k] - leg.seconds)) / leg.seconds;
      const end = starts[leg.stop + 1] ?? seconds;
      return {
        place: leg.from + (leg.to - leg.from) * share,
        stop: leg.stop,
        fill: i < 0 ? 1 : Math.min(1, (now - starts[leg.stop]) / (end - starts[leg.stop])),
        topic: leg.topic ?? (leg.stop === 4 ? match.topics.length - 1 : 0)
      };
    }
  };
}
