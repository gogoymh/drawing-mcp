// Live preview: a tiny local web page that shows the canvas while the agent paints.
// GET /            the page (pushes updates over Server-Sent Events, no polling)
// GET /canvas.png  the composited canvas (encoded on demand, cached per revision)
// GET /canvas.svg  the layered vector SVG export (encoded on demand, cached per revision)
// GET /animation.png  in animation mode, every frame as a looping APNG (cached per revision)
// GET /state       { rev, width, height, subject, layers, brush, color }
// GET /events      SSE stream: one "rev" event per change, one "feedback" event (unread count) per comment change
// GET /feedback    the user's comments; POST /feedback {x, y, width?, height?, comment} adds one (JSON only)
// GET /feedback/:id/before.png, /feedback/:id/after.png   crop of the comment area when it was left / when the agent resolved it
// GET /feedback/:id/:round/before.png, .../after.png       the same crops for an earlier round of a reopened comment
// POST /feedback/:id/reopen {reason}   open a resolved comment again with a one-line reason (JSON only)
import { createServer } from 'node:http';
import { encodePNG } from './png.js';

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Drawing preview</title>
<style>
:root{--bg:#f5f5f7;--card:#fff;--fg:#1d1d1f;--mute:#86868b;--line:#e5e5ea;--chk:#e9e9ee;--dot:#30d158;--acc:#0a84ff}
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
#img{display:block;max-width:calc(100vw - 300px);max-height:calc(100vh - 110px);width:auto;height:auto;image-rendering:pixelated}
aside{width:240px;border-left:1px solid var(--line);padding:16px;overflow:auto;background:var(--card)}
h2{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:0 0 8px}
ol{list-style:none;margin:0 0 20px;padding:0;display:flex;flex-direction:column-reverse;gap:2px}
li{display:flex;gap:8px;padding:6px 8px;border-radius:8px}li.on{background:var(--bg);font-weight:600}li.off{color:var(--mute);text-decoration:line-through}
li span:last-child{margin-left:auto;color:var(--mute);font-weight:400}
#brush{display:flex;align-items:center;gap:8px}#sw{width:18px;height:18px;border-radius:50%;border:1px solid var(--line)}
#frame{position:relative}#ov{position:absolute;inset:0;cursor:crosshair;touch-action:none}
.mk{position:absolute;border:2px solid var(--acc);border-radius:4px;background:color-mix(in srgb,var(--acc) 12%,transparent);pointer-events:none}
.mk.pt{width:14px;height:14px;border-radius:50%;transform:translate(-50%,-50%);background:var(--acc);border-color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.4)}
.mk.done{--acc:var(--mute);opacity:.55}.mk.draft{border-style:dashed}
.mk b{position:absolute;top:-9px;left:-9px;min-width:18px;height:18px;border-radius:9px;background:var(--acc);color:#fff;font:600 11px/18px system-ui;text-align:center;padding:0 4px}
.mk.pt b{top:-14px;left:8px}
#pop{position:absolute;display:none;z-index:2;width:240px;padding:8px;border-radius:12px;background:var(--card);border:1px solid var(--line);box-shadow:0 8px 24px rgba(0,0,0,.25)}
#pop textarea{width:100%;height:56px;resize:none;border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;background:var(--bg);color:var(--fg);outline:none}
#pop textarea:focus{border-color:var(--acc)}#pop div{display:flex;gap:6px;justify-content:flex-end;margin-top:6px}
button{font:600 12px system-ui;border:0;border-radius:8px;padding:6px 12px;cursor:pointer;background:var(--bg);color:var(--fg)}button.go{background:var(--acc);color:#fff}button:disabled{opacity:.4}
#badge{display:none;min-width:18px;height:18px;padding:0 6px;border-radius:9px;background:#ff3b30;color:#fff;font:700 11px/18px system-ui;text-align:center;letter-spacing:0}
#badge.on{display:inline-block}h2.fb{display:flex;align-items:center;gap:6px}
#fb{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
#fb li{display:block;padding:8px 10px;border-radius:10px;background:var(--bg);font-weight:400;text-decoration:none;color:var(--fg)}
#fb li.done{color:var(--mute)}#fb li.done .c{text-decoration:line-through}#fb .n{font-weight:600;margin-right:4px}
#fb .s{font-size:11px;color:var(--mute);margin-left:0}#fb .s.new{color:#ff3b30;font-weight:600}#fb .r{display:block;margin-top:4px;font-size:12px;color:var(--mute)}
#hint{color:var(--mute);font-size:12px;margin:0 0 8px}
#fb .cmp{display:flex;gap:6px;margin-top:8px}#fb figure{flex:1;margin:0;min-width:0}
#fb figure img{display:block;width:100%;aspect-ratio:var(--ar,1);object-fit:contain;image-rendering:pixelated;border-radius:6px;border:1px solid var(--line);
background:conic-gradient(var(--chk) 25%,var(--card) 0 50%,var(--chk) 0 75%,var(--card) 0) 0 0/8px 8px}
#fb figcaption{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin-top:3px;text-align:center}
#fb .re{margin-top:8px;width:100%;background:var(--card);border:1px solid var(--line)}#fb .re:hover{border-color:var(--acc);color:var(--acc)}
#fb .why{display:block;margin-top:4px;font-size:12px;color:#ff9f0a}
#fb .ask{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;justify-content:flex-end}#fb .ask input{flex:1 1 100%;min-width:0;border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;font-size:12px;background:var(--card);color:var(--fg);outline:none}
#fb .ask input:focus{border-color:var(--acc)}#fb .ask button{padding:6px 8px}
#fb details{margin-top:8px;border-top:1px solid var(--line);padding-top:6px}#fb summary{cursor:pointer;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);list-style:none}
#fb summary::-webkit-details-marker{display:none}#fb summary::before{content:'›';display:inline-block;margin-right:6px;transition:transform .15s}#fb details[open] summary::before{transform:rotate(90deg)}
#fb .hr{margin-top:8px;padding-top:8px;border-top:1px dashed var(--line)}#fb .hr:first-of-type{border-top:0;padding-top:0}#fb .hr b{font-size:11px;font-weight:600;color:var(--mute)}#fb .hr .cmp{margin-top:4px}
#play{display:none;margin-left:8px}#play.on{display:inline-block}#play.go{background:var(--acc);color:#fff}.playing #ov{pointer-events:none}
@media (max-width:640px){main{flex-direction:column}aside{width:auto;border-left:0;border-top:1px solid var(--line)}#img{max-width:calc(100vw - 32px);max-height:60vh}#stage{padding:16px}}
</style></head><body>
<header id="hd"><span class="dot"></span><b>Drawing preview</b><span id="subj"></span><span id="meta">waiting for a canvas…</span><a id="svgdl" href="canvas.svg" download="drawing.svg" style="display:none;margin-left:8px;font:600 12px system-ui;padding:6px 10px;border-radius:8px;background:var(--card);border:1px solid var(--line);color:var(--fg);text-decoration:none" title="Download layered vector SVG">SVG</a><button id="play" title="Play every frame in a loop">Play</button></header>
<main><div id="stage"><div id="frame"><img id="img" alt="canvas"><div id="ov" title="Click a spot or drag a box to comment"></div>
<div id="pop"><textarea id="txt" maxlength="500" placeholder="What should change here?"></textarea><div><button id="cancel">Cancel</button><button id="send" class="go">Send</button></div></div></div></div>
<aside><h2 class="fb">Feedback <span id="badge" title="Comments the agent has not read yet"></span></h2><p id="hint">Click a spot or drag a box on the picture to comment.</p><ul id="fb"></ul>
<h2 style="margin-top:20px">Layers</h2><ol id="layers"></ol><h2>Brush</h2><div id="brush"></div></aside></main>
<script>
const $=(id)=>document.getElementById(id);let shown=-1,busy=false,want=0,frame=null,playing=false;
async function refresh(){if(busy)return;busy=true;try{while(want!==shown){const r=want;
const s=await (await fetch('state')).json();if(!s.width){shown=r;break}
await new Promise((ok)=>{const im=new Image();im.onload=im.onerror=()=>{$('img').src=im.src;ok()};frame=s.animation?s.animation.frame:null;if(!s.animation)playing=false;document.body.classList.toggle('playing',playing);
$('play').classList.toggle('on',!!s.animation);$('play').classList.toggle('go',playing);$('play').textContent=playing?'Show frame':'Play';
im.src=(playing?'animation.png':'canvas.png')+'?rev='+s.rev});
const sc=Math.floor(512/Math.max(s.width,s.height));$('img').style.width=sc>1?s.width*sc+'px':'';$('img').style.imageRendering=sc>1?'pixelated':'auto';
$('subj').textContent=s.subject?'· '+s.subject:'';$('meta').textContent=s.width+'×'+s.height+(s.animation?(playing?' · all '+s.animation.frameCount+' frames':' · frame '+s.animation.frame+'/'+s.animation.frameCount)+' · '+s.animation.fps+' fps':'')+(s.symmetry&&s.symmetry.mode!=='off'?' · sym:'+s.symmetry.mode:'')+(s.selection?' · selected':'')+' · rev '+s.rev;$('svgdl').style.display='inline-block';$('svgdl').href='canvas.svg?rev='+s.rev;
$('layers').innerHTML=s.layers.map(l=>'<li class="'+(l.active?'on ':'')+(l.visible?'':'off')+'"><span></span><span></span></li>').join('');
[...$('layers').children].forEach((li,i)=>{const l=s.layers[i];li.children[0].textContent=(l.clipToBelow?'↳ ':'')+l.name+(l.alphaLock?' [lock]':'')+(l.blendMode?' · '+l.blendMode:'');li.children[1].textContent=Math.round(l.opacity*100)+'%'});
$('brush').innerHTML='<span id="sw"></span><span></span>';$('sw').style.background='rgba('+s.color.slice(0,3).join(',')+','+s.color[3]/255+')';
$('brush').lastChild.textContent=s.brush;const nd=s.width+'x'+s.height;if(!dims||dims.k!==nd){dims={w:s.width,h:s.height,k:nd}}drawMarks();shown=s.rev>=want?s.rev:r;}}finally{busy=false}}
let dims=null,items=[],draft=null,drag=null;
function scale(){const r=$('img').getBoundingClientRect();return dims&&r.width?r.width/dims.w:1}
function pos(e){const r=$('img').getBoundingClientRect(),k=scale();return[Math.min(dims.w-1,Math.max(0,Math.floor((e.clientX-r.left)/k))),Math.min(dims.h-1,Math.max(0,Math.floor((e.clientY-r.top)/k)))]}
function mark(f,n,cls){const d=document.createElement('div'),k=scale();d.className='mk '+cls+(f.width?'':' pt');
if(f.width){Object.assign(d.style,{left:f.x*k+'px',top:f.y*k+'px',width:f.width*k+'px',height:f.height*k+'px'})}else{Object.assign(d.style,{left:(f.x+.5)*k+'px',top:(f.y+.5)*k+'px'})}
if(n){const b=document.createElement('b');b.textContent=n;d.appendChild(b)}return d}
function drawMarks(){const ov=$('ov');ov.replaceChildren();if(!dims)return;
items.forEach(f=>ov.appendChild(mark(f.box||f.point,f.id,f.resolved?'done':'')));if(draft)ov.appendChild(mark(draft,'','draft'))}
let asking=null,held=null,unreadNow=0;const openHist=new Set();
function render(unread){unreadNow=unread;if(asking&&asking.el&&document.activeElement===asking.el){held=unread;return}held=null;
$('badge').textContent=unread;$('badge').classList.toggle('on',unread>0);document.title=(unread?'('+unread+') ':'')+'Drawing preview';
if(asking&&!items.some(f=>f.id===asking.id&&f.resolved))asking=null;
$('fb').replaceChildren(...items.slice().reverse().map(card));drawMarks()}
function span(cls,t){const e=document.createElement('span');e.className=cls;e.textContent=t;return e}
function card(f){const li=document.createElement('li');li.className=f.resolved?'done':'';const h=f.history||[];
li.append(span('n','#'+f.id),span('c',f.comment),span('s'+(f.read?'':' new'),f.resolved?' · resolved':f.read?' · seen by agent':f.reopened?' · reopened':' · new'));
if(f.reply)li.append(span('r','↳ '+f.reply));
if(!f.resolved&&h.length)li.append(span('why','↺ '+h[h.length-1].reason));
if(f.resolved&&f.crop&&f.crop.after){li.append(compare(f,'feedback/'+f.id+'/',f.resolvedAt||''));li.append(asking&&asking.id===f.id?askRow(f):reopenButton(f))}
if(h.length)li.append(history(f,h));return li}
function reopenButton(f){const b=document.createElement('button');b.className='re';b.textContent='Reopen';b.title='Not right yet? Send it back to the agent';
b.onclick=()=>{asking={id:f.id,value:'',focus:true};render(unreadNow)};return b}
function askRow(f){const d=document.createElement('div');d.className='ask';const i=document.createElement('input');i.maxLength=200;i.placeholder='What is still wrong?';i.value=asking.value;
i.setAttribute('aria-label','Why reopen #'+f.id);asking.el=i;
const no=document.createElement('button');no.textContent='Cancel';const go=document.createElement('button');go.className='go';go.textContent='Reopen';
for(const b of [no,go])b.addEventListener('pointerdown',e=>e.preventDefault()); // keep the input focused while a button is pressed
const send=()=>{const reason=i.value.trim();if(!reason){i.focus();return}reopen(f.id,reason,go)};
i.addEventListener('input',()=>{asking.value=i.value});
i.addEventListener('keydown',e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();send()}else if(e.key==='Escape'){e.preventDefault();no.onclick()}});
i.addEventListener('blur',()=>{if(held!=null)render(held)});
no.onclick=()=>{asking=null;render(unreadNow)};go.onclick=send;
d.append(i,no,go);if(asking.focus){asking.focus=false;setTimeout(()=>i.focus(),0)}return d}
function history(f,h){const d=document.createElement('details');d.open=openHist.has(f.id);
d.addEventListener('toggle',()=>{d.open?openHist.add(f.id):openHist.delete(f.id)});
const sm=document.createElement('summary');sm.textContent='History · '+h.length+(h.length>1?' rounds':' round');d.append(sm);
for(const r of h){const row=document.createElement('div');row.className='hr';const t=document.createElement('b');t.textContent='Round '+r.round;row.append(t);
if(f.crop)row.append(compare(f,'feedback/'+f.id+'/'+r.round+'/',r.round));
row.append(span('r','↳ '+(r.reply||'No reply')),span('why','↺ '+r.reason));d.append(row)}return d}
function compare(f,base,v){const d=document.createElement('div');d.className='cmp';d.style.setProperty('--ar',f.crop.width+'/'+f.crop.height);
for(const w of ['before','after']){const fg=document.createElement('figure'),im=document.createElement('img'),cap=document.createElement('figcaption');
im.alt=w+' #'+f.id;im.loading='lazy';im.src=base+w+'.png?v='+encodeURIComponent(v);cap.textContent=w==='before'?'Before':'After';fg.append(im,cap);d.append(fg)}return d}
async function reopen(id,reason,b){b.disabled=true;try{const r=await fetch('feedback/'+id+'/reopen',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({reason})});
if(!r.ok){alert((await r.json()).error);return}asking=null;await loadFeedback()}finally{b.disabled=false}}
async function loadFeedback(){const d=await (await fetch('feedback')).json();items=d.feedback;render(d.unread)}
function openPop(){const p=$('pop'),k=scale(),f=draft;p.style.display='block';
const fw=$('frame').clientWidth,x=Math.min(Math.max(0,(f.x+(f.width||0))*k+8),Math.max(0,fw-248));p.style.left=x+'px';p.style.top=Math.max(0,f.y*k)+'px';$('txt').value='';$('txt').focus()}
function closePop(){$('pop').style.display='none';draft=null;drawMarks()}
$('ov').addEventListener('pointerdown',e=>{if(!dims||e.button)return;$('ov').setPointerCapture(e.pointerId);drag=pos(e);draft={x:drag[0],y:drag[1]};drawMarks()});
$('ov').addEventListener('pointermove',e=>{if(!drag)return;const[x,y]=pos(e),x0=Math.min(x,drag[0]),y0=Math.min(y,drag[1]),w=Math.abs(x-drag[0])+1,h=Math.abs(y-drag[1])+1;
draft=(w*scale()<6&&h*scale()<6)?{x:drag[0],y:drag[1]}:{x:x0,y:y0,width:w,height:h};drawMarks()});
$('ov').addEventListener('pointerup',()=>{if(!drag)return;drag=null;openPop()});
$('cancel').onclick=closePop;
$('txt').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('send').click()}else if(e.key==='Escape')closePop()});
$('send').onclick=async()=>{const comment=$('txt').value.trim();if(!comment||!draft)return;$('send').disabled=true;
try{const r=await fetch('feedback',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...draft,comment,frame})});
if(!r.ok){alert((await r.json()).error);return}closePop();loadFeedback()}finally{$('send').disabled=false}};
$('play').onclick=()=>{playing=!playing;closePop();shown=-1;refresh()};
addEventListener('resize',drawMarks);
function connect(){const es=new EventSource('events');es.onopen=()=>$('hd').classList.add('live');
es.addEventListener('rev',(e)=>{want=+e.data;refresh()});es.addEventListener('feedback',()=>loadFeedback());es.onerror=()=>$('hd').classList.remove('live');}
connect();
</script></body></html>`;

/**
 * Start the preview server for a DrawingBoard. Listens on 127.0.0.1 only.
 * @returns {Promise<{ url: string, notify: () => void, close: () => void }>}
 */
export function startPreview({ board, log = () => {}, port = 0, host = '127.0.0.1' }) {
  const clients = new Set();
  let cache = { rev: -1, png: null };
  let svgCache = { rev: -1, svg: null };
  let movie = { rev: -1, png: null };

  const state = () => {
    const c = board.canvas;
    return c
      ? { rev: board.rev, width: c.width, height: c.height, subject: board.subject, layers: c.layerInfo(), brush: board.brushName, color: board.color, symmetry: board.symmetry, selection: !!c.selection, unread: board.unread(), ...(board.animation && { animation: board.animationInfo() }) }
      : { rev: board.rev, unread: 0 };
  };

  const server = createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    const json = (code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    /** Read a small JSON body, then answer with code and what act returns. */
    const postJSON = (what, code, act) => {
      res.setHeader('connection', 'close');
      // JSON only: a cross-site form cannot send application/json without a CORS preflight, which this server never answers.
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) { json(415, { error: 'Send JSON' }); return; }
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (d) => { body += d; if (body.length > 8192) { json(413, { error: 'Request too large' }); req.destroy(); } });
      req.on('end', () => {
        if (res.writableEnded) return;
        try { json(code, act(body.trim() ? JSON.parse(body) : {})); }
        catch (err) { log(`preview ${what} rejected: ${err.message}`); json(400, { error: err.message }); }
      });
    };
    if (path === '/feedback' && req.method === 'POST') { postJSON('feedback', 201, (b) => board.addFeedback(b)); return; }
    const reopen = req.method === 'POST' && path.match(/^\/feedback\/(\d+)\/reopen$/);
    if (reopen) { postJSON('reopen', 200, (b) => board.reopenFeedback(+reopen[1], b.reason)); return; }
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    const crop = path.match(/^\/feedback\/(\d+)\/(?:(\d+)\/)?(before|after)\.png$/);
    if (crop) {
      res.setHeader('connection', 'close');
      const png = board.feedbackCrop(+crop[1], crop[3], crop[2]);
      if (!png) { res.writeHead(404, { 'content-type': 'text/plain' }).end('No such crop'); return; }
      // A versioned URL (?v=) never changes its picture, so the page can redraw the list without flicker.
      const cache = /[?&]v=/.test(req.url) ? 'private, max-age=86400, immutable' : 'no-store';
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': cache }).end(png);
      return;
    }
    if (path !== '/events') res.setHeader('connection', 'close'); // one-shot fetches: don't hold sockets open
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAGE);
    } else if (path === '/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(state()));
    } else if (path === '/feedback') {
      json(200, { unread: board.unread(), feedback: board.feedbackList() });
    } else if (path === '/canvas.png') {
      const c = board.canvas;
      if (!c) { res.writeHead(404, { 'content-type': 'text/plain' }).end('No canvas yet'); return; }
      if (cache.rev !== board.rev || !cache.png) {
        const t = Date.now();
        cache = { rev: board.rev, png: encodePNG(c.width, c.height, c.composite()) };
        log(`preview encoded rev ${board.rev} (${c.width}x${c.height}, ${cache.png.length} bytes) in ${Date.now() - t}ms`);
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'x-rev': String(cache.rev) }).end(cache.png);
    } else if (path === '/canvas.svg') {
      const c = board.canvas;
      if (!c) { res.writeHead(404, { 'content-type': 'text/plain' }).end('No canvas yet'); return; }
      if (svgCache.rev !== board.rev || !svgCache.svg) {
        const t = Date.now();
        svgCache = { rev: board.rev, svg: board.canvasSVG().svg };
        log(`preview encoded SVG rev ${board.rev} (${svgCache.svg.length} bytes) in ${Date.now() - t}ms`);
      }
      res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store', 'x-rev': String(svgCache.rev) }).end(svgCache.svg);
    } else if (path === '/animation.png') {
      if (!board.animation) { res.writeHead(404, { 'content-type': 'text/plain' }).end('No animation'); return; }
      if (movie.rev !== board.rev || !movie.png) {
        const t = Date.now();
        movie = { rev: board.rev, png: board.animationPNG(512) };
        log(`preview encoded animation rev ${board.rev} (${board.animation.frames.length} frames, ${movie.png.length} bytes) in ${Date.now() - t}ms`);
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'x-rev': String(movie.rev) }).end(movie.png);
    } else if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`retry: 1000\nevent: rev\ndata: ${board.rev}\n\nevent: feedback\ndata: ${board.unread()}\n\n`);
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
        notifyFeedback: () => { for (const res of clients) res.write(`event: feedback\ndata: ${board.unread()}\n\n`); },
        close: () => { for (const res of clients) res.end(); server.closeAllConnections?.(); server.close(); },
      });
    });
  });
}
