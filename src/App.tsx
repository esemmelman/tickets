import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Archive, Check, Clock3, LogOut, Plus, RefreshCw, Ticket as TicketIcon, X } from 'lucide-react';
import { blankDraft, errorMessage, passwordExpiry, supabase } from './lib';
import { createTicket, deleteTicket, loadTicketOrder, loadTickets, updateTicket, updateTicketOrder } from './api';
import { priorities, statuses } from './types';
import type { Draft, Ticket } from './types';
import { parseVoice } from './parseVoice';
import { recognitionConstructor, VoiceCapture } from './voice';
import { TicketDetail } from './TicketDetail';
import { AndroidTicketRow } from './AndroidTicketRow';

const android = /Android/i.test(navigator.userAgent);
const TicketTitle = android ? 'span' : 'button';

function findArgument(text: string): string | null {
  return text.match(/^\s*find(?:\s+|$)(.*)$/i)?.[1].trim() ?? null;
}

function Fields({ draft, change }: { draft: Draft; change: (draft: Draft) => void }) {
  return <div className="fields"><label>Priority<select value={draft.priority || ''} onChange={e => change({ ...draft, priority: e.target.value as Draft['priority'] || null })}><option value="">None</option>{priorities.map(p => <option key={p}>{p}</option>)}</select></label><label>Status<select value={draft.status || ''} onChange={e => change({ ...draft, status: e.target.value as Draft['status'] || null })}><option value="">None</option>{statuses.map(s => <option key={s}>{s}</option>)}</select></label></div>;
}
export { Fields };
function SignIn({ message }: { message: string }) {
  const [email, setEmail] = useState(localStorage.getItem('tickets-email') || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <main className="login"><div className="login-brand"><TicketIcon size={27}/><h1>Tickets</h1><span className="version">v{__APP_VERSION__}</span></div><form onSubmit={async e => {
    e.preventDefault(); setBusy(true); setError('');
    try { const result = await supabase.auth.signInWithPassword({ email: email.trim(), password }); if (result.error) throw result.error; localStorage.setItem('tickets-email', email.trim()); setPassword(''); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }}><h2>Sign in</h2><p className="muted">Use your existing Supabase Auth account.</p>{message && <p role="status">{message}</p>}<label>Email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)}/></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)}/></label>{error && <p role="alert" className="error">{error}</p>}<button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button><p className="login-note"><Clock3 size={14}/> Remembered on this device for 90 days.</p></form></main>;
}
export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [authMessage, setAuthMessage] = useState('');
  useEffect(() => {
    const accept = (next: Session | null) => {
      if (next && passwordExpiry(next.access_token) <= Date.now()) { setAuthMessage('Please sign in again to start a new 90-day session.'); setSession(null); }
      else { setSession(next); if (next) setAuthMessage(''); }
      setChecking(false);
    };
    supabase.auth.getSession().then(({ data, error }) => { if (error) setAuthMessage(error.message); accept(data.session); });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => accept(next));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session) return;
    const interval = setInterval(() => { if (passwordExpiry(session.access_token) <= Date.now()) { setSession(null); setAuthMessage('Your 90-day session has ended. Please sign in again.'); void supabase.auth.signOut({ scope: 'local' }); } }, 10000);
    return () => clearInterval(interval);
  }, [session]);
  if (checking) return <div className="loading">Loading…</div>;
  if (!session) return <SignIn message={authMessage}/>;
  return <Workspace key={session.user.id} userId={session.user.id} email={session.user.email || ''}/>;
}
const unfinished = (ticket: Ticket) => !['Done', 'Cancelled'].includes(ticket.status || '');

function orderedTickets(tickets: Ticket[], order: number[]) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...tickets].sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) || b.id - a.id);
}

