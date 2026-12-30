/**
 * Writes down which sounds a web game plays during a fast playtest, and how loud each one is. What the notes mean is worked out in
 * `game-heard.ts`.
 *
 * Nothing is recorded. A round of minutes takes seconds, and the window is muted. So every start is noted with the way from the sound
 * to the speakers and the volumes on it, and the files are measured on their own when the round is over.
 *
 * While the fast clock runs, sound follows it too. On the clock of the computer a blow of half a second would go on for ten seconds of
 * the game: one that waits for the last blow to fade would drop most of them, and the next piece of music would never come. Nobody
 * hears a playtest, so a source is not started at all then. Only its end is told, when it is due.
 *
 * - `["h"]` this page can be heard: the round begins.
 * - `["k", kind, name, made]` a sound: its file, or the function that made it (`made` is 1).
 * - `["a", voice, kind, from, until, offset, rate, flags]` it starts. `until` is -1 while nothing ends it.
 * - `["v", voice, ms, gain]` its volume on the way to the speakers, when it changed.
 * - `["z", voice, ms]` it ends earlier than it said.
 * - `["d", ms, "click" | "press", what, [things under it]]` input as the page got it.
 *
 * `playtest-godot-heard.ts` in the daemon makes the same notes for a Godot game, and two more:
 * - `["b", voice, bus]` this bus on its way is muted or turned down to nothing, or without a name its own volume is.
 * - `["x"]` something plays that cannot be told from outside.
 */

/** Of a start: it plays on until it is stopped, something on its way turns the sum down when it is too loud, it goes on where it was held, it is one of several takes or pitches and nobody knows which. */
export const GAME_HEARD_FLAGS = { loop: 1, limited: 2, again: 4, varied: 8 } as const;
/** Length of one step of the loudness of a sound. */
export const GAME_HEARD_STEP_MS = 100;
export const GAME_HEARD_NOTES = { kinds: 400, seconds: 200, measureMs: 5000 } as const;

