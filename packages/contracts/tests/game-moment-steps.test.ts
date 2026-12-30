import { describe, expect, it } from 'vitest';
import { gameMomentClaims, parseGamePlaytestRequest } from '../src/index.js';

const read = (script: unknown[]) => parseGamePlaytestRequest({ script: script as never, durationMs: 5000 }).script;

describe('what a picture of a playtest shows', () => {
  it('is named in the step that takes it', () => {
    const script = read([
      { capture: 'dusk', moment: ' The ritual ' }, { capture: 'shop', compare: 'concept/shop.png', moment: ['The shop', '进货'] },
      { burst: 'dance', seconds: 2, moment: 'The ritual' }, { capture: 'plain' }]);
    expect(script).toEqual([
      { capture: 'dusk', moment: 'The ritual' }, { capture: 'shop', compare: 'concept/shop.png', moment: ['The shop', '进货'] },
      { burst: 'dance', seconds: 2, moment: 'The ritual' }, { capture: 'plain' }]);
    expect(gameMomentClaims(script, [{ burst: 'crowd', moment: 'The boss' }])).toEqual([
      { moment: 'The ritual', picture: 'dusk' }, { moment: 'The shop', picture: 'shop' }, { moment: '进货', picture: 'shop' },
      { moment: 'The ritual', picture: 'dance' }, { moment: 'The boss', picture: 'crowd' }]);
  });

  it.each([[{ capture: 'a', moment: '' }], [{ capture: 'a', moment: 3 }], [{ burst: 'a', moment: [] }], [{ capture: 'a', moment: ['1', '2', '3', '4', '5'] }]])(
    'says what a name is when it is none: %j', step => expect(() => read([step])).toThrow(/"moment" is the plan's name for what the picture shows.*pixo game moments/));

  it('belongs to a picture, not to any other step', () => {
    expect(() => read([{ click: [1, 2], moment: 'The ritual' }])).toThrow('Step 1 of the playtest script');
  });
});
