// Live preview: a tiny local web page that shows the canvas while the agent paints.
// GET /            the page (pushes updates over Server-Sent Events, no polling)
// GET /canvas.png  the composited canvas (encoded on demand, cached per revision)
// GET /state       { rev, width, height, subject, layers, brush, color }
// GET /events      SSE stream: one "rev" event per change
import { createServer } from 'node:http';
import { encodePNG } from './png.js';

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Drawing preview</title>
<style>
:root{--bg:#f5f5f7;--card:#fff;--fg:#1d1d1f;--mute:#86868b;--line:#e5e5ea;--chk:#e9e9ee;--dot:#30d158}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--fg:#f5f5f7;--mute:#98989d;--line:#2c2c2e;--chk:#2a2a2d}}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{background:var(--bg);color:var(--fg);font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:10px;padding:14px 20px;border-bottom:1px solid var(--line)}
header b{font-weight:600}#meta{color:var(--mute);margin-left:auto;font-variant-numeric:tabular-nums}
.dot{width:8px;height:8px;border-radius:50%;background:var(--mute)}.live .dot{background:var(--dot);box-shadow:0 0 8px var(--dot)}
main{flex:1;display:flex;min-height:0}
#stage{flex:1;display:grid;place-items:center;padding:24px;min-width:0}
#frame{max-width:100%;max-height:100%;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,.18);
background:conic-gradient(var(--chk) 25%,var(--card) 0 50%,var(--chk) 0 75%,var(--card) 0) 0 0/16px 16px}
#img{display:block;max-width:calc(100vw - 300px);max-height:calc(100vh - 110px);image-rendering:pixelated}
aside{width:240px;border-left:1px solid var(--line);padding:16px;overflow:auto;background:var(--card)}
h2{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:0 0 8px}
ol{list-style:none;margin:0 0 20px;padding:0;display:flex;flex-direction:column-reverse;gap:2px}
li{display:flex;gap:8px;padding:6px 8px;border-radius:8px}li.on{background:var(--bg);font-weight:600}li.off{color:var(--mute);text-decoration:line-through}
li span:last-child{margin-left:auto;color:var(--mute);font-weight:400}
#brush{display:flex;align-items:center;gap:8px}#sw{width:18px;height:18px;border-radius:50%;border:1px solid var(--line)}
@media (max-width:640px){main{flex-direction:column}aside{width:auto;border-left:0;border-top:1px solid var(--line)}#img{max-width:calc(100vw - 32px);max-height:60vh}#stage{padding:16px}}
</style></head><body>
<header id="hd"><span class="dot"></span><b>Drawing preview</b><span id="subj"></span><span id="meta">waiting for a canvas…</span></header>
<main><div id="stage"><div id="frame"><img id="img" alt="canvas"></div></div>
<aside><h2>Layers</h2><ol id="layers"></ol><h2>Brush</h2><div id="brush"></div></aside></main>
<script>
const $=(id)=>document.getElementById(id);let shown=-1,busy=false,want=0;
async function refresh(){if(busy)return;busy=true;try{while(want!==shown){const r=want;
const s=await (await fetch('state')).json();if(!s.width){shown=r;break}
await new Promise((ok)=>{const im=new Image();im.onload=im.onerror=()=>{$('img').src=im.src;ok()};im.src='canvas.png?rev='+s.rev});
const sc=Math.max(1,Math.floor(512/Math.max(s.width,s.height)));$('img').style.width=s.width*sc+'px';
$('subj').textContent=s.subject?'· '+s.subject:'';$('meta').textContent=s.width+'×'+s.height+' · rev '+s.rev;
$('layers').innerHTML=s.layers.map(l=>'<li class="'+(l.active?'on ':'')+(l.visible?'':'off')+'"><span></span><span></span></li>').join('');
[...$('layers').children].forEach((li,i)=>{li.children[0].textContent=s.layers[i].name;li.children[1].textContent=Math.round(s.layers[i].opacity*100)+'%'});
$('brush').innerHTML='<span id="sw"></span><span></span>';$('sw').style.background='rgba('+s.color.slice(0,3).join(',')+','+s.color[3]/255+')';
$('brush').lastChild.textContent=s.brush;shown=s.rev>=want?s.rev:r;}}finally{busy=false}}
function connect(){const es=new EventSource('events');es.onopen=()=>$('hd').classList.add('live');
es.addEventListener('rev',(e)=>{want=+e.data;refresh()});es.onerror=()=>$('hd').classList.remove('live');}
connect();
</script></body></html>`;

/**
 * Start the preview server for a DrawingBoard. Listens on 127.0.0.1 only.
 * @returns {Promise<{ url: string, notify: () => void, close: () => void }>}
 */
export function startPreview({ board, log = () => {}, port = 0, host = '127.0.0.1' }) {
  const clients = new Set();
  let cache = { rev: -1, png: null };

  const state = () => {
    const c = board.canvas;
    return c
      ? { rev: board.rev, width: c.width, height: c.height, subject: board.subject, layers: c.layerInfo(), brush: board.brushName, color: board.color }
      : { rev: board.rev };
  };

  const server = createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (path !== '/events') res.setHeader('connection', 'close'); // one-shot fetches: don't hold sockets open
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAGE);
    } else if (path === '/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(state()));
    } else if (path === '/canvas.png') {
      const c = board.canvas;
      if (!c) { res.writeHead(404, { 'content-type': 'text/plain' }).end('No canvas yet'); return; }
      if (cache.rev !== board.rev || !cache.png) {
        const t = Date.now();
        cache = { rev: board.rev, png: encodePNG(c.width, c.height, c.composite()) };
        log(`preview encoded rev ${board.rev} (${c.width}x${c.height}, ${cache.png.length} bytes) in ${Date.now() - t}ms`);
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'x-rev': String(cache.rev) }).end(cache.png);
    } else if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`retry: 1000\nevent: rev\ndata: ${board.rev}\n\n`);
      clients.add(res);
      log(`preview viewer connected (${clients.size} open)`);
      req.on('close', () => { clients.delete(res); log(`preview viewer left (${clients.size} open)`); });
    } else {
      res.writeHead(404).end();
    }
  });
  server.unref(); // never keep the MCP process alive on its own

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const url = `http://${host}:${server.address().port}/`;
      log(`preview ready at ${url}`);
      resolve({
        url,
        notify: () => { for (const res of clients) res.write(`event: rev\ndata: ${board.rev}\n\n`); },
        close: () => { for (const res of clients) res.end(); server.closeAllConnections?.(); server.close(); },
      });
    });
  });
}
