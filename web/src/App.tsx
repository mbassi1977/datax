import { FormEvent, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { api, ApiError, Me, session, setUnauthorizedHandler, upload } from './api';
import { groupOrder, pages, resources } from './resources';
import type { NavItem } from './resources';
import { ImportsPage } from './ImportsPage';
import { ProfilesPage } from './ProfilesPage';
import { CatalogsPage } from './CatalogsPage';
import { AuditPage } from './AuditPage';
import { SettingsPage } from './SettingsPage';
import { MfaPanel } from './MfaPanel';
import { PhotoEditor } from './PhotoEditor';
import { TemplatesPage } from './TemplatesPage';
import { AuditsPage } from './AuditsPage';
import { SurveysPage } from './SurveysPage';
import { FindingsPage } from './FindingsPage';
import { setLocale } from './fmt';
import { AvatarGalleriesPage } from './AvatarGalleriesPage';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { can, Modal, ResourcePage } from './ResourcePage';
const SelloutPage = lazy(() => import('./sellout/SelloutPage').then((m) => ({ default: m.SelloutPage })));
const ProductsPage = lazy(() => import('./sellout/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const SelloutCatalogPage = lazy(() => import('./sellout/CatalogPage').then((m) => ({ default: m.SelloutCatalogPage })));

const useHash = () => {
  const [h, setH] = useState(location.hash.slice(2));
  useEffect(() => {
    const f = () => setH(location.hash.slice(2));
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return h;
};

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async () => {
    try { setMe(await api<Me>('GET', 'me')); } catch { setMe(null); session.setToken(null); }
    setReady(true);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { session.setToken(null); setMe(null); });
    if (session.token()) loadMe(); else setReady(true);
  }, [loadMe]);

  if (!ready) return <p className="center muted">Cargando…</p>;
  if (!me) return location.hash.startsWith('#/reset') ? <ResetPassword /> : <Login onDone={loadMe} />;
  if (me.settings?.security.mfa_required && !me.mfa?.enabled) return <ForcedMfa me={me} reload={loadMe} />;
  return <Shell me={me} reload={loadMe} />;
}

function ForcedMfa({ me, reload }: { me: Me; reload: () => void }) {
  const logout = async () => { try { await api('POST', 'auth/logout'); } catch { /* token ya inválido */ } session.setToken(null); location.reload(); };
  return (
    <main className="login">
      <div className="card pad wide-card">
        <h1>Verificación en dos pasos</h1>
        <MfaPanel me={me} reload={reload} forced />
        <div className="buttons left"><button onClick={logout}>Salir</button></div>
      </div>
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [tenant, setTenant] = useState(session.tenant());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);   // segundo paso (MFA)
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState(false);

  const finish = (token: string) => { session.setTenant(tenant); session.setProfile(null); session.setToken(token); onDone(); };

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (forgot) {
        await api('POST', 'auth/forgot-password', { tenant, email });
        setSent(true);
      } else if (challenge) {
        const r = await api<{ token: string }>('POST', 'auth/mfa', { mfa_token: challenge, ...(recovery ? { recovery_code: code } : { code }) });
        finish(r.token);
      } else {
        const r = await api<{ token?: string; mfa_required?: boolean; mfa_token?: string }>('POST', 'auth/login', { tenant, email, password });
        if (r.mfa_required && r.mfa_token) { setChallenge(r.mfa_token); setCode(''); } else finish(r.token!);
      }
    } catch (e2) {
      const ae = e2 as ApiError;
      setError(ae.message);
      if (challenge && ae.status === 401 && /venci/i.test(ae.message)) { setChallenge(null); setPassword(''); }
    } finally { setBusy(false); }
  };

  return (
    <main className="login">
      <form className="card" onSubmit={submit}>
        <h1>HRX</h1>
        <p className="muted">Plataforma de Gestión Organizacional</p>
        {forgot ? (
          sent ? <p className="ok">Si la cuenta existe, le enviamos un correo con las instrucciones. Revise también su carpeta de spam.</p> : (
            <>
              <p><strong>Recuperar contraseña</strong></p>
              <label><span>Organización cliente (tenant)</span><input value={tenant} onChange={(e) => setTenant(e.target.value)} required /></label>
              <label><span>Correo</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
            </>
          )
        ) : challenge ? (
          <>
            <p><strong>Verificación en dos pasos</strong></p>
            <label><span>{recovery ? 'Código de recuperación' : 'Código de 6 dígitos de su aplicación autenticadora'}</span>
              <input value={code} onChange={(e) => setCode(e.target.value)} required autoFocus autoComplete="one-time-code" inputMode={recovery ? 'text' : 'numeric'} /></label>
            <button type="button" className="link" onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>{recovery ? 'Usar el código de la aplicación' : 'No tengo mi teléfono: usar un código de recuperación'}</button>
          </>
        ) : (
          <>
            <label><span>Organización cliente (tenant)</span><input value={tenant} onChange={(e) => setTenant(e.target.value)} required /></label>
            <label><span>Correo</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
            <label><span>Contraseña</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        {!(forgot && sent) && <button className="primary" disabled={busy}>{busy ? 'Verificando…' : forgot ? 'Enviar instrucciones' : challenge ? 'Verificar' : 'Ingresar'}</button>}
        {!challenge && <button type="button" className="link" onClick={() => { setForgot(!forgot); setSent(false); setError(''); }}>{forgot ? 'Volver a ingresar' : '¿Olvidó su contraseña?'}</button>}
        {challenge && <button type="button" onClick={() => { setChallenge(null); setPassword(''); setError(''); }}>Volver</button>}
      </form>
    </main>
  );
}

/** Pantalla a la que llega el enlace del correo: #/reset?tenant=…&email=…&token=… */
function ResetPassword() {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api('POST', 'auth/reset-password', { tenant: q.get('tenant'), email: q.get('email'), token: q.get('token'), password, password_confirmation: confirmation });
      session.setTenant(q.get('tenant') ?? ''); setDone(true);
    } catch (e2) { const ae = e2 as ApiError; setError(Object.values(ae.errors ?? {}).flat().join(' ') || ae.message); } finally { setBusy(false); }
  };

  return (
    <main className="login">
      <form className="card" onSubmit={submit}>
        <h1>HRX</h1>
        {done ? (
          <>
            <p className="ok">Contraseña actualizada.</p>
            <button type="button" className="primary" onClick={() => { location.hash = ''; location.reload(); }}>Ir a ingresar</button>
          </>
        ) : (
          <>
            <p><strong>Elegir nueva contraseña</strong></p>
            <p className="muted">{q.get('email')}</p>
            <label><span>Nueva contraseña</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus autoComplete="new-password" /></label>
            <label><span>Repetir contraseña</span><input type="password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required autoComplete="new-password" /></label>
            {error && <p className="error">{error}</p>}
            <button className="primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
          </>
        )}
      </form>
    </main>
  );
}

