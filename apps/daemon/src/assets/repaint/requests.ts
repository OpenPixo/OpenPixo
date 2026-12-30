/** What the image model is asked for each sheet. */
export interface RepaintWish { /** Such as "the cape". */ part: string; /** Such as "deep red wool, same folds and patches". */ as: string; /** The part gets another shape or pattern, not only another colour. */ redraw: boolean }

export function repaintPrompt({ part, as, redraw }: RepaintWish, figures: number): string {
  return `Edit image 1. It shows ${figures === 1 ? 'one picture' : `${figures} pictures`} of a game${figures === 1 ? '' : ', side by side'} on a plain background. `
    + `Change one thing${figures === 1 ? '' : ', the same way in every picture that shows it'}: ${part} becomes ${as}. `
    + (redraw ? 'It is drawn anew in the same style, light and outline as the rest of the picture and sits exactly where the old one was, turned and lit the same way. What the old one hid and the new one does not is drawn as well. '
      : 'Only its colour and material change. Its outline, folds, tears, seams, patterns, lines, light and shadow stay as they are drawn. ')
    + `Everything else keeps its own colour and drawing exactly, also what looks like it or touches it, and so does the plain background. ${figures === 1 ? '' : 'Where it cannot be seen, change nothing. '}`
    + 'Same framing, size and positions as image 1, pixel for pixel.';
}
