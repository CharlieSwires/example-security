/*==========================================================================
Copyright © 2026 Charlie's Tenacity Ltd. All rights reserved.

This source code is proprietary and confidential. Unauthorised copying, modification, distribution or use is prohibited. 
============================================================================*/
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.min.css';
import './styles.css';

const API_BASE = import.meta.env.VITE_API_BASE ?? 'https://localhost:8080/ExampleSecurity';

const APP_ROLES = ['PATIENT', 'OFFICE', 'OFFICE_ADMIN', 'HQ', 'SUPER'];
const OFFICE_ADMIN_MANAGED_ROLES = ['PATIENT', 'OFFICE', 'OFFICE_ADMIN'];

function normaliseRole(role) {
  if (role === 'USER') return 'PATIENT';
  if (role === 'DEVELOPER') return 'OFFICE_ADMIN';
  return role;
}

function normaliseRoles(roles = []) {
  return [...new Set((roles ?? []).map(normaliseRole))];
}

function hasAnyRole(roles, allowed) {
  const normalised = normaliseRoles(roles);
  return allowed.some(role => normalised.includes(role));
}

function getCookie(name) {
  const cookies = document.cookie
    .split('; ')
    .filter(row => row.startsWith(name + '='));

  if (cookies.length === 0) {
    return undefined;
  }

  return cookies[cookies.length - 1].split('=')[1];
}
async function ensureCsrfToken() {
  const existing = getCookie('XSRF-TOKEN');
  if (existing) {
    return decodeURIComponent(existing);
  }

  const response = await fetch(`${API_BASE}/api/csrf`, {
    method: 'GET',
    credentials: 'include'
  });

  if (!response.ok) {
    throw new Error(`Could not obtain CSRF token: ${response.status}`);
  }

  const body = await response.json();
  return body.token ?? decodeURIComponent(getCookie('XSRF-TOKEN') ?? '');
}

function readApiErrorMessage(text, response) {
  if (!text) {
    return `${response.status} ${response.statusText}`;
  }

  try {
    const payload = JSON.parse(text);
    return payload.error || payload.message || text;
  } catch (err) {
    return text;
  }
}

async function apiFetch(path, options = {}) {
  const method = (options.method ?? 'GET').toUpperCase();

  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers ?? {})
  };

  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
    headers['X-XSRF-TOKEN'] = await ensureCsrfToken();
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include'
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(readApiErrorMessage(text, response));
  }

  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get('content-type') ?? '';
  return contentType.includes('application/json') ? response.json() : response.text();
}

async function validatePasswordOnServer(password) {
  await apiFetch('/api/password/validate', {
    method: 'POST',
    body: JSON.stringify({ password })
  });
}

const PAGE_SIZE = 50;

function pagePath(path, page) {
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}page=${encodeURIComponent(Math.max(page, 0))}`;
}

function readPagedPayload(payload) {
  if (Array.isArray(payload)) {
    return {
      content: payload,
      page: 0,
      size: payload.length,
      totalElements: payload.length,
      totalPages: payload.length > 0 ? 1 : 0,
      first: true,
      last: true
    };
  }
  return {
    content: payload?.content ?? [],
    page: payload?.page ?? 0,
    size: payload?.size ?? PAGE_SIZE,
    totalElements: payload?.totalElements ?? 0,
    totalPages: payload?.totalPages ?? 0,
    first: payload?.first ?? true,
    last: payload?.last ?? true
  };
}

function PaginationControls({ pageInfo, onPageChange }) {
  const page = pageInfo?.page ?? 0;
  const totalPages = pageInfo?.totalPages ?? 0;
  const totalElements = pageInfo?.totalElements ?? 0;
  const first = pageInfo?.first ?? true;
  const last = pageInfo?.last ?? true;

  return (
    <div className="pagination-strip d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3">
      <div className="small text-secondary">
        Showing up to {PAGE_SIZE} per page. Page {totalPages === 0 ? 0 : page + 1} of {totalPages}. Total: {totalElements}.
      </div>
      <div className="btn-group btn-group-sm">
        <button className="btn btn-outline-secondary" disabled={first || page <= 0} onClick={() => onPageChange(0)}>First</button>
        <button className="btn btn-outline-secondary" disabled={first || page <= 0} onClick={() => onPageChange(page - 1)}>Previous</button>
        <button className="btn btn-outline-secondary" disabled={last || totalPages === 0} onClick={() => onPageChange(page + 1)}>Next</button>
        <button className="btn btn-outline-secondary" disabled={last || totalPages === 0} onClick={() => onPageChange(Math.max(totalPages - 1, 0))}>Last</button>
      </div>
    </div>
  );
}

function withOfficeQuery(path, officeId) {
  if (!officeId) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}officeId=${encodeURIComponent(officeId)}`;
}

function routeFromLocation() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);

  if (path === '/forgot-password') return { name: 'forgot' };
  if (path === '/reset-password') return { name: 'reset', token: params.get('token') ?? '' };

  return { name: 'main', google: params.get('google') ?? '' };
}

function roleBadge(role) {
  const displayRole = normaliseRole(role);
  const classes = {
    PATIENT: 'text-bg-primary',
    OFFICE: 'text-bg-info',
    OFFICE_ADMIN: 'text-bg-warning',
    HQ: 'text-bg-dark',
    SUPER: 'text-bg-danger'
  };

  return <span className={`badge ${classes[displayRole] ?? 'text-bg-secondary'} me-1`} key={displayRole}>{displayRole}</span>;
}

function LoginScreen({ onLogin, onForgotPassword, googleResult = '' }) {
  const [username, setUsername] = useState('super');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(googleResult === 'mfa');
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [error, setError] = useState(() => {
    if (googleResult === 'not_linked') return 'That Google account is not linked to an application user. Sign in with your password, verify your email and link Google from Security settings.';
    if (googleResult === 'link_rejected') return 'Google linking was rejected. The Google email must match your verified application email and must not be linked elsewhere.';
    if (googleResult === 'provider_rejected') return 'Google sign-in was cancelled or could not be completed.';
    if (googleResult === 'invalid_google_identity') return 'Google did not return a valid verified identity.';
    return '';
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch('/api/oauth/google/config')
      .then(config => setGoogleAvailable(Boolean(config.available)))
      .catch(() => setGoogleAvailable(false));
  }, []);

  function googleLogin() {
    window.location.assign(`${API_BASE}/api/oauth/google/login`);
  }

  async function login(event) {
    event.preventDefault();
    setBusy(true);
    setError('');

    try {
      const auth = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });

      setPassword('');
      if (auth.mfaRequired) {
        setMfaRequired(true);
        return;
      }
      finishLogin(auth);
    } catch (err) {
      setError(err.message || 'Login failed.');
    } finally {
      setBusy(false);
    }
  }

  async function verifyMfa(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const auth = await apiFetch('/api/login/mfa', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode })
      });
      setMfaCode('');
      finishLogin(auth);
    } catch (err) {
      setError(err.message || 'The Authy code was not accepted.');
    } finally {
      setBusy(false);
    }
  }

  function finishLogin(auth) {
    onLogin({ username: auth.username, roles: normaliseRoles(auth.roles ?? []), officeId: auth.officeId ?? '' });
  }

  function restartLogin() {
    setMfaRequired(false);
    setMfaCode('');
    setError('');
    window.history.replaceState({}, '', window.location.pathname);
  }

  return (
    <main className="login-page">
      <div className="card shadow-lg border-0 login-card">
        <div className="card-body p-4 p-md-5">
          <h1 className="h3 mb-2 fw-bold">Optician Hub</h1>
          <p className="text-secondary mb-4">{mfaRequired ? 'Enter the current code from Authy.' : 'Login to test Spring Security roles.'}</p>

          {error && <div className="alert alert-danger">{error}</div>}

          {!mfaRequired ? (
            <form onSubmit={login}>
              <div className="mb-3">
                <label className="form-label">Username</label>
                <input className="form-control form-control-lg" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" />
              </div>

              <div className="mb-3">
                <label className="form-label">Password</label>
                <input className="form-control form-control-lg" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" />
              </div>

              <button className="btn btn-primary btn-lg w-100" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
            </form>
          ) : (
            <form onSubmit={verifyMfa}>
              <div className="mb-3">
                <label className="form-label">Authy or recovery code</label>
                <input className="form-control form-control-lg text-center" value={mfaCode} onChange={event => setMfaCode(event.target.value)} autoComplete="one-time-code" inputMode="numeric" autoFocus />
                <div className="form-text">Authy codes are six digits and normally change every 30 seconds.</div>
              </div>
              <button className="btn btn-primary btn-lg w-100" disabled={busy || !mfaCode.trim()}>{busy ? 'Verifying...' : 'Verify MFA'}</button>
              <button type="button" className="btn btn-link w-100 mt-2" onClick={restartLogin}>Start login again</button>
            </form>
          )}

          {!mfaRequired && googleAvailable && (
            <>
              <div className="d-flex align-items-center gap-3 my-3" aria-hidden="true">
                <div className="border-top flex-grow-1" />
                <span className="small text-secondary">or</span>
                <div className="border-top flex-grow-1" />
              </div>
              <button type="button" className="btn btn-outline-dark btn-lg w-100" disabled={busy} onClick={googleLogin}>
                Sign in with Google
              </button>
            </>
          )}

          {!mfaRequired && <button className="btn btn-link px-0 mt-3" onClick={onForgotPassword}>Forgot password?</button>}

          <p className="small text-secondary mt-4 mb-0">
            Passwords are posted once to the backend. Accounts with MFA enabled are not given an authenticated session until the Authy challenge succeeds.
          </p>
        </div>
      </div>
    </main>
  );
}

function ForgotPasswordScreen({ onBackToLogin }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);

    try {
      await apiFetch('/api/password/forgot', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
    } finally {
      setBusy(false);
      setSent(true);
      setTimeout(onBackToLogin, 2000);
    }
  }

  return (
    <main className="login-page">
      <div className="card shadow-lg border-0 login-card">
        <div className="card-body p-4 p-md-5">
          <h1 className="h3 mb-2 fw-bold">Forgot password</h1>
          <p className="text-secondary mb-4">Enter your verified email address. If it matches a verified account, a reset link will be sent.</p>

          {sent && <div className="alert alert-info">If that email is verified, a password reset link has been sent. Returning to login...</div>}

          <form onSubmit={submit}>
            <label className="form-label">Email address</label>
            <input className="form-control form-control-lg mb-3" type="email" value={email} onChange={event => setEmail(event.target.value)} required />
            <button className="btn btn-primary btn-lg w-100" disabled={busy}>{busy ? 'Checking...' : 'Send reset link'}</button>
          </form>

          <button className="btn btn-link px-0 mt-3" onClick={onBackToLogin}>Back to login</button>
        </div>
      </div>
    </main>
  );
}