const readOpenGroups = (): string[] => {
  try { return JSON.parse(localStorage.getItem('hrx_nav_groups') ?? 'null') ?? [groupOrder[0]]; } catch { return [groupOrder[0]]; }
};
const saveOpenGroups = (g: string[]) => { try { localStorage.setItem('hrx_nav_groups', JSON.stringify(g)); } catch { /* sin storage */ } return g; };
const readCollapsed = () => { try { return localStorage.getItem('hrx_nav_collapsed') === '1'; } catch { return false; } };

function Shell({ me, reload }: { me: Me; reload: () => void }) {
  const route = useHash();
  const [account, setAccount] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed); // escritorio: solo iconos
  const [open, setOpen] = useState(false);                   // móvil: cajón lateral
  const [page, param] = route.split('/');
  const visible: NavItem[] = [...resources, ...pages].filter((r) => can(me, r.perm, r.action ?? 'ver') && (!r.anyAction || r.anyAction.some((a) => can(me, r.perm, a))));
  const current = visible.find((r) => r.id === page);
  const currentResource = resources.find((r) => r.id === current?.id);
  const profileCodes = [...new Map(me.profiles.map((p) => [p.code, p.name])).entries()];
  const groups = groupOrder.map((g) => ({ name: g, items: visible.filter((r) => r.group === g) })).filter((g) => g.items.length > 0);

  // Acordeón: cada grupo se abre/cierra por separado; el grupo de la sección actual siempre queda abierto.
  const [openGroups, setOpenGroups] = useState<string[]>(readOpenGroups);
  useEffect(() => {
    if (current && !openGroups.includes(current.group)) setOpenGroups((o) => saveOpenGroups([...o, current.group]));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleGroup = (g: string) => setOpenGroups((o) => saveOpenGroups(o.includes(g) ? o.filter((x) => x !== g) : [...o, g]));

  // Marca y formato regional de la empresa del usuario.
  const brand = me.settings?.brand;
  setLocale(me.settings?.locale);
  useEffect(() => {
    const root = document.documentElement.style;
    if (brand?.primary_color) {
      const n = parseInt(brand.primary_color.slice(1), 16);
      const lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
      root.setProperty('--primary', brand.primary_color);
      root.setProperty('--primary-text', lum > 0.6 ? '#0b0f1a' : '#ffffff');
    }
    document.title = brand?.name || 'HRX';
    return () => { root.removeProperty('--primary'); root.removeProperty('--primary-text'); document.title = 'HRX'; };
  }, [brand?.primary_color, brand?.name]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try { localStorage.setItem('hrx_nav_collapsed', c ? '0' : '1'); } catch { /* sin storage */ }
      return !c;
    });
  };

  // El cajón móvil se cierra al navegar y con Escape.
  useEffect(() => { setOpen(false); }, [route]);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);

  const logout = async () => {
    try { await api('POST', 'auth/logout'); } catch { /* token ya inválido */ }
    session.setToken(null); session.setProfile(null); location.hash = ''; location.reload();
  };

  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}${open ? ' open' : ''}`}>
      <header className="topbar">
        <button onClick={() => setOpen(true)} aria-label="Abrir menú" aria-expanded={open}><Icon name="menu" /></button>
        <strong>{current?.title ?? 'HRX'}</strong>
      </header>
      {open && <div className="backdrop" onClick={() => setOpen(false)} />}
      <nav aria-label="Menú principal">
        <div className="nav-head">
          <a href="#/" className="brand" title={brand?.name || 'HRX'}>
            {brand?.logo_url ? <img src={brand.logo_url} alt="" className="logo" /> : null}
            <span>{brand?.name || (brand?.logo_url ? '' : 'HRX')}</span>
          </a>
          <button className="toggle desktop-only" onClick={toggleCollapsed} aria-label={collapsed ? 'Expandir menú' : 'Colapsar menú'} title={collapsed ? 'Expandir menú' : 'Colapsar menú'}>
            <Icon name={collapsed ? 'expand' : 'collapse'} />
          </button>
          <button className="toggle mobile-only" onClick={() => setOpen(false)} aria-label="Cerrar menú"><Icon name="close" /></button>
        </div>
        <a href="#/" className={route === '' ? 'active' : ''} title="Inicio"><Icon name="home" /><span>Inicio</span></a>
        {groups.map((g, i) => {
          const isOpen = openGroups.includes(g.name);
          return (
            <div key={g.name} className={`group${isOpen ? ' open' : ''}`}>
              <button className="group-head" onClick={() => toggleGroup(g.name)} aria-expanded={isOpen} aria-controls={`grp-${i}`}>
                <span>{g.name}</span><Icon name="chevron" />
              </button>
              <div className="group-body" id={`grp-${i}`}><div>
                {g.items.map((r) => (
                  <a key={r.id} href={`#/${r.id}`} className={r.id === page ? 'active' : ''} title={r.title} tabIndex={isOpen ? 0 : -1}><Icon name={r.id} /><span>{r.title}</span></a>
                ))}
              </div></div>
            </div>
          );
        })}
        <div className="spacer" />
        {profileCodes.length > 1 && (
          <label className="profile"><span>Perfil activo</span>
            <select value={session.profile() ?? ''} onChange={(e) => { session.setProfile(e.target.value || null); reload(); }}>
              <option value="">Todos mis perfiles</option>
              {profileCodes.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        )}
        <button className="navbtn" onClick={() => setAccount(true)} title="Mi cuenta: foto y contraseña"><Avatar url={me.avatar_url} label={me.email} size={24} /><span>{me.email}</span></button>
        <button className="navbtn" onClick={logout} title="Salir"><Icon name="logout" /><span>Salir</span></button>
      </nav>
      <main>
        {currentResource ? <ResourcePage key={currentResource.id} res={currentResource} me={me} />
          : current?.id === 'sellout' ? <Suspense fallback={<p className="muted">Cargando…</p>}><SelloutPage me={me} tab={param} onTab={(t) => { location.hash = `#/sellout/${t}`; }} /></Suspense>
          : current?.id === 'products' ? <Suspense fallback={<p className="muted">Cargando…</p>}><ProductsPage me={me} /></Suspense>
          : current?.id === 'sellout-catalog' ? <Suspense fallback={<p className="muted">Cargando…</p>}><SelloutCatalogPage me={me} /></Suspense>
          : current?.id === 'imports' ? <ImportsPage me={me} />
          : current?.id === 'profiles' ? <ProfilesPage me={me} />
          : current?.id === 'catalogs' ? <CatalogsPage me={me} />
          : current?.id === 'settings' ? <SettingsPage me={me} reload={reload} />
          : current?.id === 'audit' ? <AuditPage />
          : current?.id === 'field-templates' ? <TemplatesPage me={me} id={param} />
          : current?.id === 'surveys' ? <SurveysPage me={me} id={param} />
          : current?.id === 'field-audits' ? <AuditsPage me={me} id={param} />
          : current?.id === 'my-audits' ? <AuditsPage me={me} id={param} mine />
          : current?.id === 'field-findings' ? <FindingsPage me={me} />
          : current?.id === 'avatar-galleries' ? <AvatarGalleriesPage me={me} />
          : <Home me={me} />}
      </main>
      {account && <Account me={me} reload={reload} onClose={() => setAccount(false)} />}
    </div>
  );
}

