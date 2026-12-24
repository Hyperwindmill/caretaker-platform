import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, X } from 'lucide-react';
import { useState } from 'react';
import { api, type Quote } from '../api';
import { QuoteBlock } from './bits';
import { MarkdownEditor } from './MarkdownEditor';

/** Writes a comment on a task: on its page, and as a reply in the inbox. */
export function Composer(props: {
  taskKey: string;
  /** The message it answers. */
  quote?: Quote | null;
  /** Given when the quote can be taken off. */
  onClearQuote?: () => void;
  focusKey?: unknown;
  placeholder?: string;
  submitLabel?: string;
  onCancel?: () => void;
  /** `resumed`: the task was resumed too. */
  onSent?: (resumed: boolean) => void;
  /** Offers to resume the task on its executor right after the comment. */
  resume?: boolean;
  /** Said next to the button, instead of the keys that send. */
  hint?: string;
}) {
  const { taskKey, quote } = props;
  const qc = useQueryClient();
  const people = useQuery({ queryKey: ['people', { task: taskKey }], queryFn: () => api.people({ task: taskKey }) });
  const [text, setText] = useState('');
  const [sent, setSent] = useState(0);
  const send = useMutation({
    mutationFn: async (_: { resume: boolean }) => {
      await api.comment(taskKey, text, quote?.n);
    },
    onSuccess: async (_data, { resume }) => {
      setText('');
      setSent((n) => n + 1);
      void qc.invalidateQueries({ queryKey: ['messages', taskKey] });
      if (resume) await resumeTask.mutateAsync();
      props.onSent?.(resume);
    },
  });
  // Apart from the comment: if it fails, the comment is not sent again.
  const resumeTask = useMutation({
    mutationFn: () => api.activate(taskKey),
    onSuccess: () => {
      for (const queryKey of [['task', taskKey], ['tasks'], ['inbox']]) void qc.invalidateQueries({ queryKey });
    },
  });
  const busy = send.isPending || resumeTask.isPending;
  const submit = (resume = false) => {
    if (text.trim() && !busy) send.mutate({ resume });
  };
  const error = send.error ?? resumeTask.error;
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {error && <div className="form-error">{error.message}</div>}
      {quote && (
        <div className="composer__quote">
          <QuoteBlock quote={quote} />
          {props.onClearQuote && (
            <button type="button" className="btn btn--ghost btn--icon" aria-label="Remove the quote" onClick={props.onClearQuote}>
              <X size={14} />
            </button>
          )}
        </div>
      )}
      <MarkdownEditor
        compact
        value={text}
        onChange={setText}
        onSubmit={() => submit()}
        resetKey={sent}
        focusKey={props.focusKey}
        people={people.data}
        placeholder={props.placeholder ?? "Add a comment. @ mentions a person. Agents read the owner's comments as instructions."}
      />
      <div className="composer__actions">
        <span className="faint" style={{ marginRight: 'auto', fontSize: 11 }}>
          {props.hint ?? 'Ctrl+Enter to send'}
        </span>
        {props.onCancel && (
          <button type="button" className="btn btn--ghost" onClick={props.onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className={props.resume ? 'btn' : 'btn btn--primary'} disabled={busy || !text.trim()}>
          {props.submitLabel ?? 'Comment'}
        </button>
        {props.resume && (
          <button type="button" className="btn btn--primary" disabled={busy || !text.trim()} onClick={() => submit(true)}>
            <Play size={13} /> Reply and resume
          </button>
        )}
      </div>
    </form>
  );
}
