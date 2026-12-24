import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { Avatar } from './bits';
import { personOption, Picker, type Option } from './Picker';

/** Looks like a menu and searches people by name: a workspace may have thousands. */
export function PersonMenu(props: {
  label: string;
  /** What is chosen now, as the button shows it. */
  children: ReactNode;
  /** Offered before the people. */
  pinned: Option[];
  queryKey: unknown[];
  find: (q: string) => Promise<Option[]>;
  taken?: (option: Option) => string | null;
  onPick: (option: Option) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <span
      ref={box}
      className="person-menu"
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <button
        ref={button}
        type="button"
        className="select select--inline person-menu__button"
        aria-label={props.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {props.children}
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="person-menu__pop" role="dialog" aria-label={props.label}>
          <Picker
            label={`${props.label}: find a person`}
            placeholder="Find a person"
            autoFocus
            queryKey={props.queryKey}
            find={props.find}
            pinned={props.pinned}
            taken={props.taken ?? (() => null)}
            onPick={(o) => {
              props.onPick(o);
              close();
            }}
          />
        </div>
      )}
    </span>
  );
}

const NOBODY: Option = { kind: 'choice', id: '', name: 'Unassigned' };

/** Who follows a task, among who sees it. */
export function AssigneeField(props: {
  where: { project: string } | { task: string };
  value: { id: string; name: string } | null;
  /** Said next to the name. */
  note?: string;
  onChange: (person: { id: string; name: string } | null) => void;
}) {
  const { where, value } = props;
  const me = useQuery({ queryKey: ['me'], queryFn: api.me }).data?.user;
  return (
    <PersonMenu
      label="Assignee"
      pinned={[...(value ? [NOBODY] : []), ...(me && me.userId !== value?.id ? [{ kind: 'user' as const, id: me.userId, name: me.name, detail: 'you' }] : [])]}
      queryKey={['assignee', where]}
      find={async (q) => (await api.findPeople({ q, ...where })).map(personOption)}
      taken={(o) => (o.id === value?.id ? 'assigned' : null)}
      onPick={(o) => props.onChange(o.kind === 'user' ? { id: o.id, name: o.name } : null)}
    >
      {value ? (
        <>
          <Avatar name={value.name} />
          <span className="person-menu__name">{value.name}</span>
          {props.note && <span className="faint">{props.note}</span>}
        </>
      ) : (
        <span className="faint">Unassigned</span>
      )}
    </PersonMenu>
  );
}
