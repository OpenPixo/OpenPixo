// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { clearProjectComposerPrefill, queueProjectComposerPrefill, subscribeProjectComposerPrefill, takeProjectComposerPrefill } from '../../src/state/composer-prefill';

afterEach(() => { clearProjectComposerPrefill('first'); clearProjectComposerPrefill('second'); sessionStorage.clear(); });

describe('project composer prefill', () => {
  it('hands a draft to its project once without sending it', () => {
    queueProjectComposerPrefill('first', 'Create a knight sprite');
    expect(takeProjectComposerPrefill('second')).toBeUndefined();
    expect(takeProjectComposerPrefill('first')?.text).toBe('Create a knight sprite');
    expect(takeProjectComposerPrefill('first')).toBeUndefined();
  });

  it('gives repeated examples distinct draft signals', () => {
    queueProjectComposerPrefill('first', 'Same example');
    const first = takeProjectComposerPrefill('first');
    queueProjectComposerPrefill('first', 'Same example');
    expect(takeProjectComposerPrefill('first')?.nonce).not.toBe(first?.nonce);
  });

  it('tells an open project about a draft queued for it, and no other project', () => {
    const seen: (string | undefined)[] = [];
    const stop = subscribeProjectComposerPrefill('first', () => seen.push(takeProjectComposerPrefill('first')?.text));
    queueProjectComposerPrefill('second', 'Not yours');
    expect(seen).toEqual([]);
    queueProjectComposerPrefill('first', 'Add multiplayer');
    expect(seen).toEqual(['Add multiplayer']);
    stop();
    queueProjectComposerPrefill('first', 'After closing');
    expect(seen).toEqual(['Add multiplayer']);
    expect(takeProjectComposerPrefill('first')?.text).toBe('After closing');
  });

  it('carries optional image attachments through in-memory and sessionStorage handoffs', () => {
    const attachments = [{ path: 'assets/hero.png', name: 'hero.png', kind: 'image' as const }];
    queueProjectComposerPrefill('first', 'Make it darker', attachments);
    const taken = takeProjectComposerPrefill('first');
    expect(taken?.text).toBe('Make it darker');
    expect(taken?.attachments).toEqual(attachments);
    expect(takeProjectComposerPrefill('first')).toBeUndefined();
  });

  /*
   * A prompt that is itself JSON shaped like a stored draft came back after a reload as
   * only its `text` field. What the user wrote is what comes back, word for word.
   */
  it.each([
    '{"text":"Make the hero blue","attachments":[{"path":"a.png","name":"a.png"}]}',
    '{"text":"just this"}',
    '{"v":1,"text":"looks tagged"}',
    '{not json at all',
    'Plain prompt',
  ])('reads a saved prompt back unchanged after a reload: %s', (prompt) => {
    queueProjectComposerPrefill('first', prompt);
    reloadKeepingSessionStorage('first');
    const taken = takeProjectComposerPrefill('first');
    expect(taken?.text).toBe(prompt);
    expect(taken?.attachments).toBeUndefined();
  });

  it('reads a JSON-looking prompt with attachments back unchanged after a reload', () => {
    const attachments = [{ path: 'assets/hero.png', name: 'hero.png', kind: 'image' as const }];
    const prompt = '{"text":"inner"}';
    queueProjectComposerPrefill('first', prompt, attachments);
    reloadKeepingSessionStorage('first');
    const taken = takeProjectComposerPrefill('first');
    expect(taken?.text).toBe(prompt);
    expect(taken?.attachments).toEqual(attachments);
  });

  it('still reads drafts saved by earlier versions', () => {
    const key = 'openpixo:composer-prefill:first';
    sessionStorage.setItem(key, 'Create a knight sprite');
    expect(takeProjectComposerPrefill('first')?.text).toBe('Create a knight sprite');
    const attachments = [{ path: 'assets/hero.png', name: 'hero.png', kind: 'image' }];
    sessionStorage.setItem(key, JSON.stringify({ text: 'Make it darker', attachments }));
    expect(takeProjectComposerPrefill('first')).toMatchObject({ text: 'Make it darker', attachments });
    sessionStorage.setItem(key, '{ plain text with a brace');
    expect(takeProjectComposerPrefill('first')?.text).toBe('{ plain text with a brace');
  });
});

/** A reload loses the in-memory draft and keeps only what was saved for the tab. */
function reloadKeepingSessionStorage(projectId: string): void {
  const key = `openpixo:composer-prefill:${projectId}`;
  const saved = sessionStorage.getItem(key);
  clearProjectComposerPrefill(projectId);
  if (saved !== null) sessionStorage.setItem(key, saved);
}
