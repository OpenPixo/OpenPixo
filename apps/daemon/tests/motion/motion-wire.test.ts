import { describe, expect, it } from 'vitest';
import { portrait } from '../../src/motion/wire.js';

const painted = {
  id: '11111111-2222-4333-8444-555555555555', mode: 'bust', state: 'ready', text: 'a fox knight', fromPicture: false, used: false,
  errorCode: null, createdAt: '2026-11-27T00:00:00.000Z', expiresAt: '2026-11-28T00:00:00.000Z',
};

describe('a portrait from the cloud', () => {
  it('says what it cost', () => {
    expect(portrait({ ...painted, credits: 4 })).toEqual({ ...painted, credits: 4 });
    expect(portrait({ ...painted, state: 'failed', errorCode: 'MOTION_TIMED_OUT', credits: 0 })).toMatchObject({ credits: 0 });
  });

  it('is still read from a cloud that does not say what it cost', () => {
    expect(portrait(painted)).toEqual(painted);
  });
});
