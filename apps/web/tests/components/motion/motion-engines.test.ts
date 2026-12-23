import { describe, expect, it } from 'vitest';
import { MOTION_MODES, motionPlaysIn, type GameEngineId, type MotionMode } from '@openpixo/contracts';
import { en } from '../../../src/i18n/locales/en';
import { zhCN } from '../../../src/i18n/locales/zh-CN';

/** The sentences a user reads before paying are written out, so they are held against the table they speak for. */
const ENGINES: [GameEngineId, RegExp][] = [['web-generic', /\bweb\b|网页/iu], ['phaser', /Phaser/u], ['godot', /Godot/u], ['unity', /Unity/u]];
const says = (text: string, mode: MotionMode): void => { for (const [engine, name] of ENGINES) expect(name.test(text), `${mode} in ${engine}: ${text}`).toBe(motionPlaysIn(engine, mode)); };

describe.each([['en', en, 'Full body:'], ['zh-CN', zhCN, '全身：']] as const)('where a moving character works, in %s', (_locale, words, fullBody) => {
  it('is what the players can do', () => {
    const [bust, full] = words['motion.get.whereText'].split(fullBody);
    says(bust!, 'bust');
    says(full!, 'full');
    says(words['motion.cg.makingHint'], 'living-cg');
  });
  it('is not promised for every kind where the kind is not known', () => {
    const everywhere = ENGINES.filter(([engine]) => MOTION_MODES.every(mode => motionPlaysIn(engine, mode))).map(([, name]) => name);
    for (const key of ['motion.noGames', 'motion.downloadHint', 'motion.addToGameHint', 'motion.lead'] as const) {
      for (const [, name] of ENGINES.filter(([, n]) => !everywhere.includes(n))) expect(words[key], key).not.toMatch(name);
    }
  });
});