export const GAME_HEARD_HOOK = `(() => {
  const w = window, Live = w.AudioContext, Offline = w.OfflineAudioContext; if (w.__pixoHeard || !Live || !Offline) return;
  const now = () => performance.now(), whole = value => Math.round(value * 1000) / 1000, own = (type, name) => Object.getOwnPropertyDescriptor(type.prototype, name), load = w.fetch.bind(w);
  let fast = false, ids = 0, notes = [];
  const urls = new WeakMap(), kinds = new Map(), loaded = new Set(), ways = new WeakMap(), params = new WeakMap(), owners = new WeakMap(), clocks = new Map(), voices = new Map(), routes = new WeakMap();

  // ---- Which file a sound comes from
  const tag = (thing, url) => { if (thing && typeof thing === 'object' && url) urls.set(thing, String(url)); return thing; };
  for (const type of [w.Response, w.Blob]) { const bytes = type.prototype.arrayBuffer; type.prototype.arrayBuffer = function () { return bytes.call(this).then(value => tag(value, this.url || urls.get(this))); }; }
  const blob = w.Response.prototype.blob; w.Response.prototype.blob = function () { return blob.call(this).then(value => tag(value, this.url)); };
  const response = own(XMLHttpRequest, 'response');
  Object.defineProperty(XMLHttpRequest.prototype, 'response', { ...response, get() { const value = response.get.call(this); return value instanceof ArrayBuffer || value instanceof Blob ? tag(value, this.responseURL) : value; } });
  const decode = w.BaseAudioContext.prototype.decodeAudioData;
  w.BaseAudioContext.prototype.decodeAudioData = function (data, done, failed) {
    const url = urls.get(data), named = buffer => { if (url && !(this instanceof Offline)) loaded.add(url); return tag(buffer, url); };
    return decode.call(this, data, done && (buffer => done(named(buffer))), failed).then(named);
  };
  const short = url => { const path = url.split(/[?#]/)[0]; try { return decodeURIComponent(path.split('/').pop()).slice(0, 80); } catch { return path.slice(-80); } };
  /** The function of the game that made a sound in code: the outermost one of the file that asked for it. */
  const maker = () => {
    const frames = String(new Error().stack).split('\\n').map(line => /at (?:async )?(?:new )?([\\w$.<>]+) .*?(https?:[^?)]*?)(?:\\?[^)]*?)?:\\d+:\\d+/.exec(line)).filter(found => found && !/node_modules|\\/\\.vite\\//.test(found[2]));
    let name = ''; for (const [, called, file] of frames) { if (file !== frames[0][2]) break; const last = called.split('.').pop(); if (!/^<|^$/.test(last)) name = last; }
    return (name || 'code') + '()';
  };
  const kindOf = (buffer, url, part) => {
    let key = url || urls.get(buffer), name = key && !/^(?:data|blob):/.test(key) ? short(key) : '';
    if (!name && buffer) for (const game of w.__pixoPhaserGames || []) { const cache = game.cache && game.cache.audio && game.cache.audio.entries; if (cache && cache.entries) for (const [given, value] of Object.entries(cache.entries)) if (value === buffer) name = key = given; }
    const made = !name; if (made) name = key = maker(); if (part) { name += part; key += part; }
    let kind = kinds.get(key); if (!kind && kinds.size < ${GAME_HEARD_NOTES.kinds}) { kinds.set(key, kind = { id: kinds.size + 1, buffer, url }); notes.push(['k', kind.id, name, made ? 1 : 0]); }
    return kind;
  };

  // ---- The clock of a sound: the game's own, as long as the browser lets it run
  const time = own(w.BaseAudioContext, 'currentTime'), clockOf = context => {
    let clock = clocks.get(context);
    if (!clock) {
      clocks.set(context, clock = { time: time.get.call(context), seen: now(), held: 0, running: context.state === 'running' });
      context.addEventListener('statechange', () => {
        settle(clock); const running = context.state === 'running'; if (running === clock.running) return;
        // What the browser holds goes on later from where it was.
        for (const voice of voices.values()) if (voice.context === context) {
          if (running) { const wait = clock.seen - Math.max(clock.held, voice.made); for (const name of ['from', 'until', 'natural', 'next']) voice[name] += wait; continue; }
          sample(voice, clock.seen); if (!voice.told) continue;
          notes.push(['z', voice.id, Math.round(clock.seen)]); voice.told = false; voice.flags |= ${GAME_HEARD_FLAGS.again}; voice.offset += (clock.seen - voice.from) / 1000 * voice.rate; voice.from = voice.next = clock.seen;
        }
        clock.running = running; clock.held = clock.seen;
      });
    }
    return clock;
  };
  const settle = clock => { const ms = now(); if (clock.running) clock.time += (ms - clock.seen) / 1000; clock.seen = ms; return clock.time; };
  const timeOf = context => fast && context instanceof Live ? settle(clockOf(context)) : time.get.call(context);
  Object.defineProperty(w.BaseAudioContext.prototype, 'currentTime', { ...time, get() { return timeOf(this); } });
  const due = (context, when) => now() + Math.max(0, (Number(when) || 0) - timeOf(context)) * 1000;

  // ---- Volumes. The browser tells a value only once its sound thread has seen it, so what the game asked for is kept.
  const listOf = param => { let list = params.get(param); if (!list) { params.set(param, list = []); list.base = value.get.call(param); } return list; };
  const plan = (param, event) => {
    const list = listOf(param); let place = list.length; while (place && list[place - 1].at > event.at) place--; list.splice(place, 0, event);
    if (list.length > 240) { const old = now() - 3000; while (list.length > 2 && list[1].at < old) list.base = list.shift().value; }
  };
  const atTime = (param, when) => { const context = owners.get(param); return context ? due(context, when) : now(); };
  const valueAt = (param, ms) => {
    const list = params.get(param); if (!list) return value.get.call(param);
    let from = null, level = list.base; const slid = (event, start, until) => event.value + (start - event.value) * Math.exp((event.at - until) / 1000 / Math.max(0.0001, event.slide));
    for (const event of list) {
      if (event.at > ms) { if (event.ramp && from) { const part = (ms - from.at) / (event.at - from.at); level = event.ramp === 2 && level > 0 && event.value > 0 ? level * Math.pow(event.value / level, part) : level + (event.value - level) * part; from = null; } break; }
      if (from && from.slide) level = slid(from, level, event.at);
      from = event; if (!event.slide) level = event.value;
    }
    return from && from.slide ? slid(from, level, ms) : level;
  };
  const value = own(w.AudioParam, 'value');
  Object.defineProperty(w.AudioParam.prototype, 'value', { ...value, set(level) { value.set.call(this, level); plan(this, { at: now(), value: Number(level) }); } });
  const follow = (name, note) => { const real = w.AudioParam.prototype[name]; if (real) w.AudioParam.prototype[name] = function (...args) { const before = note.length > 2 ? valueAt(this, atTime(this, args[0])) : 0; const result = real.apply(this, args); note(this, args, before); return result; }; };
  follow('setValueAtTime', (param, [level, when]) => plan(param, { at: atTime(param, when), value: level }));
  follow('linearRampToValueAtTime', (param, [level, when]) => plan(param, { at: atTime(param, when), value: level, ramp: 1 }));
  follow('exponentialRampToValueAtTime', (param, [level, when]) => plan(param, { at: atTime(param, when), value: level, ramp: 2 }));
  follow('setTargetAtTime', (param, [level, when, slide]) => plan(param, { at: atTime(param, when), value: level, slide: Number(slide) || 0.0001 }));
  follow('setValueCurveAtTime', (param, [curve, when, lasts]) => { const from = atTime(param, when); for (let i = 0; i <= 12; i++) plan(param, { at: from + lasts * 1000 * i / 12, value: curve[Math.round((curve.length - 1) * i / 12)], ...(i ? { ramp: 1 } : {}) }); });
  const cut = (param, when) => { const list = listOf(param), from = atTime(param, when); while (list.length && list[list.length - 1].at >= from) list.pop(); return from; };
  follow('cancelScheduledValues', (param, [when]) => { cut(param, when); });
  follow('cancelAndHoldAtTime', (param, [when], before) => { plan(param, { at: cut(param, when), value: before }); });
  for (const [type, names] of [[w.GainNode, ['gain']], [w.AudioBufferSourceNode, ['playbackRate', 'detune']]]) for (const name of names) {
    const real = own(type, name); if (real) Object.defineProperty(type.prototype, name, { ...real, get() { const param = real.get.call(this); owners.set(param, this.context); return param; } });
  }

  // ---- The way to the speakers
  const connect = w.AudioNode.prototype.connect, disconnect = w.AudioNode.prototype.disconnect;
  w.AudioNode.prototype.connect = function (to, ...more) {
    if (to instanceof w.AudioNode && this.context instanceof Live) { let set = ways.get(this); if (!set) ways.set(this, set = new Set()); set.add(to); clockOf(this.context); }
    return connect.call(this, to, ...more);
  };
  w.AudioNode.prototype.disconnect = function (...args) {
    if (this.context instanceof Live) { const ms = now(); for (const voice of voices.values()) sample(voice, ms); const set = ways.get(this); if (set) { if (args[0] instanceof w.AudioNode) set.delete(args[0]); else set.clear(); } }
    return disconnect.apply(this, args);
  };
  let flags = 0, centred = false;
  /** How much of a sound is left at the place it comes from. */
  const far = ({ positionX, positionY, positionZ, refDistance, maxDistance, rolloffFactor, distanceModel, context: { listener } }, ms) => {
    const away = Math.hypot(...[[positionX, listener.positionX], [positionY, listener.positionY], [positionZ, listener.positionZ]].map(([a, b]) => valueAt(a, ms) - valueAt(b, ms))) - refDistance; if (!(away > 0)) return 1;
    return distanceModel === 'linear' ? Math.max(0, 1 - rolloffFactor * Math.min(1, away / (maxDistance - refDistance))) : distanceModel === 'exponential' ? Math.pow((away + refDistance) / refDistance, -rolloffFactor) : refDistance / (refDistance + rolloffFactor * away);
  };
  /** The loudest way from here to the speakers. */
  const loud = (node, ms, deep = 0) => {
    if (node instanceof w.AudioDestinationNode) return 1;
    let level = 1; if (node instanceof w.GainNode) level = Math.abs(valueAt(node.gain, ms));
    else if (node instanceof w.DynamicsCompressorNode || node instanceof w.WaveShaperNode) flags |= ${GAME_HEARD_FLAGS.limited}; else if (node instanceof w.StereoPannerNode) centred = true; else if (node instanceof w.PannerNode) { centred = true; level = far(node, ms); }
    let most = 0; if (level > 0.0001 && deep < 24) for (const to of ways.get(node) || []) most = Math.max(most, loud(to, ms, deep + 1));
    return level * most;
  };
  const volume = (voice, ms) => {
    const { node } = voice; centred = false;
    // One channel in the middle between two speakers is shared out between them.
    if (!(node instanceof HTMLMediaElement)) return loud(node, ms) * voice.tone * (centred && !(node.buffer && node.buffer.numberOfChannels > 1) ? Math.SQRT1_2 : 1);
    const route = routes.get(node); return node.muted ? 0 : node.volume * (route ? loud(route, ms) : 1);
  };
  /** Its volumes up to now. Read a moment after the start, because a game often sets them after it. */
  const sample = (voice, ms) => {
    if (voice.context && !clockOf(voice.context).running) return;
    while (voice.next <= Math.min(ms, voice.until)) {
      const at = Math.max(voice.next, voice.from), level = whole(volume(voice, at));
      if (!voice.told) { voice.told = true; notes.push(['a', voice.id, voice.kind.id, Math.round(voice.from), voice.until === Infinity ? -1 : Math.round(voice.until), whole(voice.offset), whole(voice.rate), voice.flags | flags]); }
      if (voice.level === undefined || Math.abs(level - voice.level) > voice.level * 0.03) { voice.level = level; notes.push(['v', voice.id, Math.round(at), level]); }
      // A blow swells and fades within a moment, music slowly.
      voice.next = at + (at - voice.from < 400 ? 20 : ${GAME_HEARD_STEP_MS}); flags = 0;
    }
  };

  // ---- What starts and ends
  const begin = (node, kind, { context, from = now(), lasts = Infinity, offset = 0, rate = 1, loop = false, tone = 1 }) => {
    if (!kind) return null;
    const voice = { id: ++ids, node, kind, context, made: now(), from, until: from + lasts * 1000, offset, rate, flags: loop ? ${GAME_HEARD_FLAGS.loop} : 0, next: from, tone, told: false };
    voice.natural = voice.until; voices.set(voice.id, voice); return voice;
  };
  const finish = voice => { if (voice.done) return; if (voice.until - now() > 1 || !clockOf(voice.context).running) return arm(voice, 20); voice.done = true; voice.node.dispatchEvent(new Event('ended')); };
  /** Tells its end when it is due on the clock of the game. */
  const arm = (voice, least = 0) => { const left = voice.until - now(); if (fast && left < 1e9) w.setTimeout(() => finish(voice), Math.max(least, left)); };
  const played = new WeakMap(), TONES = { sine: 0.71, triangle: 0.58, sawtooth: 0.58, square: 1, custom: 0.6 };
  const stop = w.AudioScheduledSourceNode.prototype.stop;
  const starting = type => {
    const start = type.prototype.start;
    type.prototype.start = function (when, offset, length) {
      if (!(this.context instanceof Live) || played.has(this) || this.buffer === null) return start.apply(this, arguments);
      const { context, buffer } = this, rate = buffer ? Math.max(0.01, valueAt(this.playbackRate, now()) * Math.pow(2, valueAt(this.detune, now()) / 1200)) : 1, skip = Number(offset) || 0, loop = Boolean(buffer && this.loop);
      if (!fast) start.apply(this, arguments);
      // A file that holds many sounds is played in parts.
      const part = buffer && length !== undefined && length < buffer.duration - skip - 0.05 && skip > 0.05 ? ' from ' + skip.toFixed(1) + ' s' : '';
      const voice = begin(this, kindOf(buffer, '', part), { context, from: due(context, when), offset: skip, rate, loop: loop && length === undefined, tone: buffer ? 1 : TONES[this.type] ?? 0,
        lasts: !buffer ? Infinity : (loop ? length ?? Infinity : Math.max(0, Math.min(length ?? Infinity, buffer.duration - skip))) / rate });
      if (!voice) return fast ? start.apply(this, arguments) : undefined; played.set(this, voice); voice.quiet = fast;
      this.addEventListener('ended', event => { if (event.isTrusted && voice.quiet) event.stopImmediatePropagation(); }, true);
      arm(voice);
    };
  };
  starting(w.AudioScheduledSourceNode); starting(w.AudioBufferSourceNode);
  w.AudioScheduledSourceNode.prototype.stop = function (when) {
    const voice = played.get(this); if (!voice || !voice.quiet) stop.apply(this, arguments); if (!voice || voice.done) return;
    sample(voice, now()); voice.until = Math.min(voice.natural, due(voice.context, when)); if (voice.told) notes.push(['z', voice.id, Math.round(voice.until)]); arm(voice);
  };
  const element = w.HTMLMediaElement.prototype, play = element.play, media = w.AudioContext.prototype.createMediaElementSource;
  w.AudioContext.prototype.createMediaElementSource = function (item) { const node = media.call(this, item); routes.set(item, node); return node; };
  element.play = function () {
    const last = played.get(this), src = this.currentSrc || this.src, silent = () => { const voice = played.get(this); if (voice && voice.until > now()) { sample(voice, now()); voice.until = now(); if (voice.told) notes.push(['z', voice.id, Math.round(voice.until)]); } };
    if (src && !(this instanceof w.HTMLVideoElement) && (this.paused || this.ended || this.currentTime < 0.05 || !last)) {
      silent(); const rate = this.playbackRate || 1, offset = this.ended ? 0 : this.currentTime;
      const voice = begin(this, kindOf(null, src, ''), { offset, rate, loop: this.loop, lasts: this.loop || !(this.duration > 0) ? Infinity : (this.duration - offset) / rate });
      if (voice) { if (!last) this.addEventListener('pause', silent); played.set(this, voice); }
    }
    return play.apply(this, arguments);
  };

  const under = event => { try { return w.__pixoWatch ? w.__pixoWatch.under(event.clientX, event.clientY) : []; } catch { return []; } };
  w.addEventListener('pointerdown', event => { if (event.isTrusted && notes.length < 20000) notes.push(['d', Math.round(now()), 'click', event.button === 2 ? 'right' : 'left', under(event)]); }, true);
  w.addEventListener('keydown', event => { if (event.isTrusted && !event.repeat && notes.length < 20000) notes.push(['d', Math.round(now()), 'press', event.code || event.key, []]); }, true);

  // ---- How loud a file is: weighed as an ear does (ITU-R BS.1770), one step after the other
  const measure = async kind => {
    let buffer = kind.buffer; if (!buffer && kind.url) buffer = await decode.call(new Offline(1, 1, 44100), await (await load(kind.url)).arrayBuffer());
    if (!buffer || !buffer.length) return null;
    const part = buffer.sampleRate * ${GAME_HEARD_STEP_MS} / 1000, tops = new Float32Array(Math.ceil(buffer.length / part)); kind.sound = buffer;
    for (let c = 0; c < buffer.numberOfChannels; c++) { const data = buffer.getChannelData(c); for (let i = 0; i < data.length; i++) { const high = data[i] < 0 ? -data[i] : data[i], step = Math.floor(i / part); if (high > tops[step]) tops[step] = high; } }
    const RATE = 32000, step = RATE * ${GAME_HEARD_STEP_MS} / 1000, context = new Offline(2, Math.ceil(Math.min(buffer.duration, ${GAME_HEARD_NOTES.seconds}) * RATE), RATE);
    const source = context.createBufferSource(), shelf = context.createBiquadFilter(), low = context.createBiquadFilter();
    source.buffer = buffer; shelf.type = 'highshelf'; shelf.frequency.value = 1682; shelf.gain.value = 4; low.type = 'highpass'; low.frequency.value = 38; low.Q.value = -6;
    connect.call(source, shelf); connect.call(shelf, low); connect.call(low, context.destination); source.start();
    const heard = await context.startRendering(), left = heard.getChannelData(0), right = heard.getChannelData(1); let levels = '';
    for (let from = 0; from < left.length; from += step) { let sum = 0; const until = Math.min(left.length, from + step); for (let i = from; i < until; i++) sum += left[i] * left[i] + right[i] * right[i]; levels += String.fromCharCode(126 - Math.min(90, Math.max(0, Math.round(-10 * Math.log10(sum / step + 1e-12) + 0.7) + 3))); }
    return [kind.id, whole(buffer.duration), Array.from(tops, top => String.fromCharCode(35 + Math.min(90, Math.ceil(top * 64)))).join(''), levels];
  };
  Object.defineProperty(w, '__pixoHeard', { configurable: true, value: {
    /** From here on sound follows the clock of the round. What the browser plays already is taken over. */
    start() {
      for (const [context, clock] of clocks) { clock.time = time.get.call(context); clock.seen = now(); }
      fast = true; notes.push(['h']);
      for (const voice of voices.values()) if (voice.context && voice.until > now()) { voice.quiet = true; try { stop.call(voice.node); } catch { /* It had ended. */ } arm(voice); }
    },
    /** The notes since the last time, on the clock of the round that began at \`zero\`. */
    notes(zero) {
      const ms = now(); for (const voice of voices.values()) { sample(voice, ms); if (voice.until < ms && voice.next > voice.until) voices.delete(voice.id); }
      const said = notes; notes = [];
      for (const note of said) { const places = note[0] === 'a' ? [3, 4] : note[0] === 'd' ? [1] : note[0] === 'k' || note[0] === 'h' ? [] : [2]; for (const place of places) if (note[place] !== -1) note[place] = Math.round(note[place] - zero); }
      return said;
    },
    /** How loud what was played is, and what was loaded and not played. */
    async files() {
      const { real } = w.__openpixoClock, began = real(), files = [];
      for (const kind of kinds.values()) { if (real() - began > ${GAME_HEARD_NOTES.measureMs}) break; try { const file = await measure(kind); if (file) files.push(file); } catch { /* It stays without a loudness. */ } }
      return JSON.stringify({ files, unheard: [...loaded].filter(url => ![...kinds.keys()].some(key => key === url || key.startsWith(url + ' from '))).map(short) });
    },
    /** Puts together what played at some moments, and tells how high the sum goes and how many samples lie over what a speaker can play. */
    mix(moments) {
      const files = new Map([...kinds.values()].map(kind => [kind.id, kind.sound])), rate = 44100, length = rate * ${GAME_HEARD_STEP_MS} / 1000;
      return JSON.stringify(moments.map(([ms, voices]) => {
        let peak = 0, over = 0;
        for (const c of [0, 1]) {
          const sum = new Float32Array(length);
          for (const [id, gain, at, speed, loop] of voices) {
            const file = files.get(id); if (!file) continue; const data = file.getChannelData(Math.min(c, file.numberOfChannels - 1)), step = file.sampleRate / rate * speed; let place = at * file.sampleRate;
            for (let i = 0; i < length; i++, place += step) { const near = Math.floor(loop ? place % data.length : place); if (near >= 0 && near < data.length) sum[i] += gain * data[near]; }
          }
          for (const value of sum) { const high = Math.abs(value); if (high > peak) peak = high; if (high > 1) over++; }
        }
        return [ms, whole(peak), over];
      }));
    },
  } });
})();`;