function Home({ me }: { me: Me }) {
  return (
    <section>
      <h1>Bienvenido</h1>
      <div className="card pad">
        <p><strong>{me.email}</strong></p>
        <p className="muted">Sus perfiles:</p>
        <ul>{me.profiles.map((p, i) => <li key={i}>{p.name} — {p.scope_type === 'global' ? 'alcance global' : `alcance: ${p.scope_type}`}</li>)}</ul>
        <p className="muted">Use el menú de la izquierda para gestionar la estructura, las personas y los proyectos.</p>
      </div>
    </section>
  );
}

type AvatarOptions = { avatar_url: string | null; selected_id: string | null; has_upload: boolean; collections: { id: string; name: string; description: string | null; avatars: { id: string; name: string; url: string }[] }[] };

function Account({ me, reload, onClose }: { me: Me; reload: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<'photo' | 'security' | 'password'>('photo');
  return (
    <Modal title="Mi cuenta" onClose={onClose}>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'photo'} className={tab === 'photo' ? 'on' : ''} onClick={() => setTab('photo')}>Foto de perfil</button>
        <button role="tab" aria-selected={tab === 'security'} className={tab === 'security' ? 'on' : ''} onClick={() => setTab('security')}>Verificación en 2 pasos</button>
        <button role="tab" aria-selected={tab === 'password'} className={tab === 'password' ? 'on' : ''} onClick={() => setTab('password')}>Contraseña</button>
      </div>
      {tab === 'photo' ? <PhotoTab me={me} reload={reload} /> : tab === 'security' ? <MfaPanel me={me} reload={reload} /> : <PasswordTab onClose={onClose} />}
    </Modal>
  );
}