function ResetPasswordScreen({ token, onBackToLogin }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setMessage('');
    setError('');

    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);

    try {
      await validatePasswordOnServer(password);

      await apiFetch('/api/password/reset', {
        method: 'POST',
        body: JSON.stringify({ token, password })
      });

      setPassword('');
      setConfirm('');
      setMessage('Password changed. You can now login.');
      setTimeout(onBackToLogin, 2000);
    } catch (err) {
      setError(err.message || 'The reset link is invalid or expired.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <div className="card shadow-lg border-0 login-card">
        <div className="card-body p-4 p-md-5">
          <h1 className="h3 mb-2 fw-bold">Change password</h1>
          <p className="text-secondary mb-4">Enter a new password for this account.</p>

          {message && <div className="alert alert-success">{message}</div>}
          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={submit}>
            <label className="form-label">New password</label>
            <input className="form-control form-control-lg mb-3" type="password" value={password} onChange={event => setPassword(event.target.value)} required />

            <label className="form-label">Confirm password</label>
            <input className="form-control form-control-lg mb-3" type="password" value={confirm} onChange={event => setConfirm(event.target.value)} required />

            <button className="btn btn-primary btn-lg w-100" disabled={busy || !token}>{busy ? 'Changing...' : 'Change password'}</button>
          </form>

          <button className="btn btn-link px-0 mt-3" onClick={onBackToLogin}>Back to login</button>
        </div>
      </div>
    </main>
  );
}

