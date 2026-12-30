import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTour } from '../src/components/entrance/tour';
import type { EntranceMatch } from '../src/services/matchOfDay';

const team = (name: string) => ({ name, short: name, logo: '', color: '', last: [] });
const topic = (id: string, why: string) => ({ id, prob: 60, title: `${id} más probable`, why, at: [0, 0] as [number, number] });
const match = (whys: string[]): EntranceMatch => ({
  id: 'futbol', day: 'Mañana', time: '15:15', home: team('Local'), away: team('Visita'), count: '', past: '', options: [],
  topics: whys.map((w, i) => topic(`T${i}`, w)), main: { label: 'Gana Local', prob: 60, reasons: ['Ganó 3 de sus últimos 5 partidos.'] }
});

test('el recorrido siempre avanza, pasa por todas las paradas y termina en la pregunta', () => {
  const tour = buildTour(match(['a b c', 'a b c', 'a b c', 'a b c']));
  let place = -1;
  const stops = new Set<number>();
  for (let t = 0; t <= tour.seconds; t += 0.05) {
    const now = tour.at(t);
    assert.ok(now.place >= place - 1e-9 && now.fill >= 0 && now.fill <= 1);
    place = now.place;
    stops.add(now.stop);
  }
  assert.deepEqual([...stops], [0, 1, 2, 3, 4]);
  assert.equal(tour.at(tour.seconds + 9).place, 4);
});

test('cada pronóstico se muestra, y los textos largos duran más', () => {
  const tour = buildTour(match(['corto', 'este texto es bastante más largo y necesita más tiempo para leerse', 'x', 'y']));
  assert.deepEqual([0, 1, 2, 3].map((i) => tour.at(tour.topicStart(i) + 0.1).topic), [0, 1, 2, 3]);
  assert.ok(tour.topicStart(2) - tour.topicStart(1) > tour.topicStart(1) - tour.topicStart(0));
});

test('con un solo pronóstico también llega al final', () => {
  const tour = buildTour(match(['solo']));
  assert.equal(tour.at(tour.seconds).topic, 0);
  assert.equal(tour.at(tour.seconds).place, 4);
});
