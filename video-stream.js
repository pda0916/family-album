// Only handle the player's recovery URL. No video bytes or permissions are cached.
const base = new URL('./stream/', self.location).href;
const api = 'https://family-archive-catalog-amh7q.pda0916.chatgpt.site/api/';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || !request.url.startsWith(base)) return;
  const match = /^(travel\/)?([a-f0-9]{16})\.mp4$/.exec(request.url.slice(base.length));
  if (!match) return;
  const source = api + (match[1] || '') + 'original/' + match[2] +
    (match[1] && match[2] === 'f00b5191a93b03bf' ? '?stream=1' : '');
  event.respondWith(stream(request, source).catch(() => Response.error()));
});

async function stream(request, source) {
  const range = request.headers.get('Range');
  const bounds = range && /^bytes=(\d+)-(\d*)$/.exec(range);
  if (range && !bounds) return new Response(null, {status:416});
  const start = bounds ? Number(bounds[1]) : 0;
  let offset = start, reader, total, retries = 0;
  const controller = new AbortController();
  const stop = () => controller.abort();
  request.signal.addEventListener('abort', stop, {once:true});
  async function connect() {
    while (!controller.signal.aborted) {
      try {
        // An open-ended range exposes the remaining length even when CORS
        // hides Content-Range. Never append a response that ignored a seek.
        const response = await fetch(source, {
          headers:{Range:'bytes=' + offset + '-'}, referrerPolicy:'no-referrer',
          credentials:'omit', cache:'no-store', signal:controller.signal
        });
        const size = Number(response.headers.get('Content-Length'));
        if (response.status === 206 && Number.isSafeInteger(size) && size > 0 &&
            (!total || total === size + offset)) {
          total = size + offset;
          reader = response.body.getReader();
          return;
        }
        await response.body?.cancel();
        if ([403,404,416].includes(response.status)) stop();
      } catch {}
      if (controller.signal.aborted || ++retries > 2) break;
    }
    throw new Error('Video unavailable');
  }
  await connect();
  const end = bounds?.[2] ? Math.min(Number(bounds[2]), total-1) : total-1;
  if (end < start) {
    stop();
    return new Response(null, {status:416});
  }
  const headers = new Headers({
    'Content-Type':'video/mp4', 'Accept-Ranges':'bytes',
    'Content-Length':String(end-start+1), 'Cache-Control':'private, no-store'
  });
  if (range) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + total);
  const body = new ReadableStream({
    async pull(out) {
      while (offset <= end) {
        let packet;
        try { packet = await reader.read(); } catch {}
        if (!packet || packet.done) {
          if (++retries > 2 || controller.signal.aborted) throw new Error('Interrupted video');
          await connect();
          continue;
        }
        const chunk = packet.value.subarray(0, end-offset+1);
        offset += chunk.length;
        out.enqueue(chunk);
        if (offset > end) { out.close(); stop(); }
        return;
      }
    },
    cancel:stop
  });
  return new Response(body, {status:range ? 206 : 200, headers});
}
