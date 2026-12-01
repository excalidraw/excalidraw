import React, { useCallback, useEffect, useRef, useState } from 'react';

type Session = {member: false; login: string} | {member: true; picture: string | null; account: string; logout: string};
function localURL(value: string, path?:string) {
  const u = new URL(value, window.location.origin);
  if (u.origin !== window.location.origin || u.username || u.password || (path && u.pathname !== path)) throw Error('Invalid account URL');
  return u.href;
}
export default function HolmAccount() {
  const [session, setSession] = useState<Session | null>(null), [open, setOpen] = useState(false), [error,setError] = useState('');
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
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
  function remember() {if(/^#(?:room|json)=[\w-]{1,220},[\w-]{22}$/.test(location.hash)){try{sessionStorage.setItem('holm-auth-return',JSON.stringify([Date.now(),location.hash]));}catch{/* Private storage may be unavailable. */}}}
  return <div className="holm-account" ref={root}>
    <button ref={button} type="button" aria-label="Holm account" aria-expanded={open} onClick={()=>{setOpen(!open);}}>
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="8" r="3.2"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/></svg>
      {session?.member && session.picture && <img src={session.picture} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}
    </button>
    {open && <div className="holm-popover" aria-label="Account options">
      {error && <span role="status">{error} <button type="button" onClick={refresh}>Retry</button></span>}
      {!session&&!error && 'Checking account…'}
      {session && (!session.member ? <a href={session.login} onClick={remember}>Sign in</a> : <><a href={session.account} onClick={remember}>Account</a><button type="button" onClick={async()=>{try{const r=await fetch(session.logout,{method:'POST',headers:{Accept:'application/json'},redirect:'error'});if(!r.ok)throw Error();location.reload();}catch{setError('Sign out failed.');}}}>Sign out</button></>)}
    </div>}
  </div>;
}
