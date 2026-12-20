import { useQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { api } from '../api';

export function AgentsPage() {
  const agents = useQuery({ queryKey: ['agents'], queryFn: api.agents });
  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Agents</h1>
      </header>
      <div className="content content--padded">
        <p className="muted" style={{ marginTop: 0, maxWidth: 720 }}>
          Agents are who tasks are assigned to. They run on your executors, with the executor's own keys. They are
          configured through the tracker's MCP server, from Claude Code or any MCP client.
        </p>
        {agents.data?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No agents yet</div>
            Add one from an MCP client connected to this tracker.
          </div>
        ) : (
          <div className="list">
            {agents.data?.map((a) => (
              <div key={a.id} className="list__row">
                <Bot size={16} color="var(--accent-cyan)" />
                <strong>{a.name}</strong>
                <span className="muted">{[a.runner, a.model, a.defaultRole].filter(Boolean).join(' · ')}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
