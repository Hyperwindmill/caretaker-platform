import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { api, type Milestone } from '../api';
import { MILESTONE_COLORS, milestonePercent, milestoneState, milestoneTiming, shortDay } from '../format';
import { Dialog } from './Dialog';

const color = (m: Milestone) => MILESTONE_COLORS[milestoneState(m)];

const summary = (m: Milestone) =>
  `${m.name}: ${milestonePercent(m)}% (${m.done} of ${m.total} tasks done), due ${shortDay(m.dueDate)}. ${milestoneTiming(m)}.`;

/** How much is done, in the colour of how close the date is. */
function MilestoneBar({ milestone: m }: { milestone: Milestone }) {
  const percent = milestonePercent(m);
  return (
    <span className="progress milestone__progress">
      <span className="progress__bar">
        <span className="progress__fill" style={{ width: `${percent}%`, display: 'block', background: color(m) }} />
      </span>
      <span className="progress__text">{percent}%</span>
    </span>
  );
}

/** When it is due and how far that is: the words carry the colour, for who does not tell colours apart. */
function MilestoneDue({ milestone: m }: { milestone: Milestone }) {
  return (
    <span className="milestone__due">
      {shortDay(m.dueDate)} · <span style={{ color: color(m) }}>{milestoneTiming(m)}</span>
    </span>
  );
}

/** A task's milestone in the task list. */
export function MilestoneChip({ milestone: m }: { milestone: Milestone }) {
  return (
    <span className="milestone-chip" title={summary(m)}>
      <Flag size={12} color={color(m)} />
      <span className="milestone-chip__name">{m.name}</span>
      <span className="faint">{milestonePercent(m)}%</span>
    </span>
  );
}

