import type { GameDrawingFault } from '@openpixo/contracts';
import { useT } from '../../i18n';

/** What was measured as wrong on a screenshot of the game. Nothing when it could not be measured or nothing was found. */
export function DrawingFaults({ faults }: { faults?: GameDrawingFault[] }) {
  const t = useT();
  return faults?.length ? <div data-testid="game-verify-drawing">
    <p>{t('gameVerify.drawing')}</p>
    {/* One picture pulled to two sizes reads the same here. */}
    <ul>{[...new Set(faults.map(fault => drawingFaultText(t, fault)))].map(text => <li key={text}>{text}</li>)}</ul>
  </div> : null;
}

/** One thing measured on the screenshot, in the user's language. */
function drawingFaultText(t: ReturnType<typeof useT>, fault: GameDrawingFault): string {
  const { name } = fault;
  switch (fault.kind) {
    case 'enlarged': return t('gameVerify.drawing.enlarged', { name, times: Math.max(...fault.scale).toFixed(1) });
    case 'stretched': return t('gameVerify.drawing.stretched', { name });
    case 'small-text': return t('gameVerify.drawing.smallText', { name, size: fault.size, least: fault.least });
    case 'font': return t('gameVerify.drawing.font', { name, font: fault.font });
    case 'missing-picture': return t('gameVerify.drawing.missingPicture');
    case 'too-sharp': return t('gameVerify.drawing.tooSharp', { name });
    case 'too-soft': return t('gameVerify.drawing.tooSoft', { name });
    case 'size': return t(fault.shown[0] < fault.wanted[0] ? 'gameVerify.drawing.smaller' : 'gameVerify.drawing.larger',
      { name, percent: Math.round(Math.abs(fault.shown[0] / Math.max(1, fault.wanted[0]) - 1) * 100) });
    case 'colour': return t('gameVerify.drawing.colour', { name, shown: fault.shown, wanted: fault.wanted });
    case 'missing-part': return t('gameVerify.drawing.missingPart', { name });
  }
}
