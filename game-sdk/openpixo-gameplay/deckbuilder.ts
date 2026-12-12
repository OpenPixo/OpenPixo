/** Engine-independent card rules. Use card IDs as texture keys in the renderer. */
export interface Card {
  id: string;
  name: string;
  points: number;
  coins: number;
  cost: number;
}

export interface Encounter { name: string; goal: number; reward: number }

export const defaultConfig = { handSize: 3, lives: 2, startingCoins: 0 };
export const defaultCards: Card[] = [
  { id: 'leaf', name: 'Leaf', points: 3, coins: 0, cost: 2 },
  { id: 'amber', name: 'Amber', points: 1, coins: 2, cost: 3 },
  { id: 'bloom', name: 'Bloom', points: 5, coins: 0, cost: 4 },
];
export const defaultDeck = ['leaf', 'amber', 'leaf', 'amber', 'leaf'];
export const defaultEncounters: Encounter[] = [
  { name: 'Grove', goal: 3, reward: 4 },
  { name: 'Orchard', goal: 6, reward: 3 },
  { name: 'Canopy', goal: 9, reward: 5 },
];
export const demoSteps = ['draw', 'play', 'discard', 'purchase', 'next-round'];

type Phase = 'draw' | 'play' | 'shop' | 'won' | 'lost';
interface Run {
  phase: Phase;
  round: number;
  coins: number;
  lives: number;
  score: number;
  pile: string[];
  hand: string[];
  discard: string[];
  bought: boolean;
}

function count(n: unknown, min = 0): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min;
}

/** Override cards, deck and encounters together to supply a different campaign. */
export function createKit(config: Record<string, unknown> = {}) {
  const options = { ...defaultConfig, cards: defaultCards, deck: defaultDeck, encounters: defaultEncounters, ...config };
  const { handSize, lives, startingCoins, cards, deck, encounters } = structuredClone(options);
  if (!count(handSize, 1) || !count(lives, 1) || !count(startingCoins)
    || !Array.isArray(cards) || !cards.every(c => c && typeof c.id === 'string' && c.id && typeof c.name === 'string'
      && count(c.points) && count(c.coins) && count(c.cost, 1))
    || !Array.isArray(encounters) || !encounters.length || !encounters.every(e => e && typeof e.name === 'string'
      && count(e.goal, 1) && count(e.reward))) throw new RangeError('Invalid deckbuilder rules');
  const byId = new Map(cards.map(card => [card.id, card]));
  const validIds = (ids: unknown) => Array.isArray(ids) && ids.every(id => byId.has(id));
  if (byId.size !== cards.length || !validIds(deck) || !deck.length) throw new RangeError('Invalid starting deck or card IDs');

  function fresh(): Run {
    return { phase: 'draw', round: 1, coins: startingCoins, lives, score: 0,
      pile: deck.slice(), hand: [], discard: [], bought: false };
  }
  let run = fresh();
  const encounter = () => encounters[run.round - 1]!;
  function state() {
    return {
      phase: run.phase, round: run.round, encounter: encounter().name, goal: encounter().goal,
      score: run.score, coins: run.coins, lives: run.lives, hand: run.hand.length,
      discarded: run.discard.length, remaining: run.pile.length, handCards: run.hand.slice(),
      deckSize: run.pile.length + run.hand.length + run.discard.length,
    };
  }

  function draw() {
    // Put purchased cards on top, then recycle the discard pile in play order.
    if (run.pile.length < handSize) {
      run.pile = run.pile.concat(run.discard);
      run.discard = [];
    }
    run.hand = run.pile.splice(0, handSize);
    run.phase = 'play';
  }
  function endTurn() {
    run.discard = run.discard.concat(run.hand);
    run.hand = [];
    if (run.score < encounter().goal) {
      run.lives--;
      run.score = 0;
      run.phase = run.lives ? 'draw' : 'lost';
      return;
    }
    run.coins += encounter().reward;
    run.phase = run.round === encounters.length ? 'won' : 'shop';
  }
  function choices() {
    const list: { id: string; label: string; apply: () => void }[] = [];
    if (run.phase === 'draw') list.push({ id: 'draw', label: 'Draw cards', apply: draw });
    if (run.phase === 'play') {
      run.hand.forEach((id, i) => {
        const card = byId.get(id)!;
        list.push({
          id: i ? 'play-' + i : 'play',
          label: `Play ${card.name} · +${card.points} points · +${card.coins} coins`,
          apply() {
            run.hand.splice(i, 1);
            run.discard.push(id);
            run.score += card.points;
            run.coins += card.coins;
          },
        });
      });
      list.push({ id: 'discard', label: run.score >= encounter().goal ? 'Discard and collect' : 'Discard and lose a life', apply: endTurn });
    }
    if (run.phase === 'shop') {
      if (!run.bought) cards.filter(c => c.cost <= run.coins).forEach((card, i) => {
        list.push({
          id: i ? 'purchase-' + card.id : 'purchase',
          label: `Buy ${card.name} · ${card.cost} coins`,
          apply() {
            run.coins -= card.cost;
            run.bought = true;
            run.pile.unshift(card.id);
          },
        });
      });
      list.push({
        id: 'next-round', label: 'Next round', apply() {
          run.round++;
          run.score = 0;
          run.bought = false;
          run.phase = 'draw';
        },
      });
    }
    if (run.phase === 'won' || run.phase === 'lost') {
      list.push({ id: 'restart', label: 'New deck', apply() { run = fresh(); } });
    }
    return list;
  }

  function load(json: string) {
    const data = JSON.parse(json);
    const s: Run = data?.run;
    if (data?.version !== 1 || !s || !['draw', 'play', 'shop', 'won', 'lost'].includes(s.phase)
      || !count(s.round, 1) || s.round > encounters.length || !count(s.lives) || s.lives > lives
      || (s.phase === 'lost') !== (s.lives === 0) || (s.phase === 'shop' && s.round === encounters.length)
      || (s.phase === 'won' && s.round !== encounters.length)
      || !count(s.score) || !count(s.coins) || typeof s.bought !== 'boolean'
      || !validIds(s.pile) || !validIds(s.discard) || !validIds(s.hand)
      || s.hand.length > handSize || (s.phase !== 'play' && s.hand.length > 0)
      || s.pile.length + s.discard.length + s.hand.length < deck.length) throw new RangeError('Invalid deckbuilder save');
    run = s;
  }
  return {
    title: 'Deckbuilder', state,
    actions: () => choices().map(({ id, label }) => ({ id, label })),
    act(id: string) {
      const action = choices().find(choice => choice.id === id);
      if (!action) throw new RangeError('Unavailable deckbuilder action ' + id);
      action.apply();
    },
    save: () => JSON.stringify({ version: 1, run }), load,
  };
}