function Dashboard({ session, onLogout }) {
  const roles = normaliseRoles(session?.roles ?? []);
  const isSuper = roles.includes('SUPER');
  const canPatientRead = hasAnyRole(roles, ['PATIENT', 'OFFICE', 'OFFICE_ADMIN', 'HQ', 'SUPER']);
  const canOffice = hasAnyRole(roles, ['OFFICE', 'OFFICE_ADMIN', 'HQ', 'SUPER']);
  const canOfficeAdmin = hasAnyRole(roles, ['OFFICE_ADMIN', 'HQ', 'SUPER']);
  const canHq = hasAnyRole(roles, ['HQ', 'SUPER']);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const defaultScreen = isSuper ? 'super' : canHq ? 'hq' : canOfficeAdmin ? 'admin' : canOffice ? 'office' : 'patient';
  const [activeScreen, setActiveScreen] = useState(defaultScreen);
  const [offices, setOffices] = useState([]);
  const [selectedOfficeId, setSelectedOfficeId] = useState(() => isSuper ? '' : session.officeId || '');
  const [officeContextError, setOfficeContextError] = useState('');

  async function loadOfficesForContext() {
    if (!canHq) return;
    try {
      const available = [];
      let page = 0;
      let pagePayload;
      do {
        pagePayload = readPagedPayload(await apiFetch(pagePath('/api/hq/offices', page++), { method: 'GET' }));
        available.push(...pagePayload.content);
      } while (page < pagePayload.totalPages);
      setOffices(available);
      setSelectedOfficeId(current => available.some(office => office.officeId === current)
        ? current
        : available.find(office => office.officeId === session.officeId)?.officeId || available[0]?.officeId || '');
      setOfficeContextError('');
    } catch (err) {
      setOfficeContextError('Could not load offices.');
    }
  }

  useEffect(() => {
    loadOfficesForContext();
  }, [canHq]);

  const screens = [
    { key: 'patient', title: 'Patient portal', roles: ['PATIENT', 'OFFICE', 'OFFICE_ADMIN', 'HQ', 'SUPER'], enabled: canPatientRead },
    { key: 'office', title: 'Office / clinicians', roles: ['OFFICE', 'OFFICE_ADMIN', 'HQ', 'SUPER'], enabled: canOffice },
    { key: 'admin', title: 'Office admin', roles: ['OFFICE_ADMIN', 'HQ', 'SUPER'], enabled: canOfficeAdmin },
    { key: 'hq', title: 'HQ', roles: ['HQ', 'SUPER'], enabled: canHq },
    { key: 'super', title: 'Super admin', roles: ['SUPER'], enabled: isSuper }
  ];

  async function sendPasswordChangeLink() {
    setMessage('');
    setError('');

    try {
      const result = await apiFetch('/api/password/change-link', { method: 'POST' });
      setMessage(result.message);
    } catch (err) {
      setError('No verified email is available for this user, or the email could not be sent.');
    }
  }

  async function logout() {
    try {
      await apiFetch('/api/logout', { method: 'POST' });
    } finally {
      onLogout();
    }
  }

  function renderScreen() {
    switch (activeScreen) {
      case 'patient':
        return canPatientRead ? <PatientPortalScreen /> : <AccessPanel title="Patient portal" />;
      case 'office':
        return canOffice ? <OfficeClinicianScreen selectedOfficeId={isSuper ? selectedOfficeId : ''} /> : <AccessPanel title="Office / clinicians" />;
      case 'admin':
        if (!canOfficeAdmin) return <AccessPanel title="Office admin" />;
        if (canHq && !offices.some(office => office.officeId === selectedOfficeId)) {
          return <div className="alert alert-info">Select an office to open Office Admin.</div>;
        }
        return <OfficeAdminScreen key={canHq ? selectedOfficeId : session.officeId}
          session={session} selectedOfficeId={canHq ? selectedOfficeId : ''} />;
      case 'hq':
        return canHq ? <HqScreen onOfficesChanged={loadOfficesForContext} /> : <AccessPanel title="HQ" />;
      case 'super':
        return isSuper ? <SuperScreen session={session} /> : <AccessPanel title="Super admin" />;
      default:
        return null;
    }
  }

  return (
    <main>
      <nav className="navbar navbar-expand-lg bg-dark navbar-dark">
        <div className="container-fluid px-4">
          <span className="navbar-brand fw-bold">Ophthalmic Clinics</span>
          <div className="d-flex align-items-center gap-3">
            <span className="text-white-50">{session.username}</span>
            <button className="btn btn-outline-light btn-sm" onClick={logout}>Logout</button>
          </div>
        </div>
      </nav>

      <div className="container-fluid py-4 px-4">
        <div className="p-4 bg-light rounded-4 border mb-4">
          <div className="d-flex flex-column flex-lg-row justify-content-between gap-3">
            <div>
              <h1 className="h3 fw-bold mb-2">Ophthalmic clinic role dashboard</h1>
              <p className="mb-2">Your roles: {roles.map(roleBadge)}</p>
              <p className="text-secondary mb-0">
                PATIENT is read only. OFFICE is for clinicians. OFFICE_ADMIN manages a clinic. HQ spans clinics. SUPER controls system administration.
              </p>
            </div>
            <div className="align-self-start">
              <button className="btn btn-outline-secondary btn-sm" onClick={sendPasswordChangeLink}>
                Email me a change password link
              </button>
            </div>
          </div>
          {canHq && (
            <div className="mt-3 p-3 bg-white rounded-3 border">
              <label className="form-label fw-semibold" htmlFor="active-office-context">{isSuper ? 'SUPER' : 'HQ'} active office context</label>
              <select id="active-office-context" className="form-select" value={selectedOfficeId} onChange={event => setSelectedOfficeId(event.target.value)}>
                <option value="">Select an office</option>
                {offices.map(office => (
                  <option key={office.officeId} value={office.officeId}>{office.displayName || office.officeId} ({office.officeId})</option>
                ))}
              </select>
              <div className="form-text">Office Admin uses this selection. It does not change your assigned office.</div>
              {officeContextError && <div className="text-danger" role="alert">{officeContextError}</div>}
            </div>
          )}
          {!isSuper && (
            <div className="mt-3 p-3 bg-white rounded-3 border">
              <label className="form-label fw-semibold">Office</label>
              <input
                className="form-control"
                value={session.officeId || 'Global / no office assigned'}
                readOnly
                aria-label="Associated office (read-only)"
              />
              <div className="form-text">Your associated office is read-only.</div>
            </div>
          )}
          {message && <div className="alert alert-success mt-3 mb-0">{message}</div>}
          {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
        </div>

        {hasAnyRole(roles, ['PATIENT', 'OFFICE', 'OFFICE_ADMIN', 'SUPER']) && <MyProfile key={session.username} />}
        <MfaPanel />

        <div className="screen-tabs card border-0 shadow-sm mb-4">
          <div className="card-body p-2">
            <div className="nav nav-pills flex-column flex-md-row gap-2" role="tablist">
              {screens.map(screen => (
                <button
                  key={screen.key}
                  className={`nav-link text-start ${activeScreen === screen.key ? 'active' : ''}`}
                  disabled={!screen.enabled}
                  onClick={() => setActiveScreen(screen.key)}
                >
                  <span className="fw-semibold d-block">{screen.title}</span>
                  <span className="small opacity-75">{screen.enabled ? `Allowed: ${screen.roles.join(', ')}` : 'Not available for your role'}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {renderScreen()}
      </div>
    </main>
  );
}

function MyProfile() {
  const [profile, setProfile] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    let active = true;
    apiFetch('/api/me/profile').then(data => {
      if (!active) return;
      setProfile(data);
      setName(data.displayName ?? '');
      setPhone(data.telephone ?? '');
    }).catch(error => {
      if (active) setFeedback({ error: true, text: error.message });
    });
    return () => { active = false; };
  }, []);

  async function save(event, section, body) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await apiFetch('/api/me/profile/' + section, { method: 'PUT', body: JSON.stringify(body) });
      setProfile(updated);
      if (section === 'email') setEmail('');
      setFeedback({ text: section === 'email'
        ? 'Check your new inbox for the verification link. Your current email stays in use until you verify the new one.'
        : 'Contact details saved.' });
    } catch (error) {
      setFeedback({ error: true, text: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mb-3">
      <div className="card-body">
        <h2 className="h4">My profile</h2>
        {feedback && <div role="status" className={feedback.error ? 'alert alert-danger' : 'alert alert-success'}>{feedback.text}</div>}
        {profile && <>
          <form className="row g-2 align-items-end mb-3" onSubmit={event => save(event, 'contact', { displayName: name, telephone: phone })}>
            <label className="col-md-4">Long name<input className="form-control" autoComplete="name" maxLength={200} value={name} onChange={event => setName(event.target.value)} /></label>
            <label className="col-md-4">Telephone<input className="form-control" type="tel" autoComplete="tel" maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} /></label>
            <div className="col-md-auto"><button className="btn btn-primary" disabled={busy}>Save contact details</button></div>
          </form>
          <p className="mb-1">Current email: {profile.email || 'None'}{profile.emailVerified ? ' (verified)' : ''}</p>
          {profile.pendingEmail && <p>Awaiting verification: {profile.pendingEmail}</p>}
          <form className="row g-2 align-items-end" onSubmit={event => save(event, 'email', { email })}>
            <label className="col-md-5">New email<input className="form-control" type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} required /></label>
            <div className="col-md-auto"><button className="btn btn-outline-primary" disabled={busy}>Send verification link</button></div>
          </form>
        </>}
      </div>
    </section>
  );
}

function MfaPanel() {
  const [enabled, setEnabled] = useState(false);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState({ available: false, linked: false, email: null, linkedAt: null });

  async function loadStatus() {
    try {
      const [status, googleStatus] = await Promise.all([
        apiFetch('/api/mfa/status'),
        apiFetch('/api/oauth/google/status')
      ]);
      setEnabled(Boolean(status.enabled));
      setGoogle(googleStatus);
    } catch (err) {
      setError(err.message || 'Could not read MFA status.');
    }
  }

  async function linkGoogle() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await apiFetch('/api/oauth/google/link', { method: 'POST' });
      window.location.assign(`${API_BASE}${result.authorizationPath}`);
    } catch (err) {
      setError(err.message || 'Could not start Google account linking.');
      setBusy(false);
    }
  }

  async function unlinkGoogle() {
    if (!window.confirm('Unlink this Google account? Password login will continue to work.')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await apiFetch('/api/oauth/google/link', { method: 'DELETE' });
      setGoogle(current => ({ ...current, linked: false, linkedAt: null }));
      setMessage('Google account unlinked.');
    } catch (err) {
      setError(err.message || 'Could not unlink Google.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { loadStatus(); }, []);

  async function startSetup() {
    setBusy(true);
    setError('');
    setMessage('');
    setRecoveryCodes([]);
    try {
      setSetup(await apiFetch('/api/mfa/setup', { method: 'POST' }));
      setCode('');
    } catch (err) {
      setError(err.message || 'Could not start MFA setup.');
    } finally {
      setBusy(false);
    }
  }

  async function enableMfa() {
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch('/api/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code })
      });
      setEnabled(true);
      setSetup(null);
      setCode('');
      setRecoveryCodes(result.recoveryCodes ?? []);
      setMessage('MFA is enabled. Save the recovery codes somewhere secure; they are only shown now.');
    } catch (err) {
      setError(err.message || 'Authy code not accepted.');
    } finally {
      setBusy(false);
    }
  }

  async function disableMfa() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await apiFetch('/api/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ code })
      });
      setEnabled(false);
      setCode('');
      setRecoveryCodes([]);
      setMessage('MFA has been disabled.');
    } catch (err) {
      setError(err.message || 'Authy/recovery code not accepted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body p-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div>
            <h2 className="h5 fw-bold mb-1">Multi-factor authentication (Authy)</h2>
            <div className="text-secondary">Status: <span className={`badge ${enabled ? 'text-bg-success' : 'text-bg-secondary'}`}>{enabled ? 'Enabled' : 'Not enabled'}</span></div>
          </div>
          {!enabled && !setup && <button className="btn btn-outline-primary" disabled={busy} onClick={startSetup}>Set up Authy</button>}
        </div>

        {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
        {message && <div className="alert alert-success mt-3 mb-0">{message}</div>}

        {setup && (
          <div className="mt-4 border rounded-3 p-3 bg-light">
            <h3 className="h6 fw-bold">1. Add this account to Authy</h3>
            <p className="mb-2">In Authy, add an account and scan this QR code. If scanning is unavailable, enter the secret manually.</p>
            <img src={setup.qrCodeDataUrl} width="220" height="220" alt="Authy MFA QR code" className="bg-white border rounded p-2 mb-3" />
            <div className="mb-3">
              <label className="form-label">Manual Authy secret</label>
              <input className="form-control font-monospace" readOnly value={setup.secret ?? ''} onFocus={event => event.target.select()} />
            </div>
            <h3 className="h6 fw-bold">2. Confirm setup</h3>
            <div className="input-group max-width-420">
              <input className="form-control" placeholder="6-digit Authy code" value={code} onChange={event => setCode(event.target.value)} autoComplete="one-time-code" inputMode="numeric" />
              <button className="btn btn-primary" disabled={busy || !code.trim()} onClick={enableMfa}>Enable MFA</button>
            </div>
          </div>
        )}

        {enabled && recoveryCodes.length === 0 && (
          <div className="mt-3">
            <label className="form-label">Disable MFA using a current Authy code or unused recovery code</label>
            <div className="input-group max-width-520">
              <input className="form-control" value={code} onChange={event => setCode(event.target.value)} autoComplete="one-time-code" />
              <button className="btn btn-outline-danger" disabled={busy || !code.trim()} onClick={disableMfa}>Disable MFA</button>
            </div>
          </div>
        )}

        {recoveryCodes.length > 0 && (
          <div className="mt-4 alert alert-warning">
            <div className="fw-bold mb-2">Recovery codes — save these now</div>
            <div className="row g-2 font-monospace">
              {recoveryCodes.map(item => <div className="col-md-6" key={item}>{item}</div>)}
            </div>
            <div className="small mt-2">Each recovery code works once. They are stored only as SHA-256 hashes.</div>
          </div>
        )}

        {google.available && (
          <div className="mt-4 pt-4 border-top">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
              <div>
                <h2 className="h5 fw-bold mb-1">Google sign-in</h2>
                <div className="text-secondary">
                  Status: <span className={`badge ${google.linked ? 'text-bg-success' : 'text-bg-secondary'}`}>{google.linked ? 'Linked' : 'Not linked'}</span>
                </div>
                {!google.linked && google.email && <div className="small text-secondary mt-1">Google must use your verified address: {google.email}</div>}
              </div>
              {google.linked
                ? <button className="btn btn-outline-danger" disabled={busy} onClick={unlinkGoogle}>Unlink Google</button>
                : <button className="btn btn-outline-dark" disabled={busy || !google.email} onClick={linkGoogle}>Link Google account</button>}
            </div>
            <div className="small text-secondary mt-2">Google identifies your existing user; application roles and office access remain controlled here. Application MFA is still required when enabled.</div>
          </div>
        )}
      </div>
    </div>
  );
}

function AccessPanel({ title }) {
  return <div className="alert alert-warning">You do not have permission to open the {title} screen.</div>;
}

function PatientPortalScreen() {
  const [appointments, setAppointments] = useState([]);
  const [page, setPage] = useState(0);
  const [pageInfo, setPageInfo] = useState(readPagedPayload([]));
  const [selectedId, setSelectedId] = useState(null);
  const [expandedNotes, setExpandedNotes] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadAppointments() {
      setBusy(true);
      setError('');

      try {
        const data = await apiFetch(pagePath('/api/patient/appointments', page), { method: 'GET' });
        if (cancelled) return;
        const pagePayload = readPagedPayload(data);
        setAppointments(pagePayload.content);
        setPageInfo(pagePayload);
        setSelectedId(pagePayload.content[0]?.id ?? null);
      } catch (err) {
        if (!cancelled) setError('Could not load the patient appointment documents.');
      } finally {
        if (!cancelled) setBusy(false);
      }
    }

    loadAppointments();
    return () => { cancelled = true; };
  }, [page]);

  const selectedAppointment = appointments.find(item => item.id === selectedId) ?? appointments[0] ?? null;

  function formatDate(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`));
  }

  function formatDateTime(value, fallbackDate) {
    if (value) {
      return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
    }
    return formatDate(fallbackDate);
  }

  function toggleNote(index) {
    setExpandedNotes({
      ...expandedNotes,
      [`${selectedAppointment?.id}-${index}`]: !expandedNotes[`${selectedAppointment?.id}-${index}`]
    });
  }

  return (
    <section className="row g-4">
      <div className="col-xl-4">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-header bg-white py-3">
            <h2 className="h5 fw-bold mb-0">Appointments - read only</h2>
          </div>
          <div className="card-body">
            <p className="text-secondary">
              This is the patient landing screen. The patient can read appointments, prescriptions, clinician names and notes, but cannot change them.
            </p>

            {busy && <div className="alert alert-secondary">Loading appointments...</div>}
            {error && <div className="alert alert-danger">{error}</div>}
            {!busy && !error && appointments.length === 0 && <div className="alert alert-info">No appointment documents are available for this patient account.</div>}

            <div className="list-group appointment-list scrollable-list-50">
              {appointments.map(appointment => (
                <button
                  type="button"
                  key={appointment.id}
                  className={`list-group-item list-group-item-action ${selectedAppointment?.id === appointment.id ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedId(appointment.id);
                    setExpandedNotes({});
                  }}
                >
                  <div className="d-flex justify-content-between gap-3">
                    <strong>{formatDate(appointment.appointmentDate)}</strong>
                    <span>{appointment.appointmentTime}</span>
                  </div>
                  <div>{appointment.appointmentType}</div>
                  <div className="small opacity-75">{appointment.clinician}</div>
                </button>
              ))}
            </div>
            <PaginationControls pageInfo={pageInfo} onPageChange={nextPage => { setExpandedNotes({}); setPage(nextPage); }} />
          </div>
        </div>
      </div>

      <div className="col-xl-8">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-header bg-white py-3 d-flex justify-content-between align-items-center">
            <h2 className="h5 fw-bold mb-0">Appointment document</h2>
            <span className="badge text-bg-success">PATIENT read only</span>
          </div>
          <div className="card-body">
            {!selectedAppointment && !busy && <div className="alert alert-info">Select an appointment to open the document.</div>}

            {selectedAppointment && (
              <>
                <div className="row g-3 mb-4">
                  <div className="col-md-4">
                    <div className="document-field">
                      <div className="small text-secondary">Appointment</div>
                      <div className="fw-semibold">{formatDate(selectedAppointment.appointmentDate)} at {selectedAppointment.appointmentTime}</div>
                      <div>{selectedAppointment.appointmentType}</div>
                      <div className="small text-secondary">{selectedAppointment.clinicName}</div>
                    </div>
                  </div>
                  <div className="col-md-4">
                    <div className="document-field">
                      <div className="small text-secondary">Current prescription</div>
                      <div>{selectedAppointment.prescription}</div>
                    </div>
                  </div>
                  <div className="col-md-4">
                    <div className="document-field">
                      <div className="small text-secondary">Clinician</div>
                      <div className="fw-semibold">{selectedAppointment.clinician}</div>
                    </div>
                  </div>
                </div>

                <h3 className="h6 fw-bold mb-3">Clinical notes</h3>
                <div className="table-responsive">
                  <table className="table align-middle patient-notes-table">
                    <thead>
                    <tr>
                      <th>Date/time</th>
                      <th>Subject</th>
                      <th>Prescription from visit</th>
                      <th>Note</th>
                    </tr>
                    </thead>
                    <tbody>
                    {selectedAppointment.notes.map((note, index) => {
                      const key = `${selectedAppointment.id}-${index}`;
                      const expanded = !!expandedNotes[key];
                      return (
                        <React.Fragment key={key}>
                          <tr>
                            <td className="text-nowrap">{formatDateTime(note.noteDateTime, note.createdDate)}</td>
                            <td className="fw-semibold">{note.subject}</td>
                            <td>{note.prescription || <span className="text-secondary">Not recorded</span>}</td>
                            <td>
                              <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => toggleNote(index)}>
                                {expanded ? 'Less...' : 'More...'}
                              </button>
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="note-detail-row">
                              <td colSpan="4" className="pt-0 border-0">
                                <textarea
                                  className="form-control"
                                  rows="4"
                                  readOnly
                                  value={note.noteText || ''}
                                  aria-label={`Clinical note for ${note.subject || 'entry'}`}
                                />
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    </tbody>
                  </table>
                </div>

                <div className="alert alert-warning mb-0">
                  Read-only patient view: there are no save, edit, delete or note-entry controls on this screen.
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function OfficeClinicianScreen({ selectedOfficeId = '' }) {
  const [appointments, setAppointments] = useState([]);
  const [page, setPage] = useState(0);
  const [pageInfo, setPageInfo] = useState(readPagedPayload([]));
  const [selectedId, setSelectedId] = useState(null);
  const [prescription, setPrescription] = useState('');
  const [noteSubject, setNoteSubject] = useState('');
  const [noteDateTime, setNoteDateTime] = useState(() => new Date().toISOString().slice(0, 16));
  const [notePrescription, setNotePrescription] = useState('');
  const [noteText, setNoteText] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  async function loadAppointments() {
    setBusy(true);
    setError('');
    try {
      const data = await apiFetch(pagePath(withOfficeQuery('/api/office/appointments', selectedOfficeId), page), { method: 'GET' });
      const pagePayload = readPagedPayload(data);
      setAppointments(pagePayload.content);
      setPageInfo(pagePayload);
      const nextSelected = pagePayload.content.find(item => item.id === selectedId) ?? pagePayload.content[0] ?? null;
      setSelectedId(nextSelected?.id ?? null);
      setPrescription(nextSelected?.prescription ?? '');
    } catch (err) {
      setError('Could not load office appointment documents.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    loadAppointments();
  }, [selectedOfficeId, page]);

  const selectedAppointment = appointments.find(item => item.id === selectedId) ?? null;

  function formatDate(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`));
  }

  function formatDateTime(value, fallbackDate) {
    if (value) {
      return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
    }
    return formatDate(fallbackDate);
  }

  function selectAppointment(appointment) {
    setSelectedId(appointment.id);
    setPrescription(appointment.prescription ?? '');
    setNoteSubject('');
    setNotePrescription('');
    setNoteText('');
    setMessage('');
    setError('');
  }

  async function saveClinicalDocument(event) {
    event.preventDefault();
    if (!selectedAppointment) return;

    setMessage('');
    setError('');

    try {
      const updated = await apiFetch(`/api/office/appointments/${encodeURIComponent(selectedAppointment.id)}/clinical`, {
        method: 'PUT',
        body: JSON.stringify({
          prescription,
          noteDateTime,
          noteSubject,
          noteText,
          notePrescription
        })
      });

      setAppointments(appointments.map(item => item.id === updated.id ? updated : item));
      setSelectedId(updated.id);
      setPrescription(updated.prescription ?? '');
      setNoteSubject('');
      setNotePrescription('');
      setNoteText('');
      setMessage('Current prescription and clinical note saved for this office appointment.');
    } catch (err) {
      setError('Could not save the clinical document. Check that this patient belongs to your office.');
    }
  }

  return (
    <section className="row g-4">
      <div className="col-xl-5">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-header bg-white py-3 d-flex justify-content-between align-items-center">
            <h2 className="h5 fw-bold mb-0">Office patient appointments</h2>
            <span className="badge text-bg-info">OFFICE</span>
          </div>
          <div className="card-body">
            <p className="text-secondary">Clinicians can update the prescription and add clinical notes only for patients attached to their own office.</p>
            {busy && <div className="alert alert-secondary">Loading appointments...</div>}
            {error && <div className="alert alert-danger">{error}</div>}
            {!busy && appointments.length === 0 && <div className="alert alert-info">No appointments are available for this office.</div>}

            <div className="list-group appointment-list scrollable-list-50">
              {appointments.map(appointment => (
                <button
                  type="button"
                  key={appointment.id}
                  className={`list-group-item list-group-item-action ${selectedAppointment?.id === appointment.id ? 'active' : ''}`}
                  onClick={() => selectAppointment(appointment)}
                >
                  <div className="d-flex justify-content-between gap-3">
                    <strong>{formatDate(appointment.appointmentDate)}</strong>
                    <span>{appointment.appointmentTime}</span>
                  </div>
                  <div>{appointment.patientDisplayName || appointment.patientUsername}</div>
                  <div className="small opacity-75">{appointment.appointmentType} · {appointment.clinician}</div>
                  {appointment.patientTelephone && <div className="small opacity-75">Tel: {appointment.patientTelephone}</div>}
                </button>
              ))}
            </div>
            <PaginationControls pageInfo={pageInfo} onPageChange={setPage} />
          </div>
        </div>
      </div>

      <div className="col-xl-7">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-header bg-white py-3">
            <h2 className="h5 fw-bold mb-0">Current prescription and clinical notes</h2>
          </div>
          <div className="card-body">
            {!selectedAppointment && <div className="alert alert-info">Select an appointment to enter prescription and notes.</div>}
            {message && <div className="alert alert-success">{message}</div>}

            {selectedAppointment && (
              <form onSubmit={saveClinicalDocument}>
                <div className="row g-3 mb-3">
                  <div className="col-md-6">
                    <div className="document-field">
                      <div className="small text-secondary">Patient</div>
                      <div className="fw-semibold">{selectedAppointment.patientDisplayName || selectedAppointment.patientUsername}</div>
                      <div className="small text-secondary">Username: {selectedAppointment.patientUsername}</div>
                      {selectedAppointment.patientTelephone && <div className="small text-secondary">Tel: {selectedAppointment.patientTelephone}</div>}
                    </div>
                  </div>
                  <div className="col-md-6">
                    <div className="document-field">
                      <div className="small text-secondary">Appointment / clinician</div>
                      <div className="fw-semibold">{formatDate(selectedAppointment.appointmentDate)} at {selectedAppointment.appointmentTime}</div>
                      <div>{selectedAppointment.clinician}</div>
                    </div>
                  </div>
                </div>

                <label className="form-label">Current prescription</label>
                <textarea className="form-control mb-3" rows="3" value={prescription} onChange={event => setPrescription(event.target.value)} placeholder="Enter spectacle/contact lens prescription or no-change note" />

                <div className="row g-3">
                  <div className="col-md-4">
                    <label className="form-label">Note date/time</label>
                    <input className="form-control" type="datetime-local" value={noteDateTime} onChange={event => setNoteDateTime(event.target.value)} />
                  </div>
                  <div className="col-md-8">
                    <label className="form-label">Subject heading</label>
                    <input className="form-control" value={noteSubject} onChange={event => setNoteSubject(event.target.value)} placeholder="e.g. Refraction completed" />
                  </div>
                </div>

                <label className="form-label mt-3">Prescription resulting from this visit</label>
                <textarea className="form-control" rows="3" value={notePrescription} onChange={event => setNotePrescription(event.target.value)} placeholder="Enter the prescription resulting from this appointment; encrypted at rest" />

                <label className="form-label mt-3">Clinical note</label>
                <textarea className="form-control" rows="5" value={noteText} onChange={event => setNoteText(event.target.value)} placeholder="Enter the clinical note for this appointment" />

                {selectedAppointment.notes?.length > 0 && (
                  <div className="mt-4">
                    <h3 className="h6 fw-bold">Existing appointment notes</h3>
                    <div className="table-responsive small">
                      <table className="table table-sm align-middle">
                        <thead><tr><th>Date/time</th><th>Subject</th><th>Prescription from visit</th><th>Note</th></tr></thead>
                        <tbody>
                        {selectedAppointment.notes.map((note, index) => (
                          <React.Fragment key={`${selectedAppointment.id}-office-note-${index}`}>
                            <tr>
                              <td className="text-nowrap">{formatDateTime(note.noteDateTime, note.createdDate)}</td>
                              <td className="fw-semibold">{note.subject}</td>
                              <td>{note.prescription || <span className="text-secondary">Not recorded</span>}</td>
                              <td className="text-secondary">Shown below</td>
                            </tr>
                            <tr className="note-detail-row">
                              <td colSpan="4" className="pt-0 border-0">
                                <textarea
                                  className="form-control form-control-sm"
                                  rows="4"
                                  readOnly
                                  value={note.noteText || ''}
                                  aria-label={`Clinical note for ${note.subject || 'entry'}`}
                                />
                              </td>
                            </tr>
                          </React.Fragment>
                        ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="d-flex gap-2 mt-3">
                  <button className="btn btn-success">Save current prescription / add note</button>
                  <button type="button" className="btn btn-outline-secondary" onClick={loadAppointments}>Reload</button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function OfficeAdminScreen({ session, selectedOfficeId = '' }) {
  const today = new Date().toISOString().slice(0, 10);
  const blankForm = {
    patientUsername: '',
    appointmentDate: today,
    appointmentTime: '09:00',
    appointmentType: 'Sight test and refraction',
    clinicianUsername: ''
  };

  const [appointments, setAppointments] = useState([]);
  const [page, setPage] = useState(0);
  const [pageInfo, setPageInfo] = useState(readPagedPayload([]));
  const [form, setForm] = useState(blankForm);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ appointmentDate: today, appointmentTime: '09:00', appointmentType: '', clinicianUsername: '' });
  const [patient, setPatient] = useState(null);
  const [editOptions, setEditOptions] = useState([]);
  const [editOptionsMessage, setEditOptionsMessage] = useState('');
  const patientLookupSequence = useRef(0);
  const editLookupSequence = useRef(0);
  const [movePatient, setMovePatient] = useState({ username: '', targetOfficeId: '' });
  const [moveClinician, setMoveClinician] = useState({ username: '', targetOfficeId: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [patientLookupMessage, setPatientLookupMessage] = useState('');
  const [patientLookupBusy, setPatientLookupBusy] = useState(false);
  const [busy, setBusy] = useState(true);

  async function loadAppointments() {
    setBusy(true);
    setError('');
    try {
      const data = await apiFetch(pagePath(withOfficeQuery('/api/office-admin/appointments', selectedOfficeId), page), { method: 'GET' });
      const pagePayload = readPagedPayload(data);
      setAppointments(pagePayload.content);
      setPageInfo(pagePayload);
    } catch (err) {
      setError('Could not load office appointments.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    loadAppointments();
  }, [selectedOfficeId, page]);

  function formatDate(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`));
  }

  function changePatient(username) {
    patientLookupSequence.current++;
    setPatientLookupBusy(false);
    setPatientLookupMessage('');
    setPatient(null);
    setForm(current => ({ ...current, patientUsername: username, clinicianUsername: '' }));
  }

  function bookingOptions(username, officeId) {
    return apiFetch(withOfficeQuery(`/api/office-admin/patients/${encodeURIComponent(username)}`, officeId), { method: 'GET' });
  }

  async function lookupPatient() {
    const username = form.patientUsername.trim();
    if (!username) return;
    const lookup = ++patientLookupSequence.current;
    setPatientLookupMessage('');
    setPatient(null);
    setForm(current => ({ ...current, clinicianUsername: '' }));
    setPatientLookupBusy(true);
    setError('');
    try {
      const details = await bookingOptions(username, selectedOfficeId);
      if (lookup !== patientLookupSequence.current) return;
      setPatient(details);
      setPatientLookupMessage(details.clinicians.length
        ? 'Patient found. Select a clinician from their clinic.'
        : 'No users with the OFFICE role are assigned to this clinic.');
    } catch (err) {
      if (lookup === patientLookupSequence.current) setError(err.message);
    } finally {
      if (lookup === patientLookupSequence.current) setPatientLookupBusy(false);
    }
  }

  async function createAppointment(event) {
    event.preventDefault();
    if (!patient || !form.clinicianUsername) return;
    setMessage('');
    setError('');
    try {
      await apiFetch('/api/office-admin/appointments', { method: 'POST', body: JSON.stringify({
        ...form, patientUsername: patient.username, officeId: patient.officeId
      }) });
      changePatient('');
      setForm({ ...blankForm, appointmentDate: form.appointmentDate });
      setMessage('Appointment created. OFFICE clinicians can now enter the prescription and notes.');
      await loadAppointments();
    } catch (err) {
      setError(err.message);
    }
  }

  async function startEdit(appointment) {
    const lookup = ++editLookupSequence.current;
    setEditOptions([]);
    setEditOptionsMessage('Loading eligible clinicians…');
    setEditingId(appointment.id);
    setEditForm({
      appointmentDate: appointment.appointmentDate ?? today,
      appointmentTime: appointment.appointmentTime ?? '09:00',
      appointmentType: appointment.appointmentType ?? '',
      clinicianUsername: ''
    });
    setMessage('');
    setError('');
    try {
      const details = await bookingOptions(appointment.patientUsername, appointment.officeId);
      if (lookup !== editLookupSequence.current) return;
      setEditOptions(details.clinicians);
      setEditOptionsMessage(details.clinicians.length ? '' : 'No eligible clinicians at this clinic.');
    } catch (err) {
      if (lookup === editLookupSequence.current) {
        setEditOptionsMessage('Clinician options unavailable. You can still keep the current clinician.');
      }
    }
  }

  async function saveAppointmentAdmin(event) {
    event.preventDefault();
    if (!editingId) return;
    setMessage('');
    setError('');
    try {
      await apiFetch(`/api/office-admin/appointments/${encodeURIComponent(editingId)}/admin`, {
        method: 'PUT',
        body: JSON.stringify({ ...editForm, clinicianUsername: editForm.clinicianUsername || undefined })
      });
      setEditingId(null);
      setMessage('Appointment updated.');
      await loadAppointments();
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteAppointment(id) {
    if (!confirm('Remove this appointment?')) return;
    setMessage('');
    setError('');
    try {
      await apiFetch(`/api/office-admin/appointments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setMessage('Appointment removed.');
      await loadAppointments();
    } catch (err) {
      setError('Could not remove appointment.');
    }
  }

  async function movePatientOffice(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    try {
      const result = await apiFetch(`/api/office-admin/patients/${encodeURIComponent(movePatient.username)}/office`, {
        method: 'PUT',
        body: JSON.stringify({ targetOfficeId: movePatient.targetOfficeId })
      });
      setMessage(`Patient ${result.username} moved to ${result.officeId}. Existing appointment documents moved too.`);
      setMovePatient({ username: '', targetOfficeId: '' });
      await loadAppointments();
    } catch (err) {
      setError('Could not move patient. Check username, source office and target office id.');
    }
  }

  async function moveClinicianOffice(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    try {
      const result = await apiFetch(`/api/office-admin/clinicians/${encodeURIComponent(moveClinician.username)}/office`, {
        method: 'PUT',
        body: JSON.stringify({ targetOfficeId: moveClinician.targetOfficeId })
      });
      setMessage(`Clinician/staff user ${result.username} moved to ${result.officeId}.`);
      setMoveClinician({ username: '', targetOfficeId: '' });
    } catch (err) {
      setError('Could not move clinician. Check username, source office and target office id.');
    }
  }

  return (
    <>
    <section className="row g-4">
      <div className="col-xl-4">
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-header bg-white py-3 d-flex justify-content-between align-items-center">
            <h2 className="h5 fw-bold mb-0">Create appointment</h2>
            <span className="badge text-bg-warning">OFFICE_ADMIN</span>
          </div>
          <div className="card-body">
            <p className="text-secondary">Office admin creates appointments and assigns the clinician. Non-HQ users are restricted to their own office.</p>
            {message && <div className="alert alert-success">{message}</div>}
            {error && <div className="alert alert-danger">{error}</div>}
            <form onSubmit={createAppointment}>
              <label className="form-label">Patient username</label>
              <div className="input-group mb-2">
                <input className="form-control" value={form.patientUsername} onChange={event => changePatient(event.target.value)} required />
                <button type="button" className="btn btn-outline-primary" onClick={lookupPatient} disabled={patientLookupBusy || !form.patientUsername.trim()}>{patientLookupBusy ? 'Loading...' : 'Lookup'}</button>
              </div>
              {patientLookupMessage && <div className="form-text text-success mb-2">{patientLookupMessage}</div>}
              <label className="form-label">Patient display name</label>
              <input className="form-control mb-2" value={patient?.displayName ?? ''} readOnly placeholder="Populated by lookup" />
              <label className="form-label">Patient telephone</label>
              <input className="form-control mb-2" value={patient?.telephone ?? ''} readOnly placeholder="Populated by lookup" />
              <label className="form-label">Patient's clinic</label>
              <input className="form-control mb-2" value={patient?.clinicName ?? ''} readOnly placeholder="Populated by lookup" />
              <div className="row g-2">
                <div className="col-md-7"><label className="form-label">Appointment date</label><input className="form-control mb-2" type="date" value={form.appointmentDate} onChange={event => setForm({ ...form, appointmentDate: event.target.value })} required /></div>
                <div className="col-md-5"><label className="form-label">Time</label><input className="form-control mb-2" type="time" value={form.appointmentTime} onChange={event => setForm({ ...form, appointmentTime: event.target.value })} required /></div>
              </div>
              <label className="form-label">Appointment type</label>
              <input className="form-control mb-2" value={form.appointmentType} onChange={event => setForm({ ...form, appointmentType: event.target.value })} required />
              <label className="form-label" htmlFor="booking-clinician">Clinician</label>
              <select id="booking-clinician" className="form-select mb-3" value={form.clinicianUsername}
                onChange={event => setForm({ ...form, clinicianUsername: event.target.value })}
                disabled={!patient?.clinicians.length} required>
                <option value="">{patient ? 'Select a clinician' : 'Look up the patient first'}</option>
                {(patient?.clinicians ?? []).map(option => <option key={option.username} value={option.username}>{option.displayName} ({option.username})</option>)}
              </select>
              <button className="btn btn-success w-100" disabled={!patient || !form.clinicianUsername}>Create appointment</button>
            </form>
          </div>
        </div>

        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white py-3"><h2 className="h5 fw-bold mb-0">Move people between practices</h2></div>
          <div className="card-body">
            <form onSubmit={movePatientOffice} className="mb-4">
              <h3 className="h6 fw-bold">Move patient</h3>
              <input className="form-control mb-2" placeholder="Patient username" value={movePatient.username} onChange={event => setMovePatient({ ...movePatient, username: event.target.value })} required />
              <input className="form-control mb-2" placeholder="Target office id" value={movePatient.targetOfficeId} onChange={event => setMovePatient({ ...movePatient, targetOfficeId: event.target.value })} required />
              <button className="btn btn-outline-primary w-100">Move patient</button>
            </form>
            <form onSubmit={moveClinicianOffice}>
              <h3 className="h6 fw-bold">Move clinician/staff user</h3>
              <input className="form-control mb-2" placeholder="Clinician username" value={moveClinician.username} onChange={event => setMoveClinician({ ...moveClinician, username: event.target.value })} required />
              <input className="form-control mb-2" placeholder="Target office id" value={moveClinician.targetOfficeId} onChange={event => setMoveClinician({ ...moveClinician, targetOfficeId: event.target.value })} required />
              <button className="btn btn-outline-primary w-100">Move clinician</button>
            </form>
          </div>
        </div>
      </div>

      <div className="col-xl-8">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-header bg-white py-3"><h2 className="h5 fw-bold mb-0">Office appointment list</h2></div>
          <div className="card-body">
            {busy && <div className="alert alert-secondary">Loading appointments...</div>}
            <div className="table-responsive scrollable-list-50">
              <table className="table align-middle">
                <thead><tr><th>Date</th><th>Patient</th><th>Telephone</th><th>Office</th><th>Clinician</th><th>Current prescription status</th><th className="text-end">Actions</th></tr></thead>
                <tbody>
                {appointments.map(appointment => (
                  <React.Fragment key={appointment.id}>
                    <tr>
                      <td className="text-nowrap">{formatDate(appointment.appointmentDate)} {appointment.appointmentTime}</td>
                      <td><div className="fw-semibold">{appointment.patientDisplayName || appointment.patientUsername}</div><div className="small text-secondary">{appointment.patientUsername}</div></td>
                      <td>{appointment.patientTelephone || <span className="text-secondary">Not held</span>}</td>
                      <td>{appointment.officeId}</td>
                      <td>{appointment.clinician}</td>
                      <td>{appointment.prescription && !appointment.prescription.includes('not yet') ? <span className="badge text-bg-success">Entered</span> : <span className="badge text-bg-secondary">Waiting for OFFICE</span>}</td>
                      <td className="text-end text-nowrap"><button className="btn btn-outline-primary btn-sm me-2" onClick={() => startEdit(appointment)}>Edit</button><button className="btn btn-outline-danger btn-sm" onClick={() => deleteAppointment(appointment.id)}>Remove</button></td>
                    </tr>
                    {editingId === appointment.id && (
                      <tr><td colSpan="7">
                        <form className="row g-2 align-items-end bg-light p-3 rounded" onSubmit={saveAppointmentAdmin}>
                          <div className="col-md-3"><label className="form-label">Reschedule date</label><input className="form-control" type="date" value={editForm.appointmentDate} onChange={event => setEditForm({ ...editForm, appointmentDate: event.target.value })} /></div>
                          <div className="col-md-2"><label className="form-label">Time</label><input className="form-control" type="time" value={editForm.appointmentTime} onChange={event => setEditForm({ ...editForm, appointmentTime: event.target.value })} /></div>
                          <div className="col-md-3"><label className="form-label">Type</label><input className="form-control" value={editForm.appointmentType} onChange={event => setEditForm({ ...editForm, appointmentType: event.target.value })} /></div>
                          <div className="col-md-2"><label className="form-label" htmlFor="edit-booking-clinician">Clinician</label>
                            <select id="edit-booking-clinician" className="form-select" value={editForm.clinicianUsername} onChange={event => setEditForm({ ...editForm, clinicianUsername: event.target.value })}>
                              <option value="">Keep {appointment.clinician || 'current clinician'}</option>
                              {editOptions.map(option => <option key={option.username} value={option.username}>{option.displayName} ({option.username})</option>)}
                            </select>
                            {editOptionsMessage && <div className="form-text">{editOptionsMessage}</div>}
                          </div>
                          <div className="col-md-2 d-flex gap-2"><button className="btn btn-success">Save</button><button type="button" className="btn btn-outline-secondary" onClick={() => setEditingId(null)}>Cancel</button></div>
                        </form>
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
                </tbody>
              </table>
            </div>
            <PaginationControls pageInfo={pageInfo} onPageChange={setPage} />
          </div>
        </div>
      </div>
    </section>
    <AdminPanel
      session={session}
      title="OFFICE_ADMIN user administration - Patient / Office roles"
      managedRoles={OFFICE_ADMIN_MANAGED_ROLES}
      endpointBase="/api/office-admin/users"
      selectedOfficeId={selectedOfficeId}
      defaultOfficeId={selectedOfficeId || session.officeId}
    />
    </>
  );
}

function HqScreen({ onOfficesChanged = () => {} }) {
  const blankOffice = { officeId: '', username: '', password: '', displayName: '', address: '', telephone: '', email: '' };
  const [offices, setOffices] = useState([]);
  const [page, setPage] = useState(0);
  const [pageInfo, setPageInfo] = useState(readPagedPayload([]));
  const [form, setForm] = useState(blankOffice);
  const [movePractice, setMovePractice] = useState({ fromOfficeId: '', toOfficeId: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  async function loadOffices() {
    setBusy(true);
    setError('');
    try {
      const data = await apiFetch(pagePath('/api/hq/offices', page), { method: 'GET' });
      const pagePayload = readPagedPayload(data);
      setOffices(pagePayload.content);
      setPageInfo(pagePayload);
    } catch (err) {
      setError('Could not load offices.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { loadOffices(); }, [page]);

  async function createOffice(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    try {
      await apiFetch('/api/hq/offices', { method: 'POST', body: JSON.stringify(form) });
      setForm(blankOffice);
      setMessage('Office created. SUPER can now choose it as the active office context.');
      await loadOffices();
      await onOfficesChanged();
    } catch (err) {
      setError('Could not create office. Check office id, username and password are unique and complete.');
    }
  }

  async function deleteOffice(officeId) {
    if (!confirm(`Delete office ${officeId}? Existing patients and appointments keep their officeId unless you move them first.`)) return;
    setMessage('');
    setError('');
    try {
      await apiFetch(`/api/hq/offices/${encodeURIComponent(officeId)}`, { method: 'DELETE' });
      setMessage(`${officeId} deleted.`);
      await loadOffices();
      await onOfficesChanged();
    } catch (err) {
      setError(`Could not delete ${officeId}.`);
    }
  }

  async function movePracticePatients(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    try {
      const result = await apiFetch('/api/hq/offices/move-patients', {
        method: 'POST',
        body: JSON.stringify(movePractice)
      });
      setMessage(`Moved ${result.patientsMoved} patients, ${result.cliniciansMoved} clinicians/staff users and ${result.appointmentsMoved} appointments from ${result.fromOfficeId} to ${result.toOfficeId}. The old office was left in place for manual review/deletion.`);
      setMovePractice({ fromOfficeId: '', toOfficeId: '' });
      await loadOffices();
      await onOfficesChanged();
    } catch (err) {
      setError('Could not move patients. Check both offices exist and are different.');
    }
  }

  return (
    <section className="row g-4">
      <div className="col-xl-4">
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-header bg-white py-3 d-flex justify-content-between align-items-center"><h2 className="h5 fw-bold mb-0">Add office</h2><span className="badge text-bg-dark">HQ</span></div>
          <div className="card-body">
            <p className="text-secondary">HQ creates office accounts. Address and telephone are encrypted at rest; office id remains plaintext for routing, sorting and access checks.</p>
            {message && <div className="alert alert-success">{message}</div>}
            {error && <div className="alert alert-danger">{error}</div>}
            <form onSubmit={createOffice}>
              <label className="form-label">Office / clinic id</label><input className="form-control mb-2" value={form.officeId} onChange={event => setForm({ ...form, officeId: event.target.value })} placeholder="goole" required />
              <label className="form-label">Office username</label><input className="form-control mb-2" value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} placeholder="goole-office" required />
              <label className="form-label">Office password</label><input className="form-control mb-2" type="password" value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} required />
              <label className="form-label">Display name</label><input className="form-control mb-2" value={form.displayName} onChange={event => setForm({ ...form, displayName: event.target.value })} placeholder="Goole Ophthalmic Clinic" />
              <label className="form-label">Address</label><textarea className="form-control mb-2" rows="3" value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} />
              <label className="form-label">Telephone</label><input className="form-control mb-2" value={form.telephone} onChange={event => setForm({ ...form, telephone: event.target.value })} />
              <label className="form-label">Email</label><input className="form-control mb-3" type="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
              <button className="btn btn-success w-100">Add office</button>
            </form>
          </div>
        </div>

        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white py-3"><h2 className="h5 fw-bold mb-0">Move practice patients and clinicians</h2></div>
          <div className="card-body">
            <p className="text-secondary">Move all patients, office clinicians/staff and appointment documents from one practice to another. The old office record is not deleted automatically; delete it manually after checking the move.</p>
            <form onSubmit={movePracticePatients}>
              <label className="form-label">From office</label>
              <select className="form-select mb-2" value={movePractice.fromOfficeId} onChange={event => setMovePractice({ ...movePractice, fromOfficeId: event.target.value })} required>
                <option value="">Choose source office...</option>
                {offices.map(office => <option key={office.officeId} value={office.officeId}>{office.officeId} — {office.displayName}</option>)}
              </select>
              <label className="form-label">To office</label>
              <select className="form-select mb-2" value={movePractice.toOfficeId} onChange={event => setMovePractice({ ...movePractice, toOfficeId: event.target.value })} required>
                <option value="">Choose target office...</option>
                {offices.map(office => <option key={office.officeId} value={office.officeId}>{office.officeId} — {office.displayName}</option>)}
              </select>
              <div className="alert alert-warning small mb-3">The old office will remain after the move. Delete it manually from the office list once you have checked the transfer.</div>
              <button className="btn btn-outline-primary w-100">Move patients and clinicians</button>
            </form>
          </div>
        </div>
      </div>

      <div className="col-xl-8">
        <div className="card border-0 shadow-sm h-100">
          <div className="card-header bg-white py-3"><h2 className="h5 fw-bold mb-0">Office list</h2></div>
          <div className="card-body">
            {busy && <div className="alert alert-secondary">Loading offices...</div>}
            <div className="table-responsive scrollable-list-50">
              <table className="table align-middle">
                <thead><tr><th>Office</th><th>Login username</th><th>Address</th><th>Telephone</th><th>Email</th><th className="text-end">Actions</th></tr></thead>
                <tbody>{offices.map(office => (<tr key={office.officeId}><td><div className="fw-semibold">{office.displayName || office.officeId}</div><div className="small text-secondary">{office.officeId}</div></td><td>{office.username}</td><td>{office.address || <span className="text-secondary">Not held</span>}</td><td>{office.telephone || <span className="text-secondary">Not held</span>}</td><td>{office.email || <span className="text-secondary">Not held</span>}</td><td className="text-end"><button className="btn btn-outline-danger btn-sm" onClick={() => deleteOffice(office.officeId)}>Delete</button></td></tr>))}</tbody>
              </table>
            </div>
            <PaginationControls pageInfo={pageInfo} onPageChange={setPage} />
            <div className="alert alert-secondary mb-0 mt-3">For practice closure, use “Move practice patients and clinicians” first so patient accounts, clinician/staff users and appointment documents transfer to the new office. Then delete the old office manually.</div>
          </div>
        </div>
      </div>
    </section>
  );
}

function SuperScreen({ session }) {
  return (
    <section className="row g-4">
      <div className="col-12">
        <div className="card border-0 shadow-sm super-overview-card">
          <div className="card-body p-4">
            <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
              <div>
                <div className="text-uppercase small fw-semibold text-primary mb-1">System administration</div>
                <h2 className="h3 fw-bold mb-2">SUPER control centre</h2>
                <p className="text-secondary mb-0">Manage system-wide accounts and review persisted security activity.</p>
              </div>
              <span className="badge text-bg-dark rounded-pill px-3 py-2">SUPER only</span>
            </div>
            <div className="row g-3">
              <div className="col-md-4">
                <div className="super-summary-item h-100">
                  <div className="fw-semibold mb-1">User administration</div>
                  <div className="small text-secondary">Create accounts, assign roles and manage verified contact details.</div>
                </div>
              </div>
              <div className="col-md-4">
                <div className="super-summary-item h-100">
                  <div className="fw-semibold mb-1">Security audit</div>
                  <div className="small text-secondary">Review the complete, newest-first MongoDB audit trail.</div>
                </div>
              </div>
              <div className="col-md-4">
                <div className="super-summary-item h-100">
                  <div className="fw-semibold mb-1">Offline key maintenance</div>
                  <div className="small text-secondary">Key and salt rotation is performed with the separate maintenance utility while every backend is stopped.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="col-12 super-admin-panel">
        <AdminPanel session={session} title="User and role administration" />
      </div>
      <div className="col-12">
        <AuditLogPanel />
      </div>
    </section>
  );
}

function AuditLogPanel() {
  const [events, setEvents] = useState([]);
  const [page, setPage] = useState(0);
  const [pageInfo, setPageInfo] = useState(readPagedPayload([]));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [refreshNumber, setRefreshNumber] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadAuditEvents() {
      setBusy(true);
      setError('');
      try {
        const data = await apiFetch(pagePath('/api/admin/audit-events', page), { method: 'GET' });
        if (cancelled) return;
        const pagePayload = readPagedPayload(data);
        setEvents(pagePayload.content);
        setPageInfo(pagePayload);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load the audit log.');
      } finally {
        if (!cancelled) setBusy(false);
      }
    }

    loadAuditEvents();
    return () => { cancelled = true; };
  }, [page, refreshNumber]);

  function formatAuditTimestamp(value) {
    if (!value) return 'Not recorded';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('en-GB',{
	  day: '2-digit',
	  month: 'short',
	  year: 'numeric',
	  hour: '2-digit',
	  minute: '2-digit',
	  second: '2-digit',
	  timeZoneName: 'short'
	}).format(date);
  }

  function displayValue(value) {
    return value === null || value === undefined || value === ''
      ? <span className="text-secondary">Not recorded</span>
      : value;
  }

  function displayDetails(details) {
    const entries = Object.entries(details ?? {});
    if (entries.length === 0) return <span className="text-secondary">None</span>;
    return (
      <dl className="audit-details mb-0">
        {entries.map(([key, value]) => (
          <React.Fragment key={key}>
            <dt>{key}</dt>
            <dd>{displayValue(value)}</dd>
          </React.Fragment>
        ))}
      </dl>
    );
  }

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-header bg-white py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div>
          <h2 className="h4 fw-bold mb-1">Security audit log</h2>
          <div className="small text-secondary">Newest events first. Every field stored in MongoDB is shown.</div>
        </div>
        <button className="btn btn-outline-primary btn-sm" disabled={busy} onClick={() => setRefreshNumber(value => value + 1)}>
          {busy ? 'Loading...' : 'Refresh'}
        </button>
      </div>
      <div className="card-body">
        {error && <div className="alert alert-danger">{error}</div>}
        {!busy && !error && events.length === 0 && <div className="alert alert-info">No persisted audit events were found.</div>}
        <div className="table-responsive audit-log-table-container">
          <table className="table table-striped table-hover align-top audit-log-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Event type</th>
                <th>Actor</th>
                <th>Target</th>
                <th>Client IP</th>
                <th>Success</th>
                <th>Reason</th>
                <th>User agent</th>
                <th>Details</th>
                <th>MongoDB ID</th>
              </tr>
            </thead>
            <tbody>
              {events.map(event => (
                <tr key={event.id}>
                  <td className="text-nowrap">{formatAuditTimestamp(event.timestamp)}</td>
                  <td className="fw-semibold">{displayValue(event.eventType)}</td>
                  <td>{displayValue(event.actor)}</td>
                  <td>{displayValue(event.target)}</td>
                  <td className="text-nowrap">{displayValue(event.clientIp)}</td>
                  <td><span className={`badge ${event.success ? 'text-bg-success' : 'text-bg-danger'}`}>{event.success ? 'Yes' : 'No'}</span></td>
                  <td>{displayValue(event.reason)}</td>
                  <td className="audit-long-value">{displayValue(event.userAgent)}</td>
                  <td className="audit-long-value">{displayDetails(event.details)}</td>
                  <td className="audit-id">{displayValue(event.id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationControls pageInfo={pageInfo} onPageChange={setPage} />
      </div>
    </div>
  );
}

function Metric({ title, value }) {
  return (
    <div className="col-md-3 col-6">
      <div className="metric-card border rounded-3 p-3 bg-light h-100">
        <div className="small text-secondary">{title}</div>
        <div className="h3 fw-bold mb-0">{value}</div>
      </div>
    </div>
  );
}

function AdminPanel({
  session,
  title = 'SUPER user administration - Patient / Office roles',
  managedRoles = APP_ROLES,
  endpointBase = '/api/admin/users',
  selectedOfficeId = '',
  defaultOfficeId = ''
}) {
  const isSuperAdministration = endpointBase === '/api/admin/users';
  const inheritedOfficeId = selectedOfficeId || defaultOfficeId || session.officeId || '';
  const blankForm = useMemo(() => ({ username: '', password: '', email: '', officeId: defaultOfficeId || '', displayName: '', telephone: '', roles: ['PATIENT'] }), [defaultOfficeId]);
  const [users, setUsers] = useState([]);
  const [officeOptions, setOfficeOptions] = useState([]);
  const [page, setPage] = useState(0);
  const [pageInfo, setPageInfo] = useState(readPagedPayload([]));
  const [form, setForm] = useState(blankForm);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function userAdminPath(suffix = '') {
    const path = `${endpointBase}${suffix}`;
    return selectedOfficeId ? withOfficeQuery(path, selectedOfficeId) : path;
  }

  async function loadUsers() {
    setError('');
    try {
      const data = await apiFetch(pagePath(userAdminPath(), page), { method: 'GET' });
      const pagePayload = readPagedPayload(data);
      setUsers(pagePayload.content);
      setPageInfo(pagePayload);
    } catch (err) {
      setError('Could not load users.');
    }
  }

  useEffect(() => {
    loadUsers();
  }, [page, endpointBase, selectedOfficeId]);

  useEffect(() => {
    if (!isSuperAdministration) return;
    apiFetch(pagePath('/api/hq/offices', 0), { method: 'GET' })
      .then(data => setOfficeOptions(readPagedPayload(data).content))
      .catch(() => setError('Could not load offices for user administration.'));
  }, [isSuperAdministration]);

  useEffect(() => {
    setForm(current => ({ ...current, officeId: defaultOfficeId || '' }));
  }, [defaultOfficeId]);

  function toggleRole(role) {
    const currentRoles = normaliseRoles(form.roles);
    const roles = currentRoles.includes(role)
      ? currentRoles.filter(item => item !== role)
      : [...currentRoles, role];

    setForm({ ...form, roles });
  }

  async function createUser(event) {
    event.preventDefault();
    setError('');
    setMessage('');

    try {
      await validatePasswordOnServer(form.password);

      await apiFetch(userAdminPath(), {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          officeId: isSuperAdministration ? form.officeId : undefined
        })
      });

      setForm(blankForm);
      setMessage('User created. If an email was entered, a verification email has been sent.');
      await loadUsers();
    } catch (err) {
      setError(err.message || 'Could not create user. Username may already exist.');
    }
  }

  async function saveRoles(username, roles) {
    setError('');
    setMessage('');

    try {
      await apiFetch(userAdminPath(`/${encodeURIComponent(username)}/roles`), {
        method: 'PUT',
        body: JSON.stringify({ roles })
      });

      setMessage(`Roles updated for ${username}.`);
      await loadUsers();
    } catch (err) {
      setError(`Could not update roles for ${username}.`);
    }
  }

  async function saveProfile(username, displayName, telephone, officeId) {
    setError('');
    setMessage('');

    try {
      const suffix = isSuperAdministration ? 'profile' : 'contact';
      await apiFetch(userAdminPath(`/${encodeURIComponent(username)}/${suffix}`), {
        method: 'PUT',
        body: JSON.stringify({
          displayName,
          telephone,
          ...(isSuperAdministration ? { officeId } : {})
        })
      });
      setMessage(`Name${isSuperAdministration ? ', telephone and office' : ' and telephone'} updated for ${username}.`);
      await loadUsers();
      return true;
    } catch (err) {
      setError(err.message || `Could not update details for ${username}.`);
      return false;
    }
  }

  async function proposeEmail(username, email) {
    setError('');
    setMessage('');

    try {
      await apiFetch(userAdminPath(`/${encodeURIComponent(username)}/email`), {
        method: 'PUT',
        body: JSON.stringify({ email })
      });

      setMessage(`Verification email sent to ${email}. It will only be saved after the link is clicked.`);
      await loadUsers();
    } catch (err) {
      setError(`Could not send verification email for ${username}.`);
    }
  }

  async function updatePassword(username, password) {
    setError('');
    setMessage('');

    try {
      await validatePasswordOnServer(password);

      await apiFetch(userAdminPath(`/${encodeURIComponent(username)}/password`), {
        method: 'PUT',
        body: JSON.stringify({ password })
      });

      setMessage(`Password updated for ${username}.`);
      return true;
    } catch (err) {
      setError(err.message || `Could not update password for ${username}.`);
      return false;
    }
  }

  async function deleteUser(username) {
    setError('');
    setMessage('');

    try {
      await apiFetch(userAdminPath(`/${encodeURIComponent(username)}`), { method: 'DELETE' });
      setMessage(`${username} deleted.`);
      await loadUsers();
    } catch (err) {
      setError(`Could not delete ${username}.`);
    }
  }

  return (
    <section className="mt-4">
      <div className="card border-0 shadow-sm">
        <div className="card-header bg-white py-3">
          <h2 className="h4 fw-bold mb-0">{title}</h2>
        </div>

        <div className="card-body">
          {error && <div className="alert alert-danger">{error}</div>}
          {message && <div className="alert alert-success">{message}</div>}

          <form className="row g-3 align-items-end mb-4" onSubmit={createUser}>
            <div className="col-md-2">
              <label className="form-label">Username</label>
              <input className="form-control" value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} required />
            </div>

            <div className="col-md-2">
              <label className="form-label">Password</label>
              <input className="form-control" type="password" value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} required />
            </div>

            <div className="col-md-2">
              <label className="form-label">Proposed email</label>
              <input className="form-control" type="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
            </div>

            <div className="col-md-2">
              <label className="form-label">Long name</label>
              <input className="form-control" value={form.displayName} onChange={event => setForm({ ...form, displayName: event.target.value })} />
            </div>

            <div className="col-md-2">
              <label className="form-label">Telephone</label>
              <input className="form-control" value={form.telephone} onChange={event => setForm({ ...form, telephone: event.target.value })} />
            </div>

            <div className="col-md-2">
              <label className="form-label">Office</label>
              {isSuperAdministration ? (
                <select className="form-select" value={form.officeId} onChange={event => setForm({ ...form, officeId: event.target.value })} required>
                  <option value="">Select an office</option>
                  {officeOptions.map(office => (
                    <option key={office.officeId} value={office.officeId}>{office.displayName || office.officeId} ({office.officeId})</option>
                  ))}
                </select>
              ) : (
                <input className="form-control" value={inheritedOfficeId} readOnly aria-label="Inherited office" />
              )}
              {!isSuperAdministration && <div className="form-text">{selectedOfficeId
                ? 'Uses the selected office context.'
                : 'Inherited from your office-admin account.'}</div>}
            </div>

            <div className="col-md-3">
              <label className="form-label">Roles</label>
              <div className="d-flex gap-3 flex-wrap">
                {managedRoles.map(role => (
                  <label className="form-check" key={role}>
                    <input className="form-check-input" type="checkbox" checked={form.roles.includes(role)} onChange={() => toggleRole(role)} />
                    <span className="form-check-label">{role}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="col-md-2"><button className="btn btn-success w-100">Add user</button></div>
          </form>

          <div className="table-responsive scrollable-list-50">
            <table className="table align-middle">
              <thead><tr><th>Username</th><th>Long name / telephone</th><th>Email</th><th>Office</th><th>Patient/office roles</th><th>New password</th><th className="text-end">Actions</th></tr></thead>
              <tbody>
              {users.map(user => (
                <UserRow key={user.id} user={user} currentUsername={session.username} managedRoles={managedRoles}
                  officeOptions={officeOptions} canEditOffice={isSuperAdministration}
                  onSaveProfile={saveProfile} onSaveRoles={saveRoles} onProposeEmail={proposeEmail}
                  onUpdatePassword={updatePassword} onDelete={deleteUser} />
              ))}
              </tbody>
            </table>
          </div>
          <PaginationControls pageInfo={pageInfo} onPageChange={setPage} />
        </div>
      </div>
    </section>
  );
}

function UserRow({ user, currentUsername, managedRoles = APP_ROLES, officeOptions = [], canEditOffice = false, onSaveProfile, onSaveRoles, onProposeEmail, onUpdatePassword, onDelete }) {
  const [roles, setRoles] = useState(normaliseRoles(user.roles ?? []));
  const [displayName, setDisplayName] = useState(user.displayName ?? '');
  const [telephone, setTelephone] = useState(user.telephone ?? '');
  const [officeId, setOfficeId] = useState(user.officeId ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [proposedEmail, setProposedEmail] = useState('');

  useEffect(() => {
    setRoles(normaliseRoles(user.roles ?? []));
    setDisplayName(user.displayName ?? '');
    setTelephone(user.telephone ?? '');
    setOfficeId(user.officeId ?? '');
  }, [user]);

  function toggle(role) {
    setRoles(roles.includes(role) ? roles.filter(item => item !== role) : [...roles, role]);
  }

  async function updatePassword() {
    if (!newPassword.trim()) return;
    const changed = await onUpdatePassword(user.username, newPassword);
    if (changed) {
      setNewPassword('');
    }
  }

  async function sendVerification() {
    if (!proposedEmail.trim()) return;
    await onProposeEmail(user.username, proposedEmail);
    setProposedEmail('');
  }

  return (
    <tr>
      <td className="fw-semibold">{user.username}</td>
      <td>
        <input className="form-control form-control-sm mb-2" value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="Long name" />
        <input className="form-control form-control-sm" value={telephone} onChange={event => setTelephone(event.target.value)} placeholder="Telephone" />
      </td>
      <td>
        <div>{user.email ? user.email : <span className="text-secondary">No verified email</span>}</div>
        {user.emailVerified && <span className="badge text-bg-success">verified</span>}
        {user.pendingEmail && <div className="small text-warning">Pending: {user.pendingEmail}</div>}
        <div className="input-group input-group-sm mt-2">
          <input className="form-control" type="email" placeholder="Propose email" value={proposedEmail} onChange={event => setProposedEmail(event.target.value)} />
          <button className="btn btn-outline-secondary" onClick={sendVerification} disabled={!proposedEmail.trim()}>Verify</button>
        </div>
      </td>
      <td>
        {canEditOffice ? (
          <select className="form-select form-select-sm" value={officeId} onChange={event => setOfficeId(event.target.value)} required>
            <option value="">Select an office</option>
            {officeOptions.map(office => (
              <option key={office.officeId} value={office.officeId}>{office.displayName || office.officeId} ({office.officeId})</option>
            ))}
          </select>
        ) : (
          user.officeId ? <span className="badge text-bg-light border">{user.officeId}</span> : <span className="text-secondary">No office</span>
        )}
      </td>
      <td>
        <div className="d-flex gap-3 flex-wrap">
          {managedRoles.map(role => (
            <label className="form-check mb-0" key={role}>
              <input className="form-check-input" type="checkbox" checked={roles.includes(role)} onChange={() => toggle(role)} />
              <span className="form-check-label">{role}</span>
            </label>
          ))}
        </div>
      </td>
      <td>
        <input className="form-control form-control-sm" type="password" placeholder="New password" value={newPassword} onChange={event => setNewPassword(event.target.value)} />
      </td>
      <td className="text-end text-nowrap">
        <button className="btn btn-outline-success btn-sm me-2" onClick={() => onSaveProfile(user.username, displayName, telephone, officeId)} disabled={canEditOffice && !officeId}>Save details</button>
        <button className="btn btn-outline-primary btn-sm me-2" onClick={() => onSaveRoles(user.username, roles)}>Save roles</button>
        <button className="btn btn-outline-secondary btn-sm me-2" onClick={updatePassword} disabled={!newPassword.trim()}>Update pw</button>
        <button className="btn btn-outline-danger btn-sm" disabled={user.username === currentUsername} onClick={() => onDelete(user.username)}>Delete</button>
      </td>
    </tr>
  );
}

function App() {
  const [route, setRoute] = useState(routeFromLocation());
  const [session, setSession] = useState(() => {
    const saved = sessionStorage.getItem('example-security-user');
    return saved ? JSON.parse(saved) : null;
  });

  useEffect(() => {
    if (!session && route.name === 'main') {
      apiFetch('/api/me')
        .then(user => {
          const nextSession = { username: user.username, roles: normaliseRoles(user.roles ?? []), officeId: user.officeId ?? '' };
          sessionStorage.setItem('example-security-user', JSON.stringify(nextSession));
          setSession(nextSession);
        })
        .catch(() => {
          sessionStorage.removeItem('example-security-user');
        });
    }
  }, [route.name]);

  function navigate(path) {
    window.history.pushState({}, '', path);
    setRoute(routeFromLocation());
  }

  function login(nextSession) {
    window.history.replaceState({}, '', '/');
    setRoute({ name: 'main', google: '' });
    sessionStorage.setItem('example-security-user', JSON.stringify(nextSession));
    sessionStorage.removeItem('example-security-session');
    setSession(nextSession);
  }

  function logout() {
    window.history.replaceState({}, '', '/');
    setRoute({ name: 'main', google: '' });
    sessionStorage.removeItem('example-security-user');
    sessionStorage.removeItem('example-security-session');
    setSession(null);
  }

  if (route.name === 'forgot') return <ForgotPasswordScreen onBackToLogin={() => navigate('/')} />;
  if (route.name === 'reset') return <ResetPasswordScreen token={route.token} onBackToLogin={() => navigate('/')} />;

  return session
    ? <Dashboard session={session} onLogout={logout} />
    : <LoginScreen onLogin={login} onForgotPassword={() => navigate('/forgot-password')} googleResult={route.google} />;
}

createRoot(document.getElementById('root')).render(<App />);
