import { describe, expect, it } from 'vitest';
import { BEAT_SAMPLE_RATE, findBeats } from '../../src/assets/beats.js';

/** Drums on every beat, a light tick between them and now and then a note beside the beat, as in real music. */
function track(bpm: number, seconds: number, wander = 0): { samples: Float32Array; truth: number[] } {
  const samples = new Float32Array(seconds * BEAT_SAMPLE_RATE), truth: number[] = [];
  const hit = (from: number, hz: number, loud: number): void => {
    for (let i = 0; i < 0.15 * BEAT_SAMPLE_RATE; i++) { const at = Math.round(from * BEAT_SAMPLE_RATE) + i; if (at < samples.length) samples[at]! += loud * Math.exp(-i / 700) * Math.sin(2 * Math.PI * hz * i / BEAT_SAMPLE_RATE); }
  };
  for (let at = 0.7, beat = 0; at < seconds - 0.4; beat++) {
    truth.push(at);
    hit(at, beat % 4 ? 110 : 60, 0.6); hit(at + 30 / bpm, 2400, 0.1);
    if (beat % 4 === 2) hit(at + 45 / bpm, 330, 0.3);
    at += 60 / (bpm * (1 + wander * Math.sin(at / 20)));
  }
  return { samples, truth };
}
const worst = (truth: number[], found: number[]): number => Math.max(...truth.map(at => Math.min(...found.map(beat => Math.abs(beat - at)))));

describe('findBeats', () => {
  it.each([72, 96, 126, 174])('finds every beat of a track at %i beats per minute', bpm => {
    const { samples, truth } = track(bpm, 40), found = findBeats(samples, bpm)!;
    expect(found.bpm).toBeCloseTo(bpm, 0);
    expect(worst(truth, found.beats)).toBeLessThan(0.015);
    expect(found.driftMs).toBeLessThan(10);
  });
  it('follows a tempo that wanders, where an even count is far off, and says so', () => {
    const { samples, truth } = track(100, 60, 0.03), found = findBeats(samples, 100)!;
    expect(worst(truth, found.beats)).toBeLessThan(0.015);
    expect(found.driftMs).toBeGreaterThan(30);
  });
  it('finds a tempo nobody gave, as it is, half or double', () => {
    const found = findBeats(track(112, 40).samples)!;
    expect([56, 112, 224].some(bpm => Math.abs(found.bpm - bpm) < 1)).toBe(true);
  });
  it('finds nothing in a short sound or in silence', () => {
    expect(findBeats(track(120, 2).samples)).toBeNull();
    expect(findBeats(new Float32Array(20 * BEAT_SAMPLE_RATE))).toBeNull();
  });
});
