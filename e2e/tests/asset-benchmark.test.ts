import { describe, expect, it } from 'vitest';
import { assessAssets } from '../lib/benchmark/assets.ts';

const pass = { accepted: 4, usable: true, credits: 4, elapsedMs: 9000 };
const partial = { accepted: 3, usable: false, credits: 2, elapsedMs: 5000 };
const pair = {
  task: 'inventory', style: 'painted', brief: 'Four pickups', required: 4,
  baseline: [partial, pass], candidate: [pass],
};

describe('offline asset benchmark', () => {
  it('[P0] charges the full attempts of both repaired and unsuccessful sets to the accepted sets', () => {
    const rows = assessAssets([pair, { ...pair, brief: 'Four treasures', baseline: [partial] }]);
    expect(rows).toMatchObject([
      { workflow: 'baseline', pairs: 2, firstPassRate: 0, accepted: 7, required: 8, acceptedSets: 1,
        creditsPerAcceptedSet: 8, elapsedMsPerAcceptedSet: 19000 },
      { workflow: 'candidate', pairs: 2, firstPassRate: 1, accepted: 8, required: 8, acceptedSets: 2,
        creditsPerAcceptedSet: 4, elapsedMsPerAcceptedSet: 9000 },
    ]);
  });

  it('[P0] distinguishes rejection from missing reviews, missing costs and a genuine zero cost', () => {
    const rows = assessAssets([{ ...pair,
      baseline: [{ ...pass, usable: false }], candidate: [{ accepted: 4, credits: 0, elapsedMs: 0 }],
    }]);
    expect(rows[0]).toMatchObject({ firstPassRate: 0, acceptedSets: 0, credits: 4, creditsPerAcceptedSet: null });
    expect(rows[1]).toMatchObject({ firstPassRate: null, acceptedSets: null, creditsPerAcceptedSet: null });
    expect(assessAssets([{ ...pair, baseline: [{ credits: 0 }, pass], candidate: [{ ...pass, credits: 0 }] }]))
      .toMatchObject([
        { firstPassRate: null, acceptedSets: 1, creditsPerAcceptedSet: 4, elapsedMsPerAcceptedSet: null },
        { firstPassRate: 1, creditsPerAcceptedSet: 0 },
      ]);
  });

  it('[P1] groups comparable outputs by task and style and requires an explicit screen review', () => {
    const rows = assessAssets([pair, { ...pair, style: 'pixel' },
      { ...pair, task: 'screen', baseline: [{ accepted: 4 }] }]);
    expect(rows).toHaveLength(6);
    expect(rows.find(row => row.task === 'screen' && row.workflow === 'baseline'))
      .toMatchObject({ pairs: 1, accepted: 4, acceptedSets: null });
  });

  it('[P1] rejects unpaired, duplicate, inconsistent or invalid observations', () => {
    for (const data of [[], [pair, pair], [{ ...pair, candidate: [] }], [{ ...pair, task: 'unknown' }],
      [{ ...pair, baseline: [{ ...partial, usable: true }] }], [{ ...pair, baseline: [{ credits: -1 }] }],
      [{ ...pair, baseline: [{ usable: 'false' }] }], [{ ...pair, required: 1 }]]) {
      expect(() => assessAssets(data)).toThrow();
    }
  });
});
