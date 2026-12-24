import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Connector, type ConnectorType } from '../api';
import { SourceTag } from '../components/bits';
import { TRACKERS } from '../format';

/** A new connector, or a saved one to change. */
export function ConnectorPage() {
  const { id } = useParams();
  const saved = useQuery({ queryKey: ['connector', id], queryFn: () => api.connector(id!), enabled: !!id, gcTime: 0 });
  if (saved.error) return <div className="empty">{saved.error.message}</div>;
  if (id && !saved.data) return null;
  return <ConnectorForm key={id ?? 'new'} saved={saved.data} />;
}

function ConnectorForm({ saved }: { saved?: Connector }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const [type, setType] = useState<ConnectorType>(saved?.type ?? 'youtrack');
  const [name, setName] = useState(saved?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? '');
  const [token, setToken] = useState('');
  const [query, setQuery] = useState(saved?.query ?? '');
  const [project, setProject] = useState(saved?.projectSlug ?? '');
  const projectSlug = project || projects.data?.[0]?.slug || '';
  const tracker = TRACKERS[type];

  // The answer stays on screen only as long as it is about what is written.
  const asked = JSON.stringify([type, baseUrl, token, query]);
  const test = useMutation({
    mutationFn: async (_asked: string) =>
      api.previewConnector({ type, baseUrl, query, token: token || undefined, connectorId: saved?.id }),
  });
  const current = test.variables === asked;
  const save = useMutation({
    mutationFn: () =>
      saved
        ? api.updateConnector(saved.id, { name, baseUrl, query, token: token || undefined })
        : api.createConnector({ type, name, projectSlug, baseUrl, query, token }),
    onSuccess: () => {
      for (const queryKey of [['connectors'], ['connector'], ['tasks'], ['cards'], ['milestones']]) void qc.invalidateQueries({ queryKey });
      navigate('/connectors');
    },
  });
  const moved = !!saved && baseUrl.trim().replace(/\/+$/, '') !== saved.baseUrl;
  const needsToken = !saved || moved;
  const complete = !!(baseUrl.trim() && query.trim() && (token.trim() || !needsToken));
  const count = current ? test.data?.count : undefined;

  return (
    <>
      <header className="topbar">
        <div>
          <div className="topbar__crumbs">
            <Link to="/connectors">Connectors</Link> /
          </div>
          <h1 className="topbar__title">{saved ? saved.name : 'New connector'}</h1>
        </div>
      </header>
      <div className="content content--padded connector-form">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label className="field">
            <span className="field__label">Type</span>
            <select className="select" value={type} disabled={!!saved} onChange={(e) => setType(e.target.value as ConnectorType)}>
              {Object.entries(TRACKERS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">Name</span>
            <input className="input" autoFocus={!saved} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <span className="field__hint">
              Shown on the tag of every task it brings in: <SourceTag type={type} name={name.trim() || tracker} />
            </span>
          </label>
          <label className="field">
            <span className="field__label">Address</span>
            <input
              className="input"
              type="url"
              placeholder="https://example.youtrack.cloud"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            {saved && <span className="field__hint">Changing it asks for the token again.</span>}
          </label>
          <label className="field">
            <span className="field__label">Permanent token</span>
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={needsToken ? undefined : 'Saved. Write a new one to replace it.'}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <span className="field__hint">
              Stored encrypted and never shown again. Use an account that can only read what you want here: the token sees all that
              the account sees, and does not expire.
            </span>
          </label>
          <label className="field">
            <span className="field__label">Issues to import</span>
            <textarea
              className="textarea mono connector-form__query"
              rows={2}
              spellCheck={false}
              placeholder="project: PAY #Unresolved"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span className="field__hint">A search in {tracker}'s own syntax, sent as it is.</span>
          </label>
          <label className="field">
            <span className="field__label">Project</span>
            <select className="select" value={projectSlug} disabled={!!saved} onChange={(e) => setProject(e.target.value)}>
              {projects.data?.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="field__hint">Where the tasks go. For another project, add another connector.</span>
          </label>
          {save.error && <div className="form-error">{save.error.message}</div>}
          <div className="connector-form__actions">
            <button type="submit" className="btn btn--primary" disabled={!complete || !name.trim() || !projectSlug || save.isPending}>
              {saved ? 'Save' : count ? `Save and import ${count} ${count === 1 ? 'issue' : 'issues'}` : 'Save and import'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => navigate('/connectors')}>
              Cancel
            </button>
          </div>
        </form>
        <section className="card connector-test" aria-label="Test">
          <div className="connector-test__head">
            <strong>Try the search</strong>
            <button type="button" className="btn" disabled={!complete || test.isPending} onClick={() => test.mutate(asked)}>
              {test.isPending ? 'Testing…' : 'Test'}
            </button>
          </div>
          <div aria-live="polite">
            {current && test.error ? (
              <div className="connector-test__error">
                <AlertTriangle size={15} /> <span>{test.error.message}</span>
              </div>
            ) : current && test.data ? (
              <>
                <div className="connector-test__count">
                  <CircleCheck size={15} />{' '}
                  {test.data.count === null
                    ? `Found issues. ${tracker} is still counting them.`
                    : `${test.data.count} ${test.data.count === 1 ? 'issue' : 'issues'} found`}
                </div>
                {test.data.sample.length > 0 && (
                  <>
                    <div className="faint">Most recent</div>
                    <ul className="connector-test__sample">
                      {test.data.sample.map((i) => (
                        <li key={i.key}>
                          <span className="task-key">{i.key}</span> {i.title}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ) : (
              <div className="muted">See how many issues it finds, or what {tracker} answers, before saving.</div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
