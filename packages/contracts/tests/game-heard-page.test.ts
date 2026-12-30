import { describe, expect, it } from 'vitest';
import { host, page, run } from './fast-page-fixture.js';

/** The browser's sound as far as a game and its listener use it. Its own clock is real time, as in a browser. `started` are the sources it was asked to play. */
function sound() {
  const started: unknown[] = [], began = performance.now();
  class AudioParam { constructor(public level: number) {} get value() { return this.level; } set value(level) { this.level = level; } setValueAtTime(level: number) { this.level = level; return this; } linearRampToValueAtTime() { return this; } }
  class BaseAudioContext extends EventTarget { state = 'running'; destination = new AudioDestinationNode(this); get currentTime() { return (performance.now() - began) / 1000; }
    decodeAudioData(data: { seconds: number }) { return Promise.resolve(new AudioBuffer(data.seconds)); } createGain() { return new GainNode(this); } createBufferSource() { return new AudioBufferSourceNode(this); } createBiquadFilter() { return new Filter(this); } }
  class AudioContext extends BaseAudioContext { createMediaElementSource() { return new AudioNode(this); } }
  class OfflineAudioContext extends BaseAudioContext { constructor(_channels: number, readonly length: number) { super(); } startRendering() { return Promise.resolve(new AudioBuffer(this.length / 32000)); } }
  class AudioBuffer { numberOfChannels = 2; sampleRate = 32000; length: number; constructor(readonly duration: number) { this.length = Math.round(duration * 32000); } getChannelData() { return new Float32Array(this.length).fill(0.5); } }
  class AudioNode extends EventTarget { constructor(readonly context: BaseAudioContext) { super(); } connect(to: unknown) { return to; } disconnect() {} }
  class AudioDestinationNode extends AudioNode {} class DynamicsCompressorNode extends AudioNode {} class WaveShaperNode extends AudioNode {} class StereoPannerNode extends AudioNode {} class PannerNode extends AudioNode {}
  class Filter extends AudioNode { type = ''; frequency = new AudioParam(0); gain = new AudioParam(0); Q = new AudioParam(0); }
  class GainNode extends AudioNode { private level = new AudioParam(1); get gain() { return this.level; } }
  class AudioScheduledSourceNode extends AudioNode { start() { started.push(this); } stop() {} }
  class AudioBufferSourceNode extends AudioScheduledSourceNode { buffer: AudioBuffer | null = null; loop = false; private rate = new AudioParam(1); private bend = new AudioParam(0); get playbackRate() { return this.rate; } get detune() { return this.bend; } override start() { if (!(this.context instanceof OfflineAudioContext)) started.push(this); } }
  class HTMLMediaElement extends EventTarget { play() {} } class HTMLVideoElement extends HTMLMediaElement {}
  class Blob { arrayBuffer() { return Promise.resolve({}); } } class Response { constructor(readonly url: string) {} arrayBuffer() { return Promise.resolve({ seconds: Number(/[\d.]+(?=s\.)/.exec(this.url)?.[0]) }); } blob() { return Promise.resolve(new Blob()); } }
  class XMLHttpRequest { get response() { return null; } }
  return { started, globals: { AudioParam, BaseAudioContext, AudioContext, OfflineAudioContext, AudioNode, AudioDestinationNode, DynamicsCompressorNode, WaveShaperNode, StereoPannerNode, PannerNode, GainNode, AudioScheduledSourceNode, AudioBufferSourceNode, HTMLMediaElement, HTMLVideoElement, Blob, Response, XMLHttpRequest,
    fetch: (url: string) => Promise.resolve(new Response('http://127.0.0.1:5173/' + url)) } };
}

/** Music that goes on, a blow every two seconds that waits for the last one, a loud end, six of it at once, and a horn nobody blows. */
const GAME = `
  const context = new AudioContext(), all = context.createGain(), s = window.s = { hp: 100, blows: 0, ended: 0, clock: 0 }; all.gain.value = 0.5; all.connect(context.destination);
  const load = async file => context.decodeAudioData(await (await fetch(file)).arrayBuffer());
  const play = (buffer, level, loop = false) => { const source = context.createBufferSource(), volume = context.createGain(); source.buffer = buffer; source.loop = loop; source.connect(volume); volume.connect(all); volume.gain.value = level; source.start(); return source; };
  (async () => {
    const theme = await load('assets/theme-60s.ogg'), blow = await load('assets/blow-0.5s.mp3?v=2'), end = await load('assets/end-1s.mp3'); await load('assets/horn-2s.mp3');
    play(theme, 0.2, true); let busy = false; const began = context.currentTime;
    setInterval(() => { s.clock = context.currentTime - began; s.hp--; if (busy) return; busy = true; s.blows++; const one = play(blow, 0.8); one.onended = null; one.addEventListener('ended', () => { busy = false; s.ended++; }); }, 2000);
    setTimeout(() => play(end, 1), 59000); setTimeout(() => { for (let i = 0; i < 6; i++) play(end, 1); }, 31050);
  })();
  window.openpixoState = () => ({ ...s });
`;

describe('listening to a web game on the fast clock', () => {
  it('names each sound, follows the game and not the PC, and plays none of them', async () => {
    const { started, globals } = sound(), { evaluate, errors } = page(GAME, 16, globals), { value } = host(evaluate); await new Promise(done => setTimeout(done, 50));
    const before = started.length, began = Date.now(), result = await run({ fast: true, durationMs: 60_000, script: [{ wait: 100 }] }, value);
    expect(errors).toEqual([]); expect(Date.now() - began).toBeLessThan(20_000);
    expect(started.length).toBe(before); // Only what began before the round.
    const state = result.states.at(-1)!.state; expect(state.blows).toBeGreaterThanOrEqual(28); expect(Number(state.blows) - Number(state.ended)).toBeLessThanOrEqual(1); expect(state.clock).toBeGreaterThan(55);
    const heard = result.watch!.heard!;
    expect(heard).toMatchObject({ more: 0, music: [{ name: 'theme-60s.ogg' }], unheard: ['horn-2s.mp3'], silent: [], muted: 0 });
    expect(heard.sounds).toEqual([{ name: 'blow-0.5s.mp3', times: expect.any(Number) }, { name: 'end-1s.mp3', times: 7 }]); expect(heard.sounds[0]!.times).toBeGreaterThanOrEqual(28);
    // Both files are equally loud here, so the volumes alone make the difference: 0.8 against 0.2.
    expect(heard.music[0]!.loud).toBe(-24); expect(heard.over).toEqual([]);
    // Every sample of a file is 0.5 here. Six at half the volume make 1.5, which is 4 dB too much, and a blow may fall into it.
    expect(heard.clips).toMatchObject({ times: 1 }); expect(heard.clips!.sounds[0]).toBe('end-1s.mp3'); expect([4, 5]).toContain(heard.clips!.by); expect(Math.abs(heard.clips!.atMs - 31_500)).toBeLessThan(1500);
    expect(heard.loud).toBeGreaterThan(-24);
  });
  it('does without sound in a page that has none', async () => {
    const { evaluate } = page(`window.openpixoState = () => ({ phase: 'play' });`), { value } = host(evaluate);
    expect((await run({ fast: true, durationMs: 5000, script: [{ wait: 100 }] }, value)).watch).not.toHaveProperty('heard');
  });
});
