// SPDX-License-Identifier: Apache-2.0
import type Phaser from 'phaser';

/**
 * Puts the middle of the letters where the text stands. `setOrigin(0.5)` puts the middle of the line there, and most fonts keep more room
 * on one side of their letters than on the other: words on a painted button then sit visibly too high or too low.
 *
 *   const go = onLetters(this.add.text(button.x, button.y, 'Start', { fontFamily, fontSize: '48px' }).setOrigin(0.5));
 */
export function onLetters(text: Phaser.GameObjects.Text): Phaser.GameObjects.Text {
  return text.setOrigin(text.originX, 0.5 + lettersBelow(text) / text.height);
}

/** How far the middle of the letters lies below the middle of the lines, in the text's own pixels. Negative when it lies above. */
export function lettersBelow(text: Phaser.GameObjects.Text): number {
  const { style, context } = text, { top = 0, bottom = 0 } = text.padding;
  style.syncFont(text.canvas, context);
  // Chinese, Japanese and Korean letters reach below the line that digits and capitals stand on.
  const line = style.getTextMetrics(), letter = context.measureText(/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/u.test(text.text) ? '国' : 'H');
  return (top - bottom + line.ascent - line.descent - letter.actualBoundingBoxAscent + letter.actualBoundingBoxDescent) / 2;
}
