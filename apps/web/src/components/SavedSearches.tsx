import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Globe, Lock, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, type SavedSearch, type SavedSearchInput } from '../api';
import { AccessDialog } from './AccessDialog';
import { Dialog } from './Dialog';

/** Next to the box of the results page: saves what is written there, or changes, shares and deletes the saved search it comes from. */
export function SavedSearchActions(props: {
  saved?: SavedSearch;
  current: Omit<SavedSearchInput, 'name'>;
  /** False when the search is empty or wrong: there is nothing to save. */
  works: boolean;
}) {
  const { saved, current, works } = props;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'new' | 'rename' | 'share' | null>(null);
  const changed =
    !!saved && (saved.query !== current.query || saved.sort !== current.sort || saved.includeArchived !== current.includeArchived);
  const store = (next: SavedSearch) => {
    qc.setQueryData(['search-saved', next.id], next);
    // A board shows the name and the tasks of its backlog.
    for (const queryKey of [['searches'], ['board'], ['cards']]) void qc.invalidateQueries({ queryKey });
  };
  const update = useMutation({
    mutationFn: () => api.updateSavedSearch(saved!.id, current),
    onSuccess: (next) => {
      store(next);
      navigate(`/searches/${next.id}`, { replace: true });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteSavedSearch(saved!.id),
    onSuccess: () => {
      for (const queryKey of [['searches'], ['board'], ['cards']]) void qc.invalidateQueries({ queryKey });
      navigate('/search');
    },
  });
  const error = update.error ?? remove.error;

  return (
    <div className="topbar__actions">
      {error && (
        <span className="form-error saved-search__error" role="alert">
          {error.message}
        </span>
      )}
      {changed && saved.canEdit && (
        <button className="btn btn--primary" disabled={!works || update.isPending} onClick={() => update.mutate()}>
          Save changes
        </button>
      )}
      {(!saved || changed) && (
        <button className="btn" disabled={!works} onClick={() => setDialog('new')}>
          <Bookmark size={13} /> {saved ? 'Save as new' : 'Save search'}
        </button>
      )}
      {saved && (
        <button className="btn" onClick={() => setDialog('share')} title="Who sees this search">
          {saved.visibility === 'private' ? <Lock size={13} /> : <Globe size={13} />} Share
        </button>
      )}
      {saved?.canEdit && (
        <>
          <button className="btn btn--icon" aria-label="Rename search" title="Rename search" onClick={() => setDialog('rename')}>
            <Pencil size={14} />
          </button>
          <button
            className="btn btn--icon btn--danger"
            aria-label="Delete search"
            title="Delete search"
            disabled={remove.isPending}
            onClick={() => confirm(`Delete the search ${saved.name}? A board that uses it for its backlog is left without one.`) && remove.mutate()}
          >
            <Trash2 size={14} />
          </button>
        </>
      )}
      {dialog === 'new' && (
        <NameDialog
          title="Save search"
          hint="Only you see it until you share it."
          save={(name) => api.createSavedSearch({ ...current, name })}
          onSaved={(next) => {
            store(next);
            navigate(`/searches/${next.id}`);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'rename' && (
        <NameDialog
          title="Rename search"
          name={saved!.name}
          save={(name) => api.updateSavedSearch(saved!.id, { name })}
          onSaved={store}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'share' && <ShareDialog search={saved!} onClose={() => setDialog(null)} />}
    </div>
  );
}

function NameDialog(props: {
  title: string;
  name?: string;
  hint?: string;
  save: (name: string) => Promise<SavedSearch>;
  onSaved: (search: SavedSearch) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(props.name ?? '');
  const save = useMutation({
    mutationFn: () => props.save(name),
    onSuccess: (search) => {
      props.onClose();
      props.onSaved(search);
    },
  });
  return (
    <Dialog
      title={props.title}
      onClose={props.onClose}
      onSubmit={() => save.mutate()}
      submitLabel="Save"
      busy={save.isPending || !name.trim()}
      error={save.error?.message}
    >
      <label className="field" style={{ marginBottom: 0 }}>
        <span className="field__label">Name</span>
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        {props.hint && <span className="field__hint">{props.hint}</span>}
      </label>
    </Dialog>
  );
}

function ShareDialog({ search, onClose }: { search: SavedSearch; onClose: () => void }) {
  const { id } = search;
  return (
    <AccessDialog
      title={`Who sees ${search.name}`}
      onClose={onClose}
      queryKey={['search-access', id]}
      changes={[['search-saved', id], ['searches']]}
      source={{
        load: () => api.savedSearchAccess(id),
        setVisibility: (visibility) => api.setSavedSearchVisibility(id, visibility),
        grant: (who) => api.shareSavedSearch(id, who),
        revoke: (who) => api.unshareSavedSearch(id, who),
      }}
      roles={{ viewer: 'Viewer', editor: 'Editor' }}
      given="viewer"
      texts={{
        private: 'The people and groups below see the search, and the administrators. So does who sees a board that takes its backlog from it.',
        workspace: 'Everyone sees the search. The people and groups below keep it if it becomes private.',
        roles: 'Editors also change the search and who sees it. They all read it as written, but each finds only the tasks they see, and "me" is whoever opens it.',
        readOnly: 'An editor of the search or an administrator can change this.',
      }}
    />
  );
}

/** What the results page shows before anything is searched. */
export function SavedSearchList() {
  const searches = useQuery({ queryKey: ['searches'], queryFn: api.savedSearches });
  const own = searches.data?.filter((s) => s.shared) ?? [];
  const others = searches.data?.filter((s) => !s.shared) ?? [];
  return (
    <>
      <div className="empty">Search titles, texts, comments, plans and reviews. A search can be saved, and shared with people or groups.</div>
      <div className="content--padded">
        <Cards searches={own} />
        {others.length > 0 && (
          <>
            <h2 className="section-label boards__others">Not shared with you: seen as an administrator, or in a board's backlog</h2>
            <Cards searches={others} />
          </>
        )}
      </div>
    </>
  );
}

function Cards({ searches }: { searches: SavedSearch[] }) {
  return (
    <div className="cards">
      {searches.map((s) => (
        <Link key={s.id} to={`/searches/${s.id}`} className="card">
          <div className="card__title">
            <Bookmark size={16} color="var(--accent-cyan)" /> {s.name}
            <span className="faint boards__who" title={s.visibility === 'private' ? 'Only who it is shared with' : 'Everyone in the workspace'}>
              {s.visibility === 'private' ? <Lock size={13} aria-label="Private" /> : <Globe size={13} aria-label="Workspace" />}
            </span>
          </div>
          <div className="card__meta">
            {s.query}
            {s.createdBy && ` · by ${s.createdBy}`}
          </div>
        </Link>
      ))}
    </div>
  );
}
