import { X } from 'lucide-react';
import { useEffect, type FormEvent, type ReactNode } from 'react';

export function Dialog(props: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  children: ReactNode;
  /** For a dialog whose changes are saved as they are made. */
  noCancel?: boolean;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.onSubmit();
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <form className={`dialog ${props.wide ? 'dialog--wide' : ''}`} onSubmit={submit} role="dialog" aria-label={props.title}>
        <div className="dialog__head">
          {props.title}
          <button type="button" className="btn btn--ghost btn--icon" onClick={props.onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="dialog__body">
          {props.error && <div className="form-error">{props.error}</div>}
          {props.children}
        </div>
        <div className="dialog__foot">
          {!props.noCancel && (
            <button type="button" className="btn" onClick={props.onClose}>
              Cancel
            </button>
          )}
          <button type="submit" className="btn btn--primary" disabled={props.busy}>
            {props.submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
