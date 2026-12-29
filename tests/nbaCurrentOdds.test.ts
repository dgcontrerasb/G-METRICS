import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEspnCurrentOdds } from '../src/services/nbaApiService';

describe('cuota vigente de la NBA en ESPN', () => {
  it('lee ganador, hándicap y total sin gastar cupo de The Odds API', () => {
    const side = (line: string, odds: string) => ({ close: { line, odds } });
    const odds = parseEspnCurrentOdds({
      provider: { name: 'DraftKings' },
      moneyline: { home: side('', '-179'), away: side('', '+150') },
      pointSpread: { home: side('-4.5', '-110'), away: side('+4.5', '-109') },
      total: { over: side('o223.5', '-108'), under: side('u223.5', '-112') }
    })!;
    assert.deepEqual([odds.homeMoneyline, odds.awayMoneyline, odds.spreadPoint, odds.totalPoint], [1.56, 2.5, -4.5, 223.5]);
    assert.equal(odds.homeSpreadOdds, 1.91);
    assert.equal(parseEspnCurrentOdds(undefined), undefined);
  });
});
