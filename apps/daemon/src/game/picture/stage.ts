import { blur, carry, clamp, delta, density, expand, fade, maskOf, mix, pixels, type Mask, type Rgb } from './raster.js';

/** An edit drifts slowly in tone. Measured where both show the same scenery, and taken out everywhere. */
export function retone(source: Rgb, plate: Rgb, good: Mask, u: number): Rgb {
  const weight = density(good, 52 * u), apart: Rgb = { ...source, data: source.data.map((value, i) => good.data[Math.floor(i / 3)] ? value - plate.data[i]! : 0) };
  // In the middle of a large gap nothing near is known. The tone goes on there from around it.
  const off = blur(apart, 52 * u), far = carry(apart, good, u);
  // More than this is no drift of tone but light or shade that belongs to something.
  const correction = blur({ ...off, data: off.data.map((value, i) => {
    const held = weight.data[Math.floor(i / 3)]!, near = fade(held / 0.24);
    return clamp((held ? value / held * near : 0) + far.data[i]! * (1 - near), -22, 22);
  }) }, 10 * u);
  return { ...plate, data: plate.data.map((value, i) => clamp(value + correction.data[i]!, 0, 255)) };
}

/**
 * The empty stage. What nobody listed is the original's: the edit serves only where something was
 * taken away, and its slow drift in tone is measured on the scenery that stayed.
 */
export function emptyStage(source: Rgb, plate: Rgb, removed: Mask, u: number, lit: Mask): Rgb {
  const broad = delta(blur(source, 14 * u), blur(plate, 14 * u)), near = expand(removed, pixels(27 * u));
  const toned = retone(source, plate, maskOf(source, i => !near.data[i] && broad.data[i]! < (lit.data[i] ? 24 : 60)), u);
  // Shadows and light spill reach a little further than the thing itself.
  const apart = delta(blur(source, 9 * u), blur(toned, 9 * u)), disagree = maskOf(source, i => apart.data[i]! > (lit.data[i] ? 14 : 28));
  const around = expand(removed, pixels(45 * u)), glow = expand(maskOf(source, i => disagree.data[i] && lit.data[i]), pixels(20 * u)), rim = expand(removed, pixels(26 * u));
  const unsafe = expand(maskOf(source, i => rim.data[i] || (disagree.data[i] && around.data[i]) || glow.data[i]), pixels(6 * u));
  const safe = density(maskOf(source, i => !unsafe.data[i]), 16 * u);
  return mix(toned, source, i => unsafe.data[i] ? 0 : fade((safe.data[i]! - 0.5) / 0.45));
}
