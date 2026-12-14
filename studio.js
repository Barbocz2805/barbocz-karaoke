(() => {
'use strict';
const $=id=>document.getElementById(id);
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const files=new Map(), unsafe=new Set();
let cfg,guide,orchestra, mode='guide', phase='idle', here=0, ctx, gain, source, buffer, buffered='', serial=0;
let start=0, from=0, recorder=null, stream=null, input=null, analyser=null, levels, raf, interval, due=0, screenLock=null, mark=-1;
const note=(s,warn=false)=>{$('status').textContent=s;$('status').classList.toggle('warn',warn)};
const inSession=()=>['capture','count','asking'].includes(phase);
function locked(state){
 phase=state;
 const busy=phase!=='idle',cap=inSession(),ready=!['loading','saving'].includes(state);
 for (const id of ['guide','instrument','openTakes']) $(id).disabled=busy;
 for (const id of ['zero','seek','play']) $(id).disabled=!ready||cap;
 $('rec').disabled=!ready||phase==='preview';
 $('recText').textContent=phase==='capture'?'Stopp':cap?'Abbrechen':phase==='saving'?'Sichern …':'Aufnehmen';
 $('playText').textContent=phase==='preview'?'Pause':here>0&&here<cfg.duration?'Weiter':'Üben';
 $('play').classList.toggle('playing',state==='preview');
 $('rec').classList.toggle('active',cap);
 $('signal').hidden=!['capture','count'].includes(state);
 for(const b of $('lines').children)b.disabled=cap||!ready;
 for(const a of document.querySelectorAll('article audio')){a.controls=!busy;if(busy)a.pause()}
 for(const b of document.querySelectorAll('article button'))b.disabled=busy;
 for(const a of document.querySelectorAll('article a'))a.hidden=busy;
}
function paint(t){
 const rows=cfg.rows, i=rows.findIndex(x=>x.end>t), r=rows[i], next=i>=0?rows[i+1]:null;
 const singing=r&&t>=r.at&&phase!=='count';
 const active=phase==='capture'||phase==='preview';
 let cue='Ausklang';
 if(r){
  cue=singing?(r.note?'Jetzt singen · '+r.note:'Jetzt singen'):
      active?'Einsatz in '+Math.ceil(r.at-t)+' s':'Einsatz bei '+clock(Math.round(r.at));
 }
 if(phase==='count')cue='Bereit?  '+Math.max(1,Math.ceil(due-ctx.currentTime));
 $('badge').textContent=cue;
 $('words').textContent=r?r.line:'Das Orchester klingt aus.';
 $('words').parentElement.classList.toggle('sing',!!singing);
 $('nextFlag').textContent=next?'Danach':r?'Letzte Zeile':'';
 $('next').textContent=next?next.line:r?'':clock(cfg.duration);
 $('pos').textContent=clock(t);
 if(!dragging)$('seek').value=String(t);
 if(i!==mark){mark=i;[...$('lines').children].forEach((el,k)=>el.setAttribute('aria-current',String(i===k)))}
}
let dragging=false;
function ahead(t){
 if(!['idle','preview'].includes(phase))return;
 const play=phase==='preview';
 if(play)end();
 here=Math.max(0,Math.min(cfg.duration,t));
 locked('idle');paint(here);
 if(play&&here<cfg.duration)begin(false);
 else note('Start bei '+clock(here)+'. Du kannst üben oder aufnehmen.');
}
function gotoTop(){window.scrollTo?.({top:0,behavior:'instant'})}
function wire(){
 $('title').textContent=cfg.title;$('subtitle').textContent='Für '+cfg.singer;
 $('duration').textContent=clock(cfg.duration);$('seek').max=String(cfg.duration);
 $('lines').replaceChildren();
 for(const x of cfg.rows){
  const b=document.createElement('button'),at=document.createElement('time'),line=document.createElement('span');
  line.lang='en';line.textContent=x.line;at.textContent=clock(Math.round(x.at));
  if(x.note){const n=document.createElement('small');n.lang='de';n.textContent=x.note;line.append(n)}
  b.append(at,line);b.onclick=()=>{$('all').open=false;gotoTop();ahead(x.at-3)};$('lines').append(b);
 }
 $('gate').hidden=true;$('studio').hidden=false;
 $('zero').onclick=()=>ahead(0);
 $('play').onclick=()=>phase==='preview'?end():begin(false);
 $('rec').onclick=()=>inSession()?end():begin(true);
 $('seek').oninput=e=>{dragging=true;$('pos').textContent=clock(+e.target.value)};
 $('seek').onchange=e=>{dragging=false;ahead(+e.target.value)};
 $('seek').onpointercancel=()=>{dragging=false};
 $('volume').oninput=e=>gain?.gain.setTargetAtTime(+e.target.value,ctx.currentTime,.015);
 $('openTakes').onclick=()=>reveal();$('back').onclick=gotoTop;
 for(const id of ['guide','instrument']){
  $(id).onclick=()=>{
   if(phase!=='idle')return;
   mode=id;
   for(const opt of ['guide','instrument'])$(opt).setAttribute('aria-pressed',String(mode===opt));
   note((id==='guide'?'Übungsstimmen und Orchester.':'Orchester ohne Gesang.')+' Aufgenommen wird nur dein Mikrofon.');
  };
 }
 locked('idle');paint(0);
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)note('Zum Aufnehmen den vollständigen Link direkt in Safari öffnen. Hier kannst du üben.',true);
 TakeStore.list(cfg.songId).then(takes=>{for(const t of takes.reverse())show(t,true)}).catch(()=>note('Browser kann Aufnahmen hier nicht behalten. Sichere sie nach jedem Durchgang als Datei.',true));
}
function stopMusic(){
 if(source){source.onended=null;try{source.stop()}catch{}source.disconnect();source=null}
}
function freeMic(){
 if(stream)for(const track of stream.getTracks()){track.onended=null;track.onmute=null;track.stop()}
 stream=null;input?.disconnect();input=null;analyser=null;
 if(screenLock)screenLock.release().catch(()=>{});
 screenLock=null;
 $('meter').value=0;$('peak').textContent='';
}
async function awake(id){
 try{
  const fresh=await navigator.wakeLock?.request('screen');
  if(id===serial&&phase!=='idle')screenLock=fresh;
  else if(fresh)await fresh.release();
 }catch{}
}
function now(){return Math.min(cfg.duration,from+Math.max(0,ctx.currentTime-start))}
function end(done=false,why=''){
 if(['idle','saving'].includes(phase))return;
 const old=phase;
 ++serial;clearInterval(interval);cancelAnimationFrame(raf);
 if(['preview','capture'].includes(old))here=done?cfg.duration:now();
 stopMusic();
 if(old==='capture'&&recorder){
  locked('saving');note('Deine Aufnahme wird gesichert …');
  recorder.finishInfo={position:here,why};
  try{if(recorder.state!=='inactive')recorder.stop()}
  catch{locked('idle');note('Aufnahme konnte nicht abgeschlossen werden. Bitte erneut versuchen.',true)}
 }else{
  recorder=null;locked('idle');
  note(why||(old==='preview'?(done?'Fertig. Du kannst jetzt von vorn aufnehmen.':'Pausiert. Für das ganze Lied auf „Zum Anfang“ tippen.'):'Abgebrochen. Das Mikrofon ist aus.'),!!why);
 }
 freeMic();paint(here);
}
function tick(){
 if(!['count','capture','preview'].includes(phase))return;
 const pos=phase==='count'?from:now();paint(pos);
 if(analyser){
  analyser.getByteTimeDomainData(levels);
  let peak=0;for(const x of levels)peak=Math.max(peak,Math.abs((x-128)/128));
  $('timer').textContent=phase==='count'?'Mikrofon':'Aufnahme '+clock(pos-from);
  $('meter').value=Math.max(peak,$('meter').value*.91);
  $('peak').textContent=peak>.955?'Leiser singen':'';
 }
 if(pos>=cfg.duration)end(true);else raf=requestAnimationFrame(tick);
}
function createRecorder(s){
 const format=['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(x=>MediaRecorder.isTypeSupported?.(x));
 const rec=new MediaRecorder(s,format?{mimeType:format}:{}), chunks=[], offset=from;
 rec.ondataavailable=ev=>{if(ev.data?.size)chunks.push(ev.data)};
 rec.onerror=()=>{if(rec===recorder)end(false,'Aufnahme unterbrochen. Prüfe den gespeicherten Teil.')};
 rec.onstop=()=>{
  if(rec!==recorder)return;
  if(phase==='capture')end(false,'Die Aufnahme hat vorzeitig aufgehört.');
  const info=rec.finishInfo||{position:here,why:''};
  recorder=null;freeMic();stopMusic();
  if(!chunks.length){locked('idle');note('Keine Audiodaten. Bitte Mikrofonzugriff prüfen und noch einmal versuchen.',true);return}
  const type=(rec.mimeType||chunks[0].type).split(';')[0], blob=new Blob(chunks,{type});
  const ext=type.includes('mp4')||type.includes('m4a')?'m4a':type.includes('ogg')?'ogg':'webm';
  const date=new Date(), id=Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('');
  const slug=(cfg.title+'-'+cfg.singer).replace(/[^\p{L}\p{N}-]+/gu,'-');
  const take={id,songId:cfg.songId,blob,created:date.getTime(),start:offset,length:Math.max(0,info.position-offset),
    name:slug+'-'+clock(offset).replace(':','m')+'s-'+date.toISOString().replace(/[-:]/g,'').slice(0,15)+'-'+id.slice(0,4)+'.'+ext,
    title:cfg.singer+' · '+date.toLocaleTimeString('de-AT',{hour:'2-digit',minute:'2-digit'})};
  unsafe.add(id);here=offset;locked('idle');paint(here);
  const el=show(take,false);
  note(info.why||'Deine Stimme ist bereit. Jetzt anhören und sichern.',!!info.why);reveal();
  const status=el.querySelector('small');
  status.textContent='Wird im Browser gesichert …';
  TakeStore.save(take).then(()=>{
   unsafe.delete(id);status.textContent='In diesem Browser gespeichert.';
  }).catch(()=>{status.className='warn';status.textContent='Nur bis zum Schließen verfügbar. Jetzt in Dateien sichern.'})
   .finally(()=>{el.querySelector('.delete').hidden=false});
 };
 return rec;
}
function startMusic(id,cap){
 source=ctx.createBufferSource();source.buffer=buffer;source.connect(gain);source.onended=()=>{if(id===serial)end(true)};
 start=ctx.currentTime;
 if(cap)recorder.start(1000);
 locked(cap?'capture':'preview');
 source.start(0,from,Math.min(buffer.duration-from,cfg.duration-from));
 note(cap?'Deine Stimme wird aufgenommen. Bleib bis zum Stopp auf dieser Seite.':'Du übst mit Musik. Das Mikrofon ist aus.');
}
async function begin(cap){
 if(phase!=='idle')return;
 if(cap&&(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)){
  note('Aufnahme hier nicht verfügbar. Öffne den vollständigen HTTPS-Link in Safari.',true);return
 }
 if(here>=cfg.duration-.05)here=0;
 from=here;dragging=false;const id=++serial;
 locked(cap?'asking':'loading');paint(here);gotoTop();
 note(cap?'Mikrofon erlauben und Kopfhörer aufsetzen. Die Musik startet nach dem Einzählen.':'Begleitung wird vorbereitet …');
 try{
  if(!ctx||ctx.state==='closed'){
   ctx=new (window.AudioContext||window.webkitAudioContext)();
   gain=ctx.createGain();gain.connect(ctx.destination);
   ctx.onstatechange=()=>{
    if(['interrupted','suspended','closed'].includes(ctx.state)&&['count','capture','preview'].includes(phase))end(false,'Ton unterbrochen. Prüfe deine letzte Aufnahme.');
   };
  }
  const warm=ctx.resume();warm.catch(()=>{});
  if(cap){
   const s=await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:{ideal:1},echoCancellation:false,autoGainControl:false,noiseSuppression:false}});
   if(serial!==id){s.getTracks().forEach(x=>x.stop());return}
   stream=s;
   for(const tr of s.getTracks()){
    tr.onended=()=>{if(id===serial)end(false,'Mikrofon getrennt. Prüfe deine Aufnahme.')};
    tr.onmute=()=>{if(id===serial&&phase==='capture')end(false,'Mikrofon unterbrochen. Prüfe deine Aufnahme.')};
   }
  }
  await warm;
  if(serial!==id)return;
  gain.gain.value=+$('volume').value;
  if(!buffer||buffered!==mode){
   const want=mode;
   buffer=null;
   const loaded=await ctx.decodeAudioData((want==='guide'?guide:orchestra).slice(0));
   if(serial!==id)return;
   if(Math.abs(loaded.duration-cfg.duration)>.45)throw Error('Dauer');
   buffered=want;buffer=loaded;
  }
  if(ctx.state!=='running')await ctx.resume();
  if(serial!==id)return;
  awake(id);
  if(cap){
   input=ctx.createMediaStreamSource(stream);analyser=ctx.createAnalyser();analyser.fftSize=1024;
   levels=new Uint8Array(analyser.fftSize);input.connect(analyser);
   recorder=createRecorder(stream);locked('count');due=ctx.currentTime+3;note('Einzählen. Die Aufnahme beginnt mit der Musik.');
   interval=setInterval(()=>{
    if(serial!==id)return;
    if(ctx.currentTime>=due){clearInterval(interval);try{startMusic(id,true)}catch{end(false,'Aufnahme konnte nicht starten. Bitte prüfe das Mikrofon.')}}
   },20);
  }else startMusic(id,false);
  tick();
 }catch(e){
  if(id!==serial)return;
  end(false,e.name==='NotAllowedError'?'Mikrofonzugriff in den Website-Einstellungen von Safari erlauben und erneut versuchen.':
      e.name==='NotFoundError'?'Kein Mikrofon verfügbar. Bitte den Audioeingang prüfen.':'Start fehlgeschlagen. Öffne den Link in Safari und versuche es erneut.');
 }
}
function reveal(){$('takes').scrollIntoView?.({block:'start'});}
function updateList(){
 $('takes').hidden=$('openTakes').hidden=!files.size;$('amount').textContent=String(files.size);
}
function show(t,saved){
 if(files.has(t.id))return files.get(t.id);
 const box=document.createElement('article');
 box.innerHTML='<div class="row"><strong></strong><button class="plain delete">Löschen</button></div><p class="muted"></p><audio controls preload="metadata" playsinline></audio><div class="actions"><button>Teilen</button><a>Datei sichern</a></div><small></small>';
 const au=box.querySelector('audio'),link=box.querySelector('a'),share=box.querySelector('.actions button'),remove=box.querySelector('.delete'),status=box.querySelector('small');
 const url=URL.createObjectURL(t.blob);
 box.querySelector('strong').textContent=t.title;
 box.querySelector('p').textContent=new Date(t.created).toLocaleDateString('de-AT')+' · '+clock(Math.round(t.length))+' · ab '+clock(t.start);
 au.src=link.href=url;link.download=t.name;
 au.onplay=()=>{for(const a of document.querySelectorAll('article audio'))if(a!==au)a.pause()};
 if(saved)status.textContent='In diesem Browser gespeichert.';
 link.onclick=()=>{status.textContent='Prüfe die Datei in „Dateien“, bevor du diese Seite schließt.'};
 share.hidden=!TakeStore.canShare(t);
 share.onclick=()=>{
  au.pause();
  TakeStore.share(t).then(()=>{status.textContent='Prüfe die gesicherte Datei oder deine Nachricht.'})
   .catch(err=>{status.textContent=err.name==='AbortError'?'Teilen abgebrochen. Die Aufnahme ist weiter verfügbar.':'Bitte mit „Datei sichern“ speichern und aus „Dateien“ teilen.'});
 };
 remove.hidden=!saved;
 remove.onclick=async()=>{
  if(!confirm('Diese Aufnahme aus dem Browser löschen? Bereits gesicherte Dateien bleiben erhalten.'))return;
  try{await TakeStore.remove(t.id)}catch{if(!unsafe.has(t.id)){status.textContent='Löschen fehlgeschlagen.';return}}
  au.pause();URL.revokeObjectURL(url);files.delete(t.id);unsafe.delete(t.id);box.remove();updateList();
 };
 files.set(t.id,box);$('results').prepend(box);updateList();
 if(phase!=='idle'){au.controls=false;share.disabled=remove.disabled=true;link.hidden=true}
 return box;
}
window.addEventListener('beforeunload',e=>{if(unsafe.size||inSession()||phase==='saving'){e.preventDefault();e.returnValue=''}});
window.addEventListener('pagehide',()=>{end();freeMic()});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&phase!=='idle')end(false,'Seite verlassen. Prüfe deine Aufnahme, bevor du weitermachst.');
});
async function fetchPacket(){
 const local=document.getElementById('bundle');
 if(local){
  const raw=atob(local.textContent.trim()),u=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)u[i]=raw.charCodeAt(i);
  local.remove();return u.buffer;
 }
 const resp=await fetch('./song.bin',{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
 if(!resp.ok)throw Error('Download');
 return resp.arrayBuffer();
}
let packet;
async function unlock(raw){
 if(cfg)return;
 const code=(raw||'').trim().split('#').at(-1);
 $('unlockBox').hidden=true;$('key').value='';
 if(!/^[A-Za-z0-9_-]{43}$/.test(code)){
  $('info').textContent='Öffne den vollständigen Liedlink in Safari oder setze ihn hier ein.';$('unlockBox').hidden=false;return
 }
 $('lock').textContent='Einen Moment …';$('info').textContent='Dein Lied wird geladen und auf diesem Gerät entschlüsselt.';
 try{
  if(!crypto.subtle)throw Error('HTTPS');
  const k=Uint8Array.from(atob(code.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('raw',k,'AES-GCM',false,['decrypt']);k.fill(0);
  if(!packet)packet=await fetchPacket();
  const body=await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.slice(0,12)},key,packet.slice(12));
  const hi=4+new DataView(body).getUint32(0);
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(body,4,hi-4)));
  if(!data.rows?.length||!(data.duration>0)||hi+data.guideBytes+data.instrumentBytes!==body.byteLength)throw Error('Format');
  guide=body.slice(hi,hi+data.guideBytes);orchestra=body.slice(hi+data.guideBytes);
  cfg=data;packet=null;wire();
 }catch(e){
  $('gate').hidden=false;$('studio').hidden=true;cfg=null;$('lock').textContent='Lied gesperrt';
  $('info').textContent=e.name==='OperationError'?'Der Code passt nicht zum Lied. Bitte den vollständigen Link einsetzen.':'Das Lied konnte nicht geöffnet werden. Prüfe die Internetverbindung und öffne den vollständigen Link in Safari.';
  $('unlockBox').hidden=false;
 }
}
$('unlock').onclick=()=>unlock($('key').value);
$('key').onkeydown=e=>{if(e.key==='Enter')unlock($('key').value)};
window.addEventListener('hashchange',()=>{if(!cfg)unlock(location.hash)});
unlock(location.hash);
})();
