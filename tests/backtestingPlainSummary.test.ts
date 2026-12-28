import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildBacktestReport, isBeforeKickoff, type ModelPredictionRecord } from '../src/services/backtesting';
import { plainHonesty, plainMarkets, plainMoney, plainVerdict } from '../src/services/backtestingPlainSummary';

/** `n` partidos en los que acierta `wins` de cada 10. */
const sample = (n: number, prob: number, wins: number, market = 'over_2.5'): ModelPredictionRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    match_id: `${market}-${i}`,
    market,
    predicted_probability: prob,
    odds_at_pick: 1.5,
    odds_at_close: 1.5,
    close_source: 'espn_close',
    close_fair_prob: wins / 10,
    actual_result: i % 10 < wins ? 1 : 0
  }));

describe('vista sencilla del backtesting', () => {
  it('convierte la rentabilidad en pesos', () => {
    // 200 picks a cuota 1,50 con 60 % de acierto: −10 %
    const money = plainMoney(buildBacktestReport(sample(200, 0.75, 6)))!;
    assert.equal(money.staked, 2_000_000);
    assert.equal(money.result, -200_000);
  });

  it('distingue promesa inflada, cumplida y falta de datos', () => {
    const status = (rows: ModelPredictionRecord[]) => plainHonesty(buildBacktestReport(rows).gap).status;
    assert.equal(status(sample(400, 0.75, 6)), 'Promete de más');
    assert.equal(status(sample(400, 0.61, 6)), 'Cumple lo que dice');
    assert.equal(status(sample(50, 0.75, 6)), 'Faltan partidos');
  });

  it('no recomienda apostar salvo que el modelo gane al mercado, y nunca promete ganancias', () => {
    const report = buildBacktestReport(sample(400, 0.9, 6));
    assert.equal(plainVerdict(report).tone, 'bad');
    assert.match(plainVerdict(report).action, /No apuestes/);
    assert.match(plainVerdict({ ...report, verdict: 'MODEL_BETTER' }).action, /no garantiza/);
    assert.equal(plainVerdict(buildBacktestReport([])).tone, 'waiting');
  });

  it('muestra primero los mercados con problemas', () => {
    const report = buildBacktestReport([...sample(400, 0.61, 6, 'dc_1x'), ...sample(300, 0.8, 6, 'btts_yes')]);
    assert.deepEqual(plainMarkets(report).map((m) => m.market), ['btts_yes', 'dc_1x']);
  });
});

describe('registro de pronósticos', () => {
  it('no guarda como pronóstico un partido ya empezado, aunque figure SCHEDULED', () => {
    assert.equal(isBeforeKickoff({ status: 'SCHEDULED', startTimestamp: 1000 }, 2000), false);
    assert.equal(isBeforeKickoff({ status: 'SCHEDULED' }, 2000), false);
    assert.equal(isBeforeKickoff({ status: 'SCHEDULED', startTimestamp: 3000 }, 2000), true);
  });
});
