import { MarkdownEditor } from './MarkdownEditor';

/**
 * Title and objective as they are written, on a new task and when editing
 * one: the same place and look as the task page shows them.
 */
export function TaskTextFields(props: {
  title: string;
  objective: string;
  onTitle: (title: string) => void;
  onObjective: (objective: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  autoFocus?: 'title' | 'objective';
}) {
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === 'Escape' && props.onCancel) props.onCancel();
      }}
    >
      <input
        className="task-detail__title task-detail__title-input"
        value={props.title}
        placeholder="Task title"
        autoFocus={props.autoFocus === 'title'}
        onChange={(e) => props.onTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) props.onSubmit();
          }
        }}
      />
      <section className="task-detail__section">
        <span className="section-label">Objective</span>
        <MarkdownEditor
          value={props.objective}
          onChange={props.onObjective}
          onSubmit={props.onSubmit}
          autoFocus={props.autoFocus === 'objective'}
          placeholder="What done looks like: context, constraints, acceptance criteria."
        />
      </section>
    </div>
  );
}