/** A project's milestones above its tasks: choosing one shows only its tasks. */
export function MilestoneStrip(props: {
  projectSlug: string;
  /** An archived project takes no new milestones. */
  archived?: boolean;
  milestones: Milestone[];
  selected?: string;
  onSelect: (id: string | undefined) => void;
}) {
  const [editing, setEditing] = useState<Milestone | null>(null);
  const [withClosed, setWithClosed] = useState(false);
  const closed = props.milestones.filter((m) => m.closedAt).length;
  const shown = props.milestones.filter((m) => withClosed || !m.closedAt || m.id === props.selected);
  return (
    <div className="milestones" role="group" aria-label="Milestones">
      <div className="milestones__list">
        {shown.map((m) => {
          const on = m.id === props.selected;
          return (
            <div key={m.id} className={on ? 'milestone milestone--on' : 'milestone'} style={{ borderLeftColor: color(m) }}>
              <button
                type="button"
                className="milestone__select"
                aria-pressed={on}
                title={`${summary(m)}${m.description ? `\n${m.description}` : ''}`}
                onClick={() => props.onSelect(on ? undefined : m.id)}
              >
                <span className="milestone__name">{m.name}</span>
                <MilestoneBar milestone={m} />
                <span className="milestone__foot">
                  <MilestoneDue milestone={m} />
                  <span className="faint">
                    {m.done}/{m.total}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--icon milestone__edit"
                aria-label={`Edit ${m.name}`}
                onClick={() => setEditing(m)}
              >
                <Pencil size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="milestones__actions">
        {!props.archived && <NewMilestoneButton projectSlug={props.projectSlug} />}
        {closed > 0 && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setWithClosed(!withClosed)}>
            {withClosed ? 'Hide closed' : `Show closed (${closed})`}
          </button>
        )}
      </div>
      {editing && (
        <MilestoneDialog
          projectSlug={props.projectSlug}
          milestone={editing}
          onClose={() => setEditing(null)}
          onDeleted={() => editing.id === props.selected && props.onSelect(undefined)}
        />
      )}
    </div>
  );
}

export function NewMilestoneButton({ projectSlug }: { projectSlug: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(true)}>
        <Plus size={12} /> New milestone
      </button>
      {open && <MilestoneDialog projectSlug={projectSlug} onClose={() => setOpen(false)} />}
    </>
  );
}

function MilestoneDialog(props: {
  projectSlug: string;
  /** Left out: a new one. */
  milestone?: Milestone;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { milestone: m } = props;
  const [name, setName] = useState(m?.name ?? '');
  const [dueDate, setDueDate] = useState(m?.dueDate ?? '');
  const [description, setDescription] = useState(m?.description ?? '');
  const [deleting, setDeleting] = useState(false);
  const qc = useQueryClient();
  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => {
      // Tasks carry their milestone's name.
      for (const queryKey of [['milestones'], ['tasks'], ['task']]) void qc.invalidateQueries({ queryKey });
      props.onClose();
    },
  });
  const save = () =>
    change.mutate(() =>
      m
        ? api.updateMilestone(m.id, { name, dueDate, description })
        : api.createMilestone(props.projectSlug, { name, dueDate, description: description || undefined }),
    );

  return (
    <Dialog
      title={m ? 'Edit milestone' : 'New milestone'}
      onClose={props.onClose}
      onSubmit={save}
      submitLabel={m ? 'Save' : 'Create milestone'}
      busy={change.isPending}
      error={change.error?.message}
    >
      <div className="row-2">
        <label className="field">
          <span className="field__label">Name</span>
          <input className="input" autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">Due date</span>
          <input className="input" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span className="field__label">Description</span>
        <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      {m && (
        <div className="milestone__manage">
          {deleting ? (
            <>
              <span className="muted">Its {m.total === 1 ? 'task stays' : 'tasks stay'}, without a milestone.</span>
              <button type="button" className="btn btn--sm" onClick={() => setDeleting(false)}>
                Keep it
              </button>
              <button
                type="button"
                className="btn btn--sm btn--danger"
                disabled={change.isPending}
                onClick={() => change.mutate(() => api.deleteMilestone(m.id), { onSuccess: props.onDeleted })}
              >
                Delete milestone
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn--sm"
                disabled={change.isPending}
                title={m.closedAt ? 'It takes tasks again' : 'It takes no more tasks; the ones it has stay in it'}
                onClick={() => change.mutate(() => api.updateMilestone(m.id, { closed: !m.closedAt }))}
              >
                {m.closedAt ? 'Reopen' : 'Close milestone'}
              </button>
              <button type="button" className="btn btn--sm btn--danger" onClick={() => setDeleting(true)}>
                Delete…
              </button>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** A task's milestone among its project's open ones, with how it stands. */
export function MilestoneField(props: { projectSlug: string; value: string | null; onChange: (id: string | null) => void }) {
  const { projectSlug, value } = props;
  const milestones = useQuery({
    queryKey: ['milestones', projectSlug],
    queryFn: () => api.milestones(projectSlug),
    enabled: !!projectSlug,
  });
  const current = milestones.data?.find((m) => m.id === value);
  return (
    <>
      <select
        className="select select--inline"
        aria-label="Milestone"
        value={current?.id ?? ''}
        disabled={!milestones.data}
        onChange={(e) => props.onChange(e.target.value || null)}
      >
        <option value="">None</option>
        {milestones.data
          ?.filter((m) => !m.closedAt || m.id === value)
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
      </select>
      {current && (
        <span className="milestone__standing">
          <MilestoneBar milestone={current} />
          <MilestoneDue milestone={current} />
        </span>
      )}
    </>
  );
}

/** The next open milestone on a project's card, and how many follow. */
export function MilestoneSummary({ milestones }: { milestones: Milestone[] }) {
  // One with everything done waits only to be closed: the next is the first with work left.
  const next = milestones.find((m) => milestoneState(m) !== 'complete') ?? milestones[0];
  if (!next) return null;
  return (
    <div className="card__milestone">
      <span className="milestone-chip" title={summary(next)}>
        <Flag size={12} color={color(next)} />
        <span className="milestone-chip__name">{next.name}</span>
        {milestones.length > 1 && <span className="faint">+{milestones.length - 1}</span>}
      </span>
      <MilestoneBar milestone={next} />
      <MilestoneDue milestone={next} />
    </div>
  );
}
