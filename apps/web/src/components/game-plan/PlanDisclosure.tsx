import { useId, useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import styles from './GamePlan.module.css';

/** One quiet line that opens to the text behind it. The text mounts on first open. */
export function PlanDisclosure({ label, children, testId }: { label: ReactNode; children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        className={styles.disclosure}
        aria-expanded={open}
        aria-controls={id}
        data-testid={testId}
        onClick={() => { setMounted(true); setOpen(!open); }}
      >
        <Icon name="chevron-right" size={14} className={styles.chevron} />
        <span>{label}</span>
      </button>
      <PlanCollapse id={id} open={open}>{mounted ? <div className={styles.disclosed}>{children}</div> : null}</PlanCollapse>
    </>
  );
}

/** The app's height animation. What is closed is out of reach of the keyboard and of screen readers. */
export function PlanCollapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      ref={(element) => { element?.toggleAttribute('inert', !open); }}
      className={`accordion-collapsible${open ? ' open' : ''}`}
      aria-hidden={!open}
    >
      <div className="accordion-collapsible-inner">{children}</div>
    </div>
  );
}
