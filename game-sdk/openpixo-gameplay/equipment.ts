/** Each instance occupies one named slot and contributes additive modifiers. */
export interface EquipmentItem {
  readonly id: string;
  readonly slot: string;
  readonly setId?: string;
  readonly bonuses: Readonly<Record<string, number>>;
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Expected a finite stat or bonus');
  return value;
}

/** Replace an occupied slot, or move an existing item without counting it twice. */
export function equip(items: readonly EquipmentItem[], item: EquipmentItem): EquipmentItem[] {
  if (!item.slot.trim() || !item.id.trim()) throw new RangeError('Expected a slot and item id');
  const bonuses = { ...item.bonuses };
  for (const value of Object.values(bonuses)) finite(value);
  const kept = items.filter(other => other.slot !== item.slot && other.id !== item.id);
  return [...kept, { ...item, bonuses }];
}

export function unequip(items: readonly EquipmentItem[], slot: string): EquipmentItem[] {
  return items.filter(item => item.slot !== slot);
}

export interface SetBonus {
  readonly setId: string;
  readonly pieces: number;
  readonly bonuses: Readonly<Record<string, number>>;
}

/** Recompute from the base value so unequipping a piece also removes its set bonuses. */
export function statValue(base: number, stat: string, items: readonly EquipmentItem[], sets: readonly SetBonus[] = []): number {
  let value = finite(base);
  for (const { bonuses } of items) {
    if (Object.hasOwn(bonuses, stat)) value = finite(value + finite(bonuses[stat]!));
  }
  for (const { setId, pieces, bonuses } of sets) {
    if (!setId.trim() || !Number.isSafeInteger(pieces) || pieces < 1) throw new RangeError('Invalid equipment set');
    const equipped = new Set(items.filter(item => item.setId === setId).map(item => item.slot));
    if (equipped.size >= pieces && Object.hasOwn(bonuses, stat)) value = finite(value + finite(bonuses[stat]!));
  }
  return value;
}
