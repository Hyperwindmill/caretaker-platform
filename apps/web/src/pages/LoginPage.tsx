import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api } from '../api';

const ERRORS: Record<string, string> = {
  expired: 'The sign-in took too long or was started in another tab. Try again.',
  failed: 'The identity provider did not confirm the sign-in. Try again.',
  email: 'This email already belongs to a user here, but the identity provider does not say it is verified. Ask your administrator.',
  ticket: 'This way in was already used or has expired.',
  denied: 'This account is not allowed on this tracker. Ask its administrator.',
};

export function LoginPage() {
  const [params] = useSearchParams();
  const error = params.get('error');
  const method = useQuery({ queryKey: ['sign-in-method'], queryFn: api.signInMethod, staleTime: Infinity });
  const returnTo = params.get('returnTo') ?? '/';
  return (
    <div className="login">
      <div className="login__card">
        <div className="login__brand">
          <img src="/logo.png" alt="" />
          <div>
            <div className="sidebar__brand-name">Caretaker</div>
            <div className="sidebar__brand-sub">Platform</div>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          The team tracker where agents do the work on your machines.
        </p>
        {error && <div className="form-error">{ERRORS[error] ?? 'Sign-in failed.'}</div>}
        {method.data?.method === 'local' ? (
          <p style={{ marginBottom: 0 }}>Open the Platform from Caretaker, on this computer: it signs you in.</p>
        ) : (
          !method.isPending && (
            <a
              className="btn btn--primary"
              style={{ width: '100%', justifyContent: 'center', padding: '9px 12px' }}
              href={`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`}
            >
              Sign in
            </a>
          )
        )}
      </div>
    </div>
  );
}
