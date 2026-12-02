// Local experiment only. Nullary wake signal; never carry board content over a guest socket.
export function listenForWake(channel, wake) {
  if (!/^[a-f0-9]{48}$/.test(channel)) return;
  const url = new URL('/_ws', location.origin); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(url);
  ws.onopen = () => ws.send(JSON.stringify({type:'subscribe',channel}));
  ws.onmessage = e => { try {
    for(const line of String(e.data).split('\n').filter(Boolean)) {
      const m=JSON.parse(line);
      if(m.type==='ping')ws.send(JSON.stringify({type:'pong'}));
      if(m.type==='message' && m.channel===channel && m.data?.wake===true)wake();
    }
  } catch { /* The normal exchange remains authoritative. */ } };
  return ws;
}
