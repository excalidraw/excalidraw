// Bounded room mailbox: ciphertext stays behind the same capability check as snapshots.
// Nothing is published to an unauthenticated /_ws channel. Cursor loss asks peers for a full resync.
const MAX_RING = 384 * 1024;
const LEASE = 15_000;
const peerId = /^[a-f0-9]{32}$/;
export function exchange(ds, liveId, actor, input, now = Date.now()) {
  const { cursor, events = [], leave = false, following = null } = input;
  if (!Number.isSafeInteger(cursor) || cursor < 0 || !Array.isArray(events) || events.length > 12 ||
      (following !== null && !peerId.test(following))) return [400, {error:'Invalid exchange'}];
  let total = 0;
  for (const m of events) {
    if (!m || typeof m.c !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(m.c) ||
        !/^[A-Za-z0-9+/]{16}$/.test(m.iv) || (m.to && !peerId.test(m.to))) return [400,{error:'Invalid event'}];
    total += m.c.length + 160;
  }
  if (total > MAX_RING) return [413,{error:'Live update too large'}];
  const reply = ({peers,ring,seq}) => [200,{peers:peers.map(({id,following})=>({id,following})),cursor:seq,
    gap:!!ring.length && cursor<ring[0].n-1,
    events:ring.filter(m=>m.n>cursor && m.from!==actor && (!m.to || m.to===following))}];
  // An idle poll with a healthy lease only needs a snapshot. Don't compete
  // with scene saves for the single database writer hundreds of times a minute.
  if (!leave && !events.length) {
    const rec = ds.findOne('live', liveId);
    const self = rec.peers.find(p => p.id === actor);
    if (self && self.until-now >= LEASE/2 && self.following === following && rec.peers.every(p => p.until > now)) return reply(rec);
  }
  // Re-read under the transaction for joins, renewal, expiry and all mutations.
  return ds.transaction(tx => {
    const rec = tx.findOne('live', liveId);
    const peers = rec.peers.filter(p => p.until > now && !(leave && p.id === actor));
    let changed = peers.length !== rec.peers.length;
    const before = peers.find(p => p.id === actor);
    if (!leave && !before && peers.length >= 8) return [429,{error:'Room is full'}];
    if (!leave && (!before || before.until - now < LEASE / 2 || before.following !== following)) {
      if (before) Object.assign(before,{until:now+LEASE,following});
      else peers.push({id:actor,until:now+LEASE,following});
      changed = true;
    }
    let seq = rec.seq;
    const ring = rec.ring;
    if (!leave && events.length) {
      for (const m of events) ring.push({n:++seq,from:actor,c:m.c,iv:m.iv,to:m.to||null});
      let bytes = ring.reduce((s,m)=>s+m.c.length+160,0);
      while (ring.length>48 || bytes>MAX_RING) bytes -= ring.shift().c.length+160;
      changed = true;
    }
    if (changed) tx.update('live',{id:liveId},{$set:{peers,ring,seq}});
    return reply({peers,ring,seq});
  });
}
