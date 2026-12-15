import { describe, expect, it } from 'vitest';
import { Voyage, nodes, restore } from '../lib/benchmark/voyage/rules.ts';

describe('潮逆 · 一局',()=>{
  it('carries wounds and a selected rune, rejects skipped islands and duplicate payment',()=>{
    const v=new Voyage(41021);
    expect(v.enter(4)).toBe(false);
    expect(v.enter(1)).toBe(true);
    v.wound();
    v.clear();
    expect(v.page).toBe('loot');
    expect(v.path).toEqual([1]);
    const options=v.stock();
    expect(new Set(options).size).toBe(3);
    expect(v.take(0)).toBe(true);
    expect(v.take(0)).toBe(false);
    expect(v.hp).toBe(5);
    expect(v.items).toEqual([0]);
    expect(v.enter(3)).toBe(true);
    expect(v.rest('heal')).toBe(true);
    expect(v.rest('heal')).toBe(false);
    expect(v.hp).toBe(6);
    expect(v.enter(5)).toBe(true);
    const shelf=v.stock();
    const item=shelf[0]!;
    const before=v.cash;
    expect(v.buy(item)).toBe(true);
    expect(v.stock()).toEqual(shelf);
    expect(restore(JSON.stringify(v))!.stock()).toEqual(shelf);
    expect(v.buy(item)).toBe(false);
    expect(v.cash).toBeLessThan(before);
    expect(v.buy(99)).toBe(false);
    v.leave();
    expect(v.enter(6)).toBe(true);
    expect(v.items).toContain(item);
    expect(v.attack().power).toBeGreaterThan(1);
    v.clear();
    expect(v.page).toBe('won');
    expect(v.path).toHaveLength(4);
    expect(v.enter(0)).toBe(false);
  });
  it('replays a frozen offer after resume, keeps risk decisions and closes a failed voyage',()=>{
    const v=new Voyage(41021);
    v.enter(0);v.clear();
    const r=restore(JSON.stringify(v))!;
    expect(r.stock()).toEqual(v.stock());
    expect(r.reroll()).toBe(true);
    expect(r.stock()).not.toEqual(v.stock());
    expect(r.reroll()).toBe(false);
    r.take(r.stock()[0]!);
    r.enter(2);
    for (let i=0;i<10;i++) r.wound();
    expect(r.page).toBe('lost');
    r.clear();
    expect(r.path).toEqual([0,2]);
    expect(restore(JSON.stringify(r))).toBeNull();
    expect(restore('{"page":"loot"}')).toBeNull();
    expect(restore('{')).toBeNull();
    expect(restore(JSON.stringify({...v,path:[6]}))).toBeNull();
    expect(new Voyage(41022).items).toEqual([]);
  });
  it('offers a compatible choice at every junction and skips owned relics',()=>{
    for(const first of [0,1]) for(const second of [2,3]) for(const third of [4,5]) {
      const v=new Voyage(41021);
      for(const n of [first,second,third,6]){
        expect(v.enter(n)).toBe(true);
        if(n===3) v.rest('grow');
        else if(n===5) v.leave();
        else {
          v.clear();
          if(n!==6) {
            const options=v.stock();
            expect(options).toHaveLength(3);
            expect(options.every(id=>!v.items.includes(id))).toBe(true);
            v.take(options[0]!);
          }
        }
      }
      expect(v.page).toBe('won');
      expect(v.path.map(i=>nodes[i]!.name)).toHaveLength(4);
    }
  });
  it('triggers linked effects only in their combat conditions',()=>{
    const v=new Voyage(41021);
    v.items=[0,1,2,3,5,7,8];
    v.enter(1);
    expect(v.attack().count).toBe(2);
    const hp=v.hp;
    v.wound();
    expect(v.hp).toBe(hp);
    expect(v.shields).toBe(0);
    v.wound();expect(v.hp).toBe(hp-1);
    const first=v.attack();
    expect(v.attack().lightning).toBe(true);
    expect(first.power).toBe(2);
    expect(v.dashMs).toBeLessThan(900);
    v.clear();expect(v.hp).toBe(hp);
  });
});
