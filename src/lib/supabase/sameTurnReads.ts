// Only share identical browser table reads started in one event-loop turn.
// Never retain a response for later navigation or cross a write boundary.
export function sameTurnReads(send: typeof fetch): typeof fetch {
  const pending = new Map<string, Promise<Response>>();
  let scheduled = false;
  return (input, init) => {
    if (typeof input !== 'string' || init?.method !== 'GET' || init.signal ||
        init.body != null || !/^https?:\/\/[^/]+\/rest\/v1\/[a-zA-Z0-9_]+(?:\?|$)/.test(input) ||
        Object.keys(init).some(k => !['headers','method','signal','body'].includes(k))) {
      pending.clear();
      return send(input, init);
    }
    const headers = new Headers(init.headers);
    const key = JSON.stringify([input, Array.from(headers.entries())]);
    const shared = pending.get(key);
    if (shared) return shared.then(response => response.clone());
    const request = send(input, init);
    pending.set(key, request);
    if (!scheduled) {
      scheduled = true;
      setTimeout(() => { pending.clear(); scheduled = false; }, 0);
    }
    return request.then(response => {
      if (pending.get(key) === request) pending.delete(key);
      return response;
    }, error => {
      if (pending.get(key) === request) pending.delete(key);
      throw error;
    });
  };
}
