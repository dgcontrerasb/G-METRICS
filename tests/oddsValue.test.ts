import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildValueOddsReport, comparePrices, fairProbabilities, parsePrematchPrices } from '../src/services/oddsValue';

const american = (value: string) => ({ american: value });
// Forma real de la respuesta de ESPN, con las dos casas
const payload = (over: Record<string, unknown> = {}) => ({
  items: [
    {
      provider: { id: '100', name: 'DraftKings' },
      homeTeamOdds: { current: { moneyLine: american('+330') } },
      awayTeamOdds: { current: { moneyLine: american('-145') } },
      current: { draw: american('+270'), total: american('2.5'), over: american('-130'), under: american('+100') }
    },
    {
      provider: { id: '2000', name: 'Bet 365' },
      homeTeamOdds: { odds: { value: 101 } },
      bettingOdds: {
        teamOdds: {
          preMatchFullTimeResultHome: { value: '4/1' },
          preMatchFullTimeResultDraw: { value: '27/10' },
          preMatchFullTimeResultAway: { value: '7/10' },
          preMatchDoubleChanceHomeOrDraw: { value: '11/10' },
          preMatchOverUnderHandicap: { value: '2.75' },
          preMatchGoalLineOver: { value: '1/1' },
          preMatchGoalLineUnder: { value: '17/20' },
          liveFullTimeResultHome: { value: '100/1' },
          ...over
        }
      }
    }
  ]
});

describe('cuotas con valor', () => {
  it('lee las cuotas previas e ignora las que son en vivo', () => {
    const { draftKings, bet365 } = parsePrematchPrices(payload());
    assert.equal(draftKings!.home, 4.3);
    assert.equal(bet365!.home, 5);
    assert.equal(bet365!.away, 1.7);
    assert.equal(bet365!.homeOrDraw, 2.1);
  });

  it('quita el margen y castiga más las cuotas altas', () => {
    const odds = [1.3, 5.5, 11];
    const fair = fairProbabilities(odds)!;
    assert.ok(Math.abs(fair.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    const margin = odds.reduce((acc, o) => acc + 1 / o, 0);
    assert.ok(fair[2] < 1 / 11 / margin);
    assert.equal(fairProbabilities([2, undefined, 3]), null);
    assert.equal(fairProbabilities([5, 5, 5]), null);
  });

  it('mide cada casa contra la otra', () => {
    const best = comparePrices(parsePrematchPrices(payload()))[0];
    assert.equal(best.selection, 'home');
    assert.equal(best.book, 'Bet365');
    assert.equal(best.referenceBook, 'DraftKings');
    // Repartiendo el margen en proporción parecería un 6 %: con el método de potencia es 0,5 %
    assert.ok(Math.abs(best.edgePct - 0.5) < 0.2, String(best.edgePct));
  });

  it('dos casas con las mismas cuotas nunca dan valor', () => {
    const same = { home: 2.1, draw: 3.3, away: 3.6, totalLine: 2.5, over: 1.9, under: 1.9 };
    assert.ok(comparePrices({ draftKings: same, bet365: same }).every((c) => c.edgePct < 0));
    assert.deepEqual(comparePrices({ draftKings: same, bet365: null }), []);
  });

  it('solo compara goles con la misma línea y sin devolución', () => {
    const goals = (p: any) => comparePrices(parsePrematchPrices(p)).filter((c) => c.line !== null);
    assert.equal(goals(payload()).length, 0);
    assert.equal(goals(payload({ preMatchOverUnderHandicap: { value: '2.5' } })).length, 4);
  });

  it('cuenta aparte los partidos que ESPN no respondió', async () => {
    const fixture = (eventId: string) => ({ eventId, kickoffAt: '', league: '', home: '', away: '', homeLogo: '', awayLogo: '' });
    const report = await buildValueOddsReport({
      fixtures: [fixture('1'), fixture('2'), fixture('3')],
      deadlineMs: Date.now() + 1000,
      fetchJson: async (url) => {
        if (url.includes('/events/2/')) throw new Error('red');
        const ok = url.includes('/events/1/');
        return { ok, status: ok ? 200 : 404, json: async () => payload() };
      }
    });
    assert.deepEqual([report.matchesChecked, report.matchesWithBothBooks, report.matchesFailed], [2, 1, 1]);
  });
});
