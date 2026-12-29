import Phaser from 'phaser';
import source from './visuals.json?raw';

type Box = [number, number, number, number];
interface Piece {
  id: string;
  bounds: Box;
  kind?: 'button';
  fit: 'contain' | 'cover' | 'exact' | 'nine';
  slice?: Box;
  states: Record<string, string>;
  frames?: number;
  idle?: number;
  fps?: number;
}
type Surface = Phaser.GameObjects.Image | Phaser.GameObjects.Sprite;
const inventory: { width: number; height: number; screens: { id: string; target: string; components: Piece[] }[] } = JSON.parse(source.replace(/^\uFEFF/u, ''));

function pieces(screen: string) {
  const spec = inventory.screens.find(s => s.id === screen);
  if (!spec) throw new Error('No inventory for ' + screen);
  return spec.components;
}

// `pixo game verify` tells by these names that the kit drew a part and measured it.
const texture = (screen: string, id: string, state: string) => 'visual/' + screen + '/' + id + '/' + state;

/** Call in Scene.preload. Each state is an image under public/, or a horizontal strip. */
export function preloadVisuals(scene: Phaser.Scene, screen: string) {
  for (const p of pieces(screen)) for (const [state, file] of Object.entries(p.states)) {
    const key = texture(screen, p.id, state);
    if (!scene.textures.exists(key)) scene.load.image(key, file);
  }
}