function Workspace({ email, userId }: { email: string; userId: string }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setView] = useState<'active' | 'archive'>('active');
  const [status, setStatus] = useState('');
  const completedKey = `tickets-show-completed-${userId}`;
  const [showCompleted, setShowCompleted] = useState(() => localStorage.getItem(completedKey) !== 'false');
  useEffect(() => { localStorage.setItem(completedKey, String(showCompleted)); }, [completedKey, showCompleted]);
  const [priority, setPriority] = useState('');
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => {
    let midnight: number;
    const updateDay = () => {
      const now = new Date();
      setToday(now.toDateString());
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      window.clearTimeout(midnight);
      midnight = window.setTimeout(updateDay, nextDay.getTime() - now.getTime());
    };
    updateDay();
    document.addEventListener('visibilitychange', updateDay);
    return () => {
      window.clearTimeout(midnight);
      document.removeEventListener('visibilitychange', updateDay);
    };
  }, []);
  const [order, setOrder] = useState<number[]>([]);
  const orderRevision = useRef(-1);
  const acceptOrder = useCallback((shared: Awaited<ReturnType<typeof loadTicketOrder>>) => {
    if (shared.revision <= orderRevision.current) return;
    orderRevision.current = shared.revision;
    setOrder(shared.ticket_ids);
  }, []);
  const changeOrder = useCallback(async (change: (previous: number[]) => number[]) => {
    acceptOrder(await updateTicketOrder(userId, change));
  }, [acceptOrder, userId]);
  const [dragTarget, setDragTarget] = useState<number | null>(null);
  const drag = useRef<{ id: number; pointer: number; x: number; y: number; mode: 'move' | 'swipe' | null; fromTicketNumber: boolean } | null>(null);
  const suppressDragClick = useRef(false);
  const loadedTickets = useRef<Promise<Ticket[]> | null>(null);
  const ticketChanges = useRef(0);
  const ticketsRef = useRef(tickets);
  ticketsRef.current = tickets;
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const query = findArgument(draft.title) ?? '';
  const [saving, setSaving] = useState(false);
  const [listening, setListening] = useState(false);
  const [manualEntry, setManualEntry] = useState(false);
  const [updating, setUpdating] = useState<Set<number>>(new Set());
  const updateLocks = useRef(new Set<number>());
  const typedDraft = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const voice = useRef<VoiceCapture | null>(null);
  const requestId = useRef(crypto.randomUUID());
  const savingRef = useRef(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const refresh = useCallback(async (background = false) => {
    if (background && (savingRef.current || updateLocks.current.size)) return;
    if (!background) setLoading(true);
    const changesBeforeRead = ticketChanges.current;
    try {
      const shared = loadTicketOrder(userId);
      const pending = loadTickets();
      loadedTickets.current = pending;
      const [items, ordering] = await Promise.all([pending, shared]);
      acceptOrder(ordering);
      if (ticketChanges.current === changesBeforeRead && (!background || (!savingRef.current && !updateLocks.current.size))) {
        ticketsRef.current = items;
        setTickets(items);
      }
      if (!background) setError('');
    } catch (e) {
      if (!background) setError(errorMessage(e));
    } finally {
      if (!background) setLoading(false);
    }
  }, [acceptOrder, userId]);
  useEffect(() => {
    void refresh();
    const sync = () => { if (document.visibilityState === 'visible') void refresh(true); };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    const timer = window.setInterval(sync, 15000);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
      window.clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 6500); return () => clearTimeout(timer); }, [notice]);
  const revealCompletion = useCallback((ticket: Ticket) => {
    if (!ticket.completed_at || new Date(ticket.completed_at).toDateString() !== new Date().toDateString()) return;
    setShowCompleted(true);
    setStatus(current => current === 'all' || current === 'Done' ? current : '');
  }, []);
  const save = useCallback(async (value: Draft) => {
    if (savingRef.current || !value.title.trim() || findArgument(value.title) !== null) return;

    savingRef.current = true; setSaving(true); setError('');
    try {
      await loadedTickets.current?.catch(() => null);
      const ticket = await createTicket(value, requestId.current);
      const existing = await loadTickets();
      await changeOrder(previous => {
        const remaining = orderedTickets(existing.filter(t => t.id !== ticket.id), previous);
        const active = remaining.filter(t => !t.archived && unfinished(t));
        const ids = [...new Set([...previous, ...remaining.map(t => t.id)])].filter(id => id !== ticket.id);
        if (ticket.status === 'Done') {
          ids.push(ticket.id);
        } else {
          const precedingPriority = ticket.priority === 'Low' ? 'Medium' : ticket.priority === 'Medium' ? 'High' : null;
          const preceding = precedingPriority ? active.filter(t => t.priority === precedingPriority).at(-1) : undefined;
          const after = preceding ?? (ticket.priority === 'Low' ? active.at(-1) : undefined);
          const index = after ? ids.indexOf(after.id) + 1 : active.length ? ids.indexOf(active[0].id) : ids.length;
          ids.splice(index, 0, ticket.id);
        }
        return ids;
      });
      if (ticket.status === 'Done') revealCompletion(ticket);
      ticketChanges.current++;
      setTickets(items => [ticket, ...items.filter(t => t.id !== ticket.id)]); setDraft(blankDraft()); setManualEntry(false); typedDraft.current = false; requestId.current = crypto.randomUUID(); setNotice(ticket.status === 'Done' ? `Ticket #${ticket.id} completed and archived` : `Ticket #${ticket.id} saved`); }
    catch (e) { setError(errorMessage(e)); setDraft(value); }
    finally { savingRef.current = false; setSaving(false); }
  }, [changeOrder, revealCompletion]);
  const startVoice = useCallback((automatic = false) => {
    if (typedDraft.current && (automatic || draftRef.current.title.trim())) return;
    if (!recognitionConstructor()) { if (!automatic) setError('Voice entry is unavailable in this browser. Open Tickets in Chrome or type your ticket.'); return; }
    typedDraft.current = false;
    setListening(true); setError('');
    const current = draftRef.current;
    const starting = { ...current, title: findArgument(current.title) !== null ? '' : current.title };
    const parseEntry = (text: string) => {
      const title = [starting.title, text].filter(Boolean).join(' ');
      const command = title.replace(/[.!?]+$/, '');
      if (findArgument(command) !== null) return { ...starting, title: command };
      return { ...parseVoice(title, new Date(), starting), description: starting.description };
    };
    voice.current = new VoiceCapture({
      transcript: text => { const next = parseEntry(text); draftRef.current = next; setDraft(next); },
      finish: (text, autoSave) => {
        setListening(false);
        const parsed = text.trim() ? parseEntry(text) : draftRef.current;
        draftRef.current = parsed; setDraft(parsed);
        if (autoSave && !typedDraft.current && parsed.title.trim()) void save(parsed);
      },
      error: message => { setListening(false); setError(message); },
    });
    void voice.current.start();
  }, [save]);
  useEffect(() => {
    const startup = window.setTimeout(() => startVoice(true), 0);
    return () => { window.clearTimeout(startup); voice.current?.cancel(); };
  }, [startVoice]);
  const submit = () => {

    if (listening) voice.current?.stop(true);
    else void save(draftRef.current);
  };
  const typeTitle = (title: string) => {
    typedDraft.current = true;
    voice.current?.cancel(); setListening(false);
    const next = { ...draftRef.current, title };
    draftRef.current = next; setDraft(next);


  };
  async function recordCompletion(id: number) {
    try { await changeOrder(previous => [...new Set([...previous, ...ticketsRef.current.map(t => t.id)])].filter(value => value !== id).concat(id)); }
    catch (e) { setError(errorMessage(e)); }
  }

  const editInline = async (ticket: Ticket, changes: Partial<Draft>) => {
    if (updateLocks.current.has(ticket.id)) return;
    updateLocks.current.add(ticket.id); setUpdating(new Set(updateLocks.current)); setError('');
    try {
      const completing = changes.status === 'Done';
      const updated = await updateTicket(ticket.id, completing ? { ...changes, archived: true } : changes);
      if (completing) {
        await recordCompletion(ticket.id);
        if (view === 'active') revealCompletion(updated);
        setNotice(`Ticket #${ticket.id} completed and archived`);
      }
      ticketChanges.current++;
      setTickets(items => items.map(t => t.id === updated.id ? updated : t));
    } catch (e) { setError(errorMessage(e)); }
    finally { updateLocks.current.delete(ticket.id); setUpdating(new Set(updateLocks.current)); }
  };
  const removeTicket = async (ticket: Ticket) => {
    if (updateLocks.current.has(ticket.id) || !window.confirm('Delete this ticket, comments, and files permanently?')) return;
    updateLocks.current.add(ticket.id); setUpdating(new Set(updateLocks.current)); setError('');
    try {
      await deleteTicket(ticket);
      ticketChanges.current++;
      setTickets(items => items.filter(t => t.id !== ticket.id));
      setNotice(`Ticket #${ticket.id} deleted`);
    } catch (e) { setError(errorMessage(e)); }
    finally { updateLocks.current.delete(ticket.id); setUpdating(new Set(updateLocks.current)); }
  };
  const filtered = orderedTickets(tickets, order).filter(t =>
    (view === 'archive' ? t.archived : t.status === 'Done'
      ? showCompleted && !!t.completed_at && new Date(t.completed_at).toDateString() === today
      : !t.archived) &&
    (status === 'all' || (status ? t.status === status : view === 'archive' || t.status !== 'Cancelled')) &&
    (!priority || t.priority === priority) &&
    `${t.id} ${t.title} ${t.description} ${t.priority || ''} ${t.status || ''}`.toLowerCase().includes(query.toLowerCase().replace(/^#/, '')));
  const positions = new Map(order.map((id, index) => [id, index]));
  const completionDirection = view === 'active' ? -1 : 1;
  filtered.sort((a, b) => {
    if (a.status !== 'Done' || b.status !== 'Done') return Number(a.status === 'Done') - Number(b.status === 'Done');
    const completionOrder = (positions.get(a.id) ?? -1) - (positions.get(b.id) ?? -1) ||
      (a.completed_at ?? a.updated_at).localeCompare(b.completed_at ?? b.updated_at) || a.id - b.id;
    return completionDirection * completionOrder;
  });
  const idDigits = filtered.reduce((width, ticket) => Math.max(width, String(ticket.id).length), 4);

  async function moveTicket(source: number, target: number) {
    if (source === target) return;
    const sourceDone = filtered.find(ticket => ticket.id === source)?.status === 'Done';
    const targetDone = filtered.find(ticket => ticket.id === target)?.status === 'Done';
    if (sourceDone !== targetDone) return;
    const movingDown = filtered.findIndex(t => t.id === source) < filtered.findIndex(t => t.id === target);
    const insertAfter = sourceDone && completionDirection < 0 ? !movingDown : movingDown;
    try {
      await changeOrder(previous => {
        const ids = [...new Set([...previous, ...orderedTickets(tickets, []).map(ticket => ticket.id)])];
        ids.splice(ids.indexOf(source), 1);
        ids.splice(ids.indexOf(target) + Number(insertAfter), 0, source);
        return ids;
      });
      setNotice(`Ticket #${source} moved`);
    } catch (e) { setError(errorMessage(e)); }
  }

  function rowAt(x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-ticket-id]');
    return row ? Number(row.dataset.ticketId) : null;
  }

  function startGesture(e: PointerEvent<HTMLDivElement>) {
    suppressDragClick.current = false;
    if (e.button !== 0 || !e.isPrimary) return;
    const target = e.target as Element;
    const row = target.closest<HTMLElement>('[data-ticket-id]');
    if (!row || target.closest('select, input, .ticket-done, .close-row-fields')) return;
    if (!target.closest('.ticket-title') && target.closest('button')) return;
    const fromTicketNumber = !!target.closest('.ticket-number');
    // Capture real pointers only. Android's row also handles synthetic cancel events.
    try { target.setPointerCapture(e.pointerId); } catch { return; }
    drag.current = { id: Number(row.dataset.ticketId), pointer: e.pointerId, x: e.clientX, y: e.clientY, mode: null, fromTicketNumber };
  }

  function trackGesture(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointer !== e.pointerId) return;
    const dx = e.clientX - current.x;
    const dy = e.clientY - current.y;
    if (!current.mode && Math.hypot(dx, dy) >= 8) {
      if (dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.3) current.mode = 'swipe';
      else if (current.fromTicketNumber && Math.abs(dy) > Math.abs(dx)) current.mode = 'move';
    }
    if (current.mode === 'move') setDragTarget(rowAt(e.clientX, e.clientY));
  }

  function endGesture(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointer !== e.pointerId) return;
    trackGesture(e);
    drag.current = null;
    setDragTarget(null);
    suppressDragClick.current = Math.hypot(e.clientX - current.x, e.clientY - current.y) >= 8;
    if (current.mode === 'swipe' && current.x - e.clientX >= 55 && current.x - e.clientX > Math.abs(e.clientY - current.y) * 1.3) {
      const ticket = tickets.find(t => t.id === current.id);
      if (ticket && (ticket.status !== 'Done' || !ticket.archived)) void editInline(ticket, { status: 'Done' });
    } else if (current.mode === 'move') {
      const target = rowAt(e.clientX, e.clientY);
      if (target !== null) void moveTicket(current.id, target);
    }
  }

  return <div className={`app ${android ? 'android' : ''}`}><main className="workspace"><header className="topbar"><div className="brand"><span className="brand-icon"><TicketIcon size={23}/></span><h1>Tickets</h1><span className="version">v{__APP_VERSION__}</span></div><div className="account"><span>{email}</span><button className="icon-button" title="Sign out" aria-label="Sign out" onClick={async () => { const { error } = await supabase.auth.signOut({ scope: 'local' }); if (error) setError(error.message); }}><LogOut size={18}/></button></div></header>
    <section className={`composer compact-composer ${listening ? 'is-listening' : ''}`} aria-label="Add ticket">
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className="composer-input-bar"><input ref={titleInput} aria-label="Ticket title" aria-description="Type or say a ticket. End a spoken ticket with Low, Medium, or High. Start with Find to search. Press Enter to submit or Escape to clear." placeholder="New ticket or Find…" aria-busy={saving} maxLength={500} value={draft.title} disabled={saving}
        onClick={() => { if (!manualEntry) { if (listening) voice.current?.stop(false); else startVoice(); } }} onChange={e => typeTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); typeTitle(''); } if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        {android && <button type="button" className="icon-button add-ticket-toggle" aria-label="Add ticket" aria-expanded={manualEntry} disabled={saving} onClick={() => { voice.current?.cancel(); setListening(false); setManualEntry(true); typedDraft.current = true; titleInput.current?.focus(); }}><Plus size={22}/></button>}
        {(!android || manualEntry) && <fieldset disabled={saving}><Fields draft={draft} change={next => { voice.current?.cancel(); setListening(false); draftRef.current = next; setDraft(next); }}/></fieldset>}<div className="filterbar">{!android && <button type="button" className="icon-button" aria-label="Refresh tickets" disabled={loading} onClick={() => void refresh()}><RefreshCw size={17} className={loading ? 'spin' : ''}/></button>}<select aria-label="Filter status" value={android && view === 'archive' ? 'archive' : status} onChange={e => { if (e.target.value === 'Done' && (android || view === 'active')) setShowCompleted(true); if (android) { setView(e.target.value === 'archive' ? 'archive' : 'active'); setStatus(e.target.value === 'archive' ? '' : e.target.value); } else setStatus(e.target.value); }}><option value="">{android || view === 'active' ? (showCompleted ? 'Active + Done' : 'Active statuses') : 'All statuses'}</option>{(android || view === 'active') && <option value="all">All statuses</option>}{android && <option value="archive">Archive</option>}{statuses.map(s => <option key={s}>{s}</option>)}</select><select aria-label="Filter priority" value={priority} onChange={e => setPriority(e.target.value)}><option value="">All priorities</option>{priorities.map(p => <option key={p}>{p}</option>)}</select>{view === 'active' && <label className="completed-toggle">
          <input type="checkbox" checked={showCompleted} onChange={e => {
            setShowCompleted(e.target.checked);
            if (!e.target.checked && status === 'Done') setStatus('');
          }}/>Show completed
        </label>}</div>{!android && <button type="button" className="archive-toggle secondary" aria-pressed={view === 'archive'} onClick={() => { setView(view === 'archive' ? 'active' : 'archive'); setStatus(''); }}><Archive size={16}/>Archive</button>}</div>
        {android && manualEntry && <div className="manual-entry-actions"><button type="button" className="text-button" disabled={saving} onClick={() => setManualEntry(false)}>Hide form</button><button type="submit" className="primary" disabled={saving || !draft.title.trim() || findArgument(draft.title) !== null}>Save ticket</button></div>}
        <span className="voice-status" role="status">{listening ? 'Listening. Tap again to stop.' : saving ? 'Saving ticket.' : ''}</span>
      </form>
    </section>
    {error && <div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={16}/></button></div>}
    <section className="ticket-panel" aria-label="Tickets">
    <div className="ticket-list"
      onPointerDownCapture={startGesture}
      onPointerMove={trackGesture}
      onPointerUp={endGesture}
      onLostPointerCapture={e => {
        if (drag.current?.pointer !== e.pointerId) return;
        drag.current = null;
        setDragTarget(null);
      }}
      onClickCapture={e => {
        if (!suppressDragClick.current || e.detail === 0) return;
        suppressDragClick.current = false;
        e.stopPropagation();
        e.preventDefault();
      }}>{loading && !tickets.length ? <p className="empty">Loading tickets…</p> : filtered.length ? filtered.map(t => { const completed = t.status === 'Done'; const content = <>
      <div className="ticket-title">
        {completed && t.archived ? <span className="ticket-done-space" aria-hidden="true"/> :
          <button type="button" className="ticket-done" aria-label={`Mark ticket ${t.id} Done`} title="Complete and archive"
            disabled={updating.has(t.id)} onClick={() => void editInline(t, { status: 'Done' })}/>}<div><span className="number ticket-number" title="Drag the ticket number to reorder" style={android ? { width: `${idDigits + 3}ch` } : undefined}>#{t.id}{android ? '  ' : ''}</span>{android ? null : " "}<span className="ticket-title-text"><TicketTitle role="button" tabIndex={0} className={`ticket-title-button ${completed ? 'completed-title' : ''}`} aria-description={[
        'Drag the ticket number or use the Up and Down arrow keys to reorder.',
        completed && t.archived ? '' : 'Swipe left to complete and archive.',
        android ? 'Long press to edit status and priority.' : '',
      ].filter(Boolean).join(' ') || undefined} aria-label={`#${t.id} ${t.title}`} onClick={() => setSelected(t)} onKeyDown={e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const target = filtered[filtered.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1)];
          if (target) void moveTicket(t.id, target.id);
        }
        if (android && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setSelected(t); }
      }}>{t.title}</TicketTitle></span>{t.description && <p>{t.description}</p>}</div></div>
      <div className="ticket-metadata"><select className={`inline-status status-${(t.status || '').toLowerCase().replaceAll(' ', '-')}`} aria-label={`Status for ticket ${t.id}`} value={t.status || ''} disabled={updating.has(t.id)} onChange={e => { if (e.target.value === 'delete') void removeTicket(t); else void editInline(t, { status: e.target.value as Draft['status'] || null }); }}><option value="">None</option>{statuses.map(s => <option key={s}>{s}</option>)}{!android && <option value="delete">Delete</option>}</select>
      <select className="inline-priority" aria-label={`Priority for ticket ${t.id}`} value={t.priority || ''} disabled={updating.has(t.id)} onChange={e => void editInline(t, { priority: e.target.value as Draft['priority'] || null })}><option value="">None</option>{priorities.map(p => <option key={p}>{p}</option>)}</select>
      </div>
    </>; const highlighted = dragTarget === t.id; return android ? <AndroidTicketRow key={t.id} id={t.id} highlighted={highlighted} busy={updating.has(t.id)} open={() => setSelected(t)}>{content}</AndroidTicketRow> : <div className={`ticket-row ${highlighted ? 'drop-target' : ''}`} data-ticket-id={t.id} key={t.id} aria-busy={updating.has(t.id)}>{content}</div>; }) : <div className="empty"><TicketIcon size={30}/><p>{query || status || priority ? 'No matching tickets' : view === 'archive' ? 'No archived tickets' : 'No tickets yet'}</p>{!query && view === 'active' && <button className="text-button" onClick={() => titleInput.current?.focus()}>Add a ticket above</button>}</div>}</div><div className="panel-footer">{filtered.length} {filtered.length === 1 ? 'ticket' : 'tickets'}<span>v{__APP_VERSION__}</span></div></section>
  </main>{notice && <div className="toast" role="status"><Check size={17}/>{notice}</div>}{selected && <TicketDetail ticket={selected} close={() => setSelected(null)} changed={updated => { ticketChanges.current++; if (selected.status !== 'Done' && updated.status === 'Done') {
    void recordCompletion(updated.id);
    if (view === 'active') revealCompletion(updated);
  } setTickets(items => items.map(t => t.id === updated.id ? updated : t)); setSelected(updated); }} deleted={id => { ticketChanges.current++; setTickets(items => items.filter(t => t.id !== id)); setSelected(null); setNotice(`Ticket #${id} deleted`); }} notify={setNotice}/>}</div>;
}