function PhotoTab({ me, reload }: { me: Me; reload: () => void }) {
  const [opts, setOpts] = useState<AvatarOptions | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api<AvatarOptions>('GET', 'me/avatar').then(setOpts).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); load(); reload(); } catch (e) { setError((e as ApiError).message); } finally { setBusy(false); }
  };
  const pick = (id: string) => act(() => api('PUT', 'me/avatar', { avatar_id: id }));
  const remove = () => act(() => api('DELETE', 'me/avatar'));
  const [editing, setEditing] = useState(false);
  const sendBlob = async (blob: Blob) => {
    const form = new FormData();
    form.append('file', new File([blob], 'foto.jpg', { type: blob.type || 'image/jpeg' }));
    await upload('me/avatar', form);
    setEditing(false); load(); reload();
  };

  if (editing) return <PhotoEditor onCancel={() => setEditing(false)} onSave={sendBlob} />;

  return (
    <div className="photo">
      <div className="current">
        <Avatar url={opts?.avatar_url ?? me.avatar_url} label={me.email} size={96} />
        <div>
          <p><strong>{me.email}</strong></p>
          <div className="buttons left">
            <button onClick={() => setEditing(true)} disabled={busy}>Subir o tomar foto</button>
            {(opts?.avatar_url ?? me.avatar_url) && <button onClick={remove} disabled={busy}>Quitar</button>}
          </div>
          <small className="muted">Podrá girarla y recortarla antes de guardarla.</small>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <h3>O elija un avatar de la galería</h3>
      {opts && opts.collections.length === 0 && <p className="muted">Su empresa aún no tiene galerías de avatares disponibles.</p>}
      {opts?.collections.map((c) => (
        <div key={c.id}>
          <h4>{c.name}</h4>
          <div className="picker">
            {c.avatars.map((a) => (
              <button key={a.id} type="button" className={opts.selected_id === a.id ? 'sel' : ''} title={a.name} aria-pressed={opts.selected_id === a.id} disabled={busy} onClick={() => pick(a.id)}>
                <img src={a.url} alt={a.name} />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function PasswordTab({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState({ current_password: '', password: '', password_confirmation: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setMsg(null);
    try {
      await api('POST', 'me/password', v);
      setMsg({ ok: true, text: 'Contraseña actualizada.' });
      setV({ current_password: '', password: '', password_confirmation: '' });
    } catch (e2) {
      const ae = e2 as ApiError;
      setMsg({ ok: false, text: Object.values(ae.errors).flat().join(' ') || ae.message });
    }
  };
  const f = (k: keyof typeof v, label: string) => (
    <label><span>{label}</span><input type="password" required value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>
  );

  return (
    <form onSubmit={submit} className="form one">
      {f('current_password', 'Contraseña actual')}
      {f('password', 'Nueva contraseña (mín. 10, letras y números)')}
      {f('password_confirmation', 'Repita la nueva contraseña')}
      {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
      <div className="buttons"><button type="button" onClick={onClose}>Cerrar</button><button className="primary">Cambiar</button></div>
    </form>
  );
}