/** Coordinates are top-left design pixels. Text stays live and is measured after layout. */
export function mountVisuals(scene: Phaser.Scene, screen: string) {
  const specs = new Map(pieces(screen).map(p => [p.id, p]));
  const objects = new Map<string, Surface>();
  const problems = new Set<string>();
  const checks = new Set<() => string | undefined>();
  if (scene.scale.width !== inventory.width || scene.scale.height !== inventory.height) problems.add('Canvas and design size differ');
  function spec(id: string) {
    const item = specs.get(id);
    if (!item) throw new Error('Unknown component ' + id);
    return item;
  }
  // Phaser's native NineSlice is WebGL-only. Bake once per state at design
  // resolution so Canvas and WebGL can share the same images and hit areas.
  function skin(item: Piece, state: string) {
    const key = texture(screen, item.id, state);
    if (!scene.textures.exists(key)) { problems.add(item.id + ': missing ' + state + ' skin'); return key; }
    if (item.fit !== 'nine') return key;
    const baked = key + '/sliced';
    if (scene.textures.exists(baked)) return baked;
    const [, , w, h] = item.bounds;
    const [l,t,r,b] = item.slice ?? [0,0,0,0];
    const image = scene.textures.get(key).getSourceImage();
    if (!(image instanceof HTMLImageElement || image instanceof HTMLCanvasElement)) throw new Error('Expected an image skin for ' + item.id);
    if (!item.slice || l+r >= Math.min(image.width,w) || t+b >= Math.min(image.height,h)) {
      problems.add(item.id + ': invalid margins');
      return key;
    }
    const canvas = scene.textures.createCanvas(baked, w, h);
    if (!canvas) throw new Error('Could not draw ' + item.id);
    const sx = [0,l,image.width-r,image.width], sy = [0,t,image.height-b,image.height];
    const dx = [0,l,w-r,w], dy = [0,t,h-b,h];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      if (sx[i+1] === sx[i] || sy[j+1] === sy[j]) continue;
      canvas.context.drawImage(image, sx[i], sy[j], sx[i+1]-sx[i], sy[j+1]-sy[j],
        dx[i], dy[j], dx[i+1]-dx[i], dy[j+1]-dy[j]);
    }
    canvas.refresh();
    return baked;
  }
  function draw(id: string, state = 'normal') {
    const item = spec(id);
    const [x, y, w, h] = item.bounds;
    const key = skin(item, state);
    const cx = x + w / 2, cy = y + h / 2;
    let surface: Surface;
    if (item.fit === 'nine') {
      surface = scene.add.image(cx, cy, key);
    } else {
      const atlas = scene.textures.get(key);
      const image = atlas.getSourceImage();
      const count = item.frames ?? 1;
      const fw = image.width / count, fh = image.height;
      if (count > 1 && scene.textures.exists(key)) {
        for (let i = 0; i < count; i++) if (!atlas.has(String(i))) atlas.add(String(i), 0, i * fw, 0, fw, fh);
        const sprite = scene.add.sprite(cx, cy, key, '0');
        if (item.idle) {
          if (!scene.anims.exists(key)) scene.anims.create({ key, repeat: -1, frameRate: item.fps ?? 6,
            frames: Array.from({ length: item.idle }, (_, i) => ({ key, frame: String(i) })) });
          sprite.play(key);
        }
        surface = sprite;
      } else surface = scene.add.image(cx, cy, key);
      const ratio = item.fit === 'cover' ? Math.max(w / fw, h / fh) : Math.min(w / fw, h / fh);
      if (item.fit === 'exact') surface.setDisplaySize(w, h);
      else surface.setScale(ratio);
      if (item.fit === 'cover') surface.setCrop((fw - w / ratio) / 2, (fh - h / ratio) / 2, w / ratio, h / ratio);
    }
    objects.get(id)?.destroy();
    objects.set(id, surface);
    return surface;
  }
  function label(id: string, value: string, style: Phaser.Types.GameObjects.Text.TextStyle = {}, inset = 8) {
    const [x,y,w,h] = spec(id).bounds;
    const text = scene.add.text(x + w/2, y + h/2, value, { fontSize: '20px', align: 'center', ...style }).setOrigin(0.5).setResolution(2);
    const check = () => {
      if (!text.active || !text.visible) return;
      const b = text.getBounds();
      if (b.left < x+inset || b.right > x+w-inset || b.top < y || b.bottom > y+h) return id + ': text overflow';
      if (parseFloat(String(text.style.fontSize)) * Math.abs(text.scaleY) < 16) return id + ': text below 16px';
    };
    checks.add(check);
    text.once('destroy', () => checks.delete(check));
    return text;
  }
  function bar(id: string, fraction: number) {
    const back = draw(id);
    const fill = scene.add.image(back.x, back.y, skin(spec(id), 'fill')).setDisplaySize(back.displayWidth, back.displayHeight);
    back.once('destroy', () => fill.destroy());
    const setValue = (value: number) => {
      const amount = Phaser.Math.Clamp(value, 0, 1);
      fill.setVisible(amount > 0).setCrop(0, 0, fill.width * amount, fill.height);
    };
    setValue(fraction);
    return { back, fill, setValue };
  }
  function button(id: string, action: () => void) {
    const body = draw(id).setInteractive({ useHandCursor: true });
    let enabled = true, pressed = false;
    const show = (name: string) => {
      const key = skin(spec(id), name);
      if (scene.textures.exists(key)) body.setTexture(key);
    };
    // It grows about its own centre, which keeps it on its design anchor.
    const rest = { x: body.scaleX, y: body.scaleY };
    const grow = (size: number, duration: number) => {
      scene.tweens.killTweensOf(body);
      scene.tweens.add({ targets: body, scaleX: rest.x * size, scaleY: rest.y * size, duration, ease: size > 1 ? 'Back.easeOut' : 'Sine.easeOut' });
    };
    body.on('pointerover', () => { if (enabled) { show('hover'); grow(1.05, 130); } });
    body.on('pointerout', () => { pressed = false; grow(1, 100); if (enabled) show('normal'); });
    body.on('pointerdown', () => { if (enabled) { pressed = true; show('pressed'); grow(0.96, 60); } });
    body.on('pointerup', () => {
      if (!enabled || !pressed) return;
      pressed = false;
      show('hover');
      grow(1.05, 130);
      action();
    });
    return { body, setEnabled(value: boolean) {
      enabled = value; pressed = false;
      show(value ? 'normal' : 'disabled');
      if (value) body.setInteractive(); else body.disableInteractive();
    } };
  }
  const host = window as Window & { openpixoVisuals?: () => unknown; openpixoFirstInput?: unknown };
  const inspect = () => {
    const visible: string[] = [];
    const issues = [...problems];
    for (const [id, object] of objects) {
      if (!object.active || !object.visible || object.alpha <= 0 || !object.displayWidth || !object.displayHeight) continue;
      const [x,y,w,h] = spec(id).bounds;
      if (Math.abs(object.x - x - w/2) > 2 || Math.abs(object.y - y - h/2) > 2) issues.push(id + ': moved outside its design anchor');
      if (Math.abs(Math.abs(object.scaleX / object.scaleY) - 1) > 0.02) issues.push(id + ': distorted art');
      visible.push(id);
    }
    for (const check of checks) { const issue = check(); if (issue) issues.push(issue); }
    return { screen, visible, issues: issues.slice(0, 20) };
  };
  host.openpixoVisuals = inspect;
  // Record the screen at input time, before a card, HUD or entire scene changes.
  const remember = (event: Event) => {
    if (event.isTrusted && host.openpixoVisuals === inspect) host.openpixoFirstInput ??= inspect();
  };
  window.addEventListener('keydown', remember, true);
  window.addEventListener('pointerdown', remember, true);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    window.removeEventListener('keydown', remember, true);
    window.removeEventListener('pointerdown', remember, true);
    if (host.openpixoVisuals === inspect) delete host.openpixoVisuals;
  });
  return { draw, button, bar, label, inspect };
}
