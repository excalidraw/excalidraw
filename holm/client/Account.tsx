import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { CollabAPI } from '../../excalidraw-app/collab/Collab';
import { AUTH_RETURN_KEY } from './authReturn';

type Session = {member: false; login: string} | {member: true; picture: string | null; account: string; logout: string};
function localURL(value: string, path?:string) {
  const u = new URL(value, window.location.origin);
  if (u.origin !== window.location.origin || u.username || u.password || (path && u.pathname !== path)) throw Error('Invalid account URL');
  return u.href;
}
export type AccountActions = { openAccount(): void; signOut(): Promise<void> };
const HolmAccount = forwardRef<AccountActions, {room: Pick<CollabAPI, 'hasUnsavedRoomChanges' | 'disconnectForSignOut'> | null; onMemberChange: (member:boolean|null)=>void}>(function HolmAccount({room,onMemberChange}, ref) {
  const [signingOut, setSigningOut] = useState(false);
  const [session, setSession] = useState<Session | null>(null), [open, setOpen] = useState(false), [error,setError] = useState('');
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(()=>{onMemberChange(session?.member ?? null);return ()=>onMemberChange(null);},[session,onMemberChange]);
  const refresh = useCallback(async () => {
    setError('');setSession(null);
    try {
      const response=await fetch('/api/session',{cache:'no-store',signal:AbortSignal.timeout(6000)});if(!response.ok)throw Error();
      const s=await response.json();
      if(s.member===true)setSession({member:true,picture:s.picture?localURL(s.picture):null,account:localURL(s.account,'/auth/account'),logout:localURL(s.logout,'/auth/logout')});
      else if(s.member===false)setSession({member:false,login:localURL(s.login,'/auth/login')});else throw Error();
    }catch{setError('Account unavailable.');}
  },[]);
  useEffect(()=>{void refresh();window.addEventListener('pageshow',refresh);return()=>window.removeEventListener('pageshow',refresh);},[refresh]);
  useEffect(()=>{if(!open)return;const away=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);button.current?.focus();}};document.addEventListener('pointerdown',away);document.addEventListener('keydown',esc);return()=>{document.removeEventListener('pointerdown',away);document.removeEventListener('keydown',esc);};},[open]);
  function remember() {if(/^#(?:room|json)=[\w-]{1,220},[\w-]{22}$/.test(location.hash)){try{sessionStorage.setItem(AUTH_RETURN_KEY,JSON.stringify([Date.now(),location.hash]));}catch{/* Private storage may be unavailable. */}}}
  useImperativeHandle(ref, () => ({ openAccount() {
    const win = button.current?.ownerDocument.defaultView;
    if (win && session?.member === false) {
      remember();
      win.location.assign(session.login);
      return;
    }
    // Members use the existing Account / Sign out controls, including the
    // unsaved-room safeguard. Unknown sessions never fall back to another host.
    setOpen(true);
    button.current?.focus();
  }, signOut }));
  async function signOut() {
    const win = button.current?.ownerDocument.defaultView;
    if (!win || !session?.member || signingOut) return;
    if (room?.hasUnsavedRoomChanges() && !win.confirm(
      'Some room changes are still syncing. Sign out and leave anyway? Cancel to wait or save a copy first.',
    )) return;

    setSigningOut(true);
    setError('');
    try {
      const response = await win.fetch(session.logout, {
        method: 'POST', headers: {Accept: 'application/json'}, redirect: 'error',
      });
      if (!response.ok) throw Error();
    } catch {
      setSigningOut(false);
      setError('Sign out failed.');
      setOpen(true);
      return;
    }

    try {
      room?.disconnectForSignOut();
    } finally {
      try { win.sessionStorage.removeItem(AUTH_RETURN_KEY); } catch { /* Restricted storage. */ }
      // replaceState does not fire hashchange (which would run the normal room
      // leave/merge flow). Reload from the clean URL and restore only local data.
      win.history.replaceState(null, '', '/');
      win.location.reload();
    }
  }
  return <div className="holm-account" ref={root}>
    <button ref={button} type="button" aria-label="Holm account" aria-expanded={open} onClick={()=>{setOpen(!open);}}>
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="8" r="3.2"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/></svg>
      {session?.member && session.picture && <img src={session.picture} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}
    </button>
    {open && <div className="holm-popover" aria-label="Account options">
      {error && <span role="status">{error} <button type="button" onClick={refresh}>Retry</button></span>}
      {!session&&!error && 'Checking account…'}
      {session && (!session.member ? <a href={session.login} onClick={remember}>Sign in</a> : <><a href={session.account} onClick={remember}>Account</a><button type="button" disabled={signingOut} onClick={signOut}>Sign out</button></>)}
    </div>}
  </div>;
});
export default HolmAccount;
