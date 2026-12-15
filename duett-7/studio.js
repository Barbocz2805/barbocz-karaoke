(() => {
'use strict';
const $=id=>document.getElementById(id);
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const files=new Map(), unsafe=new Set();
let cfg, tracks, mode='guide', phase='idle', here=0, ctx, gain, source, buffer, buffered='', serial=0;
let start=0, from=0, recorder=null, stream=null, input=null, analyser=null, levels, raf, interval, due=0, screenLock=null, mark=-1;
const note=(s,warn=false)=>{$('status').textContent=s;$('status').classList.toggle('warn',warn)};
let startup, countGuard;
const watch=(id,ms,msg)=>setTimeout(()=>{
 if(serial===id&&['asking','loading','count'].includes(phase))end(false,msg);
},ms);
const inSession=()=>['capture','count','asking'].includes(phase);
const beat=.75, modes=['guide','partner','instrument'];
let focusRow=null,lineOnly=null,edge=null;
let displayed,activeGroup=-1;
const leadSounds=[];
function cueWords(row,t,singing){
 const box=$('words');
 if(displayed!==row||!box.textContent){
  displayed=row;activeGroup=-1;
  const text=row?.line||'Das Orchester klingt aus.';
  box.replaceChildren();box.setAttribute('aria-label',text);
  if(!row?.groups?.length){box.textContent=text;return}
  const wrap=document.createElement('span'),words=text.split(/\s+/);
  const cuts=[0,...row.groups.map(g=>g[0]),words.length];
  for(let i=1;i<cuts.length;i++){
   const span=document.createElement('span');
   span.textContent=words.slice(cuts[i-1],cuts[i]).join(' ');
   if(i>1)wrap.append(' ');
   wrap.append(span);
  }
  box.append(wrap);
 }
 if(!row?.groups?.length)return;
 const k=singing?row.groups.filter(g=>t-row.at>=g[1]).length:-1;
 if(k===activeGroup)return;
 activeGroup=k;
 [...box.firstElementChild.children].forEach((el,j)=>{
   el.classList.toggle('current',j===k);
   el.classList.toggle('past',j<k);
 });
}
function trackIndex(){
 if(mode==='instrument')return 1;
 if(cfg.singer==='Beide')return 0;
 const mine=cfg.roles.indexOf(cfg.singer);
 return 2+(mode==='partner'?1-mine:mine);
}
function guideInfo(){
 if(mode==='instrument')return 'Nur Orchester. Du singst ohne Übungsstimme.';
 if(cfg.singer==='Beide')return 'Du hörst das ganze Duett mit beiden KI-Stimmen.';
 if(mode==='partner')return 'Du singst den Part für '+cfg.singer+'. Du hörst die Übungsstimme für '+cfg.roles[trackIndex()-2]+'.';
 return 'Du hörst nur deinen Part mit Orchester. „Mein Einsatz“ zählt dich ein.';
}
function setMode(next){
 const duo=cfg.singer==='Beide';
 mode=duo&&next==='partner'?'guide':next;
 $('partner').hidden=duo;
 $('guide').textContent=duo?'Duett hören':'Meine Stimme üben';
 for(const id of modes)$(id).setAttribute('aria-pressed',String(mode===id));
}
function locked(state){
 phase=state;
 const busy=phase!=='idle',cap=inSession(),ready=!['loading','saving'].includes(state);
 for (const id of [...modes,'openTakes']) $(id).disabled=busy;
 $('entry').disabled=cap||!ready;
 $('repeat').disabled=cap||!ready||mark<0;
 $('repeat').classList.toggle('active',!!lineOnly&&phase==='preview');
 for(const btn of $('choruses').children)btn.disabled=cap||!ready;
 for(const btn of $('roles').children)btn.disabled=cap||!ready;
 for (const id of ['zero','seek','play']) $(id).disabled=!ready||cap;
 $('rec').disabled=!ready;
 if(phase==='loading')$('play').disabled=false;
 $('recText').textContent=phase==='capture'?'Stopp':cap?'Abbrechen':phase==='saving'?'Sichern …':'Aufnehmen';
 $('playText').textContent=phase==='loading'?'Abbruch':phase==='preview'?'Pause':here>0&&here<cfg.duration?'Weiter':'Üben';
 $('play').classList.toggle('playing',state==='preview');
 $('rec').classList.toggle('active',cap);
 $('signal').hidden=!['capture','count'].includes(state);
 for(const b of $('lines').children)b.disabled=cap||!ready;
 for(const a of document.querySelectorAll('article audio')){a.controls=!busy;if(busy)a.pause()}
 for(const b of document.querySelectorAll('article button'))b.disabled=busy;
 for(const a of document.querySelectorAll('article a'))a.hidden=busy;
}
function paint(t){
 const rows=cfg.rows;
 // Bei einem Sprung bleibt die gewählte Zeile schon im Vorlauf sichtbar.
 if(focusRow&&t>=focusRow.at)focusRow=null;
 const i=focusRow?rows.indexOf(focusRow):rows.findIndex(x=>x.end>t);
 const r=rows[i],next=i>=0?rows[i+1]:null;
 const singing=r&&t>=r.at&&phase!=='count';
 const active=phase==='capture'||phase==='preview';
 let cue='Ausklang',beats=0;
 if(r){
  const remaining=r.at-t;
  if(singing)cue=r.note?'Jetzt singen · '+r.note:'Jetzt singen';
  else if(active&&remaining<=beat*4+.0001){
    beats=Math.min(4,Math.max(1,Math.ceil(remaining/beat-.0001)));
    cue='Einsatz in '+beats+(beats===1?' Schlag':' Schlägen');
  }else cue=active?'Einsatz in '+Math.ceil(remaining)+' s':'Einsatz bei '+clock(Math.round(r.at));
 }
 if(phase==='count'){
  beats=Math.max(1,Math.min(4,Math.ceil((due-ctx.currentTime)/beat)));
  cue='Aufnahme in '+beats+(beats===1?' Schlag':' Schlägen');
 }
 if($('badge').textContent!==cue)$('badge').textContent=cue;
 if($('pulse').dataset.left!==String(beats)){
  $('pulse').dataset.left=String(beats);
  [...$('pulse').children].forEach((el,k)=>{
   el.classList.toggle('on',beats>0&&k<=4-beats);
   el.classList.toggle('accent',beats>0&&k===4-beats);
  });
 }
 $('phrase').value=singing?Math.max(0,Math.min(1,(t-r.at)/(r.end-r.at))):0;
 $('repeat').disabled=!['idle','preview'].includes(phase)||i<0;
 cueWords(r,t,singing);
 $('words').parentElement.classList.toggle('sing',!!singing);
 $('nextFlag').textContent=next?'Danach':r?'Letzte Zeile':'';
 $('next').textContent=next?next.line:r?'':clock(cfg.duration);
 if(!dragging)$('pos').textContent=clock(t);
 if(!dragging)$('seek').value=String(t);
 if(i!==mark){mark=i;[...$('lines').children].forEach((el,k)=>el.setAttribute('aria-current',String(i===k)))}
}
let dragging=false;
function ahead(t,row=null){
 if(!['idle','preview'].includes(phase))return;
 const play=phase==='preview';
 if(play)end();
 focusRow=row;here=Math.max(0,Math.min(cfg.duration,t));
 locked('idle');paint(here);
 if(play&&here<cfg.duration)begin(false);
 else note('Start bei '+clock(here)+'. Du kannst üben oder aufnehmen.');
}
function gotoTop(){window.scrollTo?.({top:0,behavior:'instant'})}
function drawLines(){
 mark=-1;$('lines').replaceChildren();
 for(const x of cfg.rows){
  const b=document.createElement('button'),at=document.createElement('time'),line=document.createElement('span');
  line.lang='en';line.textContent=x.line;at.textContent=clock(Math.round(x.at));
  if(x.note){const n=document.createElement('small');n.lang='de';n.textContent=x.note;line.append(n)}
  b.append(at,line);b.onclick=()=>{$('all').open=false;gotoTop();ahead(x.at-3,x)};$('lines').append(b);
 }
}
function wire(part){
 $('title').textContent=cfg.title;
 function jump(row,single=false){
  if(!row||!['idle','preview'].includes(phase))return;
  if(phase==='preview')end();
  ahead(row.at-(single?beat*2:beat*4),row);
  lineOnly=single?row:null;
  begin(false);
 }
 $('entry').onclick=()=>jump(cfg.rows[0]);
 $('repeat').onclick=()=>jump(cfg.rows[mark],true);
 $('duration').textContent=clock(cfg.duration);$('seek').max=String(cfg.duration);
 // Die Zeitmarken kommen aus der verschlüsselten Partitur.
 const jumps=$('choruses');jumps.replaceChildren();
 for(const [k,label] of ['Refrain 1','Refrain 2','Finale'].entries()){
   const row=cfg.rows[[4,13,21][k]];
   if(!row)continue;
   const btn=document.createElement('button');
   btn.type='button';btn.textContent=label;
   btn.onclick=()=>jump(row);
   jumps.append(btn)
 }
 const roles=$('roles');roles.replaceChildren();roles.hidden=!cfg.roles;
 if(cfg.roles){
   const all=cfg.rows;
   function choose(who){
     if(!['idle','preview'].includes(phase))return;
     const resume=phase==='preview';
     if(resume)end();
     cfg.singer=who;setMode(mode);cfg.rows=all.filter(x=>who==='Beide'||x.role===who||x.role==='Beide');
     for(const btn of roles.children)btn.setAttribute('aria-pressed',String(btn.textContent===who));
     $('subtitle').textContent=who==='Beide'?'Ganzes Duett':'Für '+who;
     $('all').querySelector('summary').textContent=who==='Beide'?'Ganzer Liedtext':'Liedtext für '+who;
     if(!cfg.rows.includes(focusRow))focusRow=null;
     drawLines();paint(here);note(guideInfo());
     if(resume)begin(false);
   }
   for(const name of [...cfg.roles,'Beide']){
     const btn=document.createElement('button');btn.type='button';btn.textContent=name;
     btn.onclick=()=>choose(name);roles.append(btn);
   }
   choose(part==='2'?cfg.roles[1]:part==='duo'?'Beide':part==='1'?cfg.roles[0]:cfg.singer);
 }else{
   $('subtitle').textContent='Für '+cfg.singer;drawLines();
 }
 $('gate').hidden=true;$('studio').hidden=false;
 $('zero').onclick=()=>ahead(0);
 $('play').onclick=()=>['preview','loading'].includes(phase)?end():begin(false);
 $('rec').onclick=()=>{if(inSession()){end();return}if(phase==='preview')end();begin(true)};
 $('seek').oninput=e=>{dragging=true;$('pos').textContent=clock(+e.target.value)};
 $('seek').onchange=e=>{dragging=false;ahead(+e.target.value)};
 $('seek').onpointercancel=()=>{dragging=false};
 function volume(){
   const value=Math.min(1,Math.max(0,+$('volume').value));
   $('voltext').textContent=Math.round(100*value)+' %';
   $('volume').setAttribute('aria-valuetext',$('voltext').textContent);
   gain?.gain.setTargetAtTime(value,ctx.currentTime,.015);
 }
 $('volume').oninput=volume;volume();
 $('openTakes').onclick=()=>reveal();$('back').onclick=gotoTop;
 for(const id of modes){
  $(id).onclick=()=>{
   if(phase!=='idle')return;
   setMode(id);
   note(guideInfo());
  };
 }
 locked('idle');paint(0);
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)note('Zum Aufnehmen den vollständigen Link direkt in Chrome oder Safari öffnen. Hier kannst du üben.',true);
 TakeStore.list(cfg.songId).then(takes=>{for(const t of takes.reverse())show(t,true)}).catch(()=>note('Browser kann Aufnahmen hier nicht behalten. Sichere sie nach jedem Durchgang als Datei.',true));
}
function stopMusic(){
 for(const tap of leadSounds.splice(0)){try{tap.stop()}catch{}tap.disconnect()}
 if(edge){edge.disconnect();edge=null}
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
 const old=phase,one=lineOnly;lineOnly=null;
 ++serial;clearTimeout(startup);clearTimeout(countGuard);dragging=false;clearInterval(interval);cancelAnimationFrame(raf);
 if(old==='preview'&&one){
  here=from;focusRow=one;
 }else if(['preview','capture'].includes(old))here=done?cfg.duration:now();
 stopMusic();
 if(old==='capture'&&recorder){
  locked('saving');note('Deine Aufnahme wird gesichert …');
  recorder.finishInfo={position:here,why};
  try{if(recorder.state!=='inactive')recorder.stop()}
  catch{locked('idle');note('Aufnahme konnte nicht abgeschlossen werden. Bitte erneut versuchen.',true)}
 }else{
  recorder=null;locked('idle');
  if(one&&!why)note('Noch einmal? Tippe auf „Zeile üben“. Mit „Weiter“ geht das Lied weiter.');
  else note(why||(old==='preview'?(done?'Fertig. Du kannst jetzt von vorn aufnehmen.':'Pausiert. Für das ganze Lied auf „Zum Anfang“ tippen.'):'Abgebrochen. Das Mikrofon ist aus.'),!!why);
 }
 freeMic();paint(here);
}
function tick(){
 if(!['count','capture','preview'].includes(phase))return;
 const pos=phase==='count'?from:now();
 if(lineOnly&&pos>=lineOnly.end){end(true);return}
 paint(pos);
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
function countIn(when,beats){
 if(!ctx.createOscillator)return;
 for(let j=0;j<beats;j++){
  const time=when+.03+j*beat,osc=ctx.createOscillator(),amp=ctx.createGain();
  osc.frequency.value=j===0?825:642;osc.connect(amp);amp.connect(gain);
  amp.gain.setValueAtTime(0,time);
  amp.gain.linearRampToValueAtTime(.14,time+.004);
  amp.gain.exponentialRampToValueAtTime(.0001,time+.12);
  osc.onended=()=>{osc.disconnect();amp.disconnect()};
  osc.start(time);osc.stop(time+.13);leadSounds.push(osc);
 }
}
function startMusic(id,cap){
 clearTimeout(startup);clearTimeout(countGuard);
 source=ctx.createBufferSource();source.buffer=buffer;
 // Die Vorzeile im Einzelmodus überspringen, die zwei Schläge Vorlauf bleiben erhalten.
 const previous=lineOnly?cfg.rows[cfg.rows.indexOf(lineOnly)-1]:null;
 const at=previous?Math.max(from,previous.end):from;
 const until=Math.min(buffer.duration,lineOnly?lineOnly.end:cfg.duration);
 const length=until-at;
 if(length<=0)throw Error('Zeitbereich');
 source.onended=()=>{if(id===serial)end(true)};
 start=ctx.currentTime;
 const when=start+(at-from);
 // Die vier Audiodateien enthalten keine Zählsignale. Nur beim gezielten
 // Üben einzählen, ohne Klicks in der eigentlichen Aufnahme.
 if(!cap&&focusRow){
  const beats=lineOnly?2:4;
  if(Math.abs(focusRow.at-from-beats*beat)<.01)countIn(start,beats);
 }
 if(lineOnly){
  edge=ctx.createGain();edge.connect(gain);source.connect(edge);
  edge.gain.setValueAtTime(0,when);
  edge.gain.linearRampToValueAtTime(1,when+.016);
  edge.gain.setValueAtTime(1,when+length-.055);
  edge.gain.linearRampToValueAtTime(0,when+length);
 }else source.connect(gain);
 if(cap)recorder.start(1000);
 locked(cap?'capture':'preview');
 source.start(when,at,length);
 note(cap?'Deine Stimme wird aufgenommen. Bleib bis zum Stopp auf dieser Seite.':
   lineOnly?'Zwei Schläge Vorlauf. Die Musik hält nach der Zeile an.':
   guideInfo()+' Dein Mikrofon ist aus.');
}
async function begin(cap){
 if(phase!=='idle')return;
 if(cap&&(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)){
  note('Aufnahme hier nicht verfügbar. Öffne den vollständigen HTTPS-Link in Chrome oder Safari.',true);return
 }
 if(here>=cfg.duration-.05)here=0;
 from=here;dragging=false;const id=++serial;
 locked(cap?'asking':'loading');
 startup=watch(id,cap?50000:18000,'Start dauert zu lange. Bitte erneut tippen oder in Chrome bzw. Safari öffnen.');paint(here);gotoTop();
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
  const want=trackIndex();
  if(!buffer||buffered!==want){
   buffer=null;
   const loaded=await ctx.decodeAudioData(tracks[want].slice(0));
   if(serial!==id)return;
   if(Math.abs(loaded.duration-cfg.duration)>.45)throw Error('Dauer');
   buffered=want;buffer=loaded;
  }
  if(ctx.state!=='running')await ctx.resume();
  if(serial!==id)return;
  clearTimeout(startup);awake(id);
  if(cap){
   input=ctx.createMediaStreamSource(stream);analyser=ctx.createAnalyser();analyser.fftSize=1024;
   levels=new Uint8Array(analyser.fftSize);input.connect(analyser);
   recorder=createRecorder(stream);locked('count');due=ctx.currentTime+beat*4;countIn(due-beat*4,4);note('Nach vier Schlägen beginnen Musik und Aufnahme.');
   countGuard=watch(id,8500,'Die Audioausgabe wurde unterbrochen. Bitte Aufnahme erneut starten.');
   interval=setInterval(()=>{
    if(serial!==id)return;
    if(ctx.currentTime>=due){clearInterval(interval);try{startMusic(id,true)}catch{end(false,'Aufnahme konnte nicht starten. Bitte prüfe das Mikrofon.')}}
   },20);
  }else startMusic(id,false);
  tick();
 }catch(e){
  if(id!==serial)return;
  end(false,e.name==='NotAllowedError'?'Mikrofonzugriff in den Website-Einstellungen des Browsers erlauben und erneut versuchen.':
      e.name==='NotFoundError'?'Kein Mikrofon verfügbar. Bitte den Audioeingang prüfen.':'Start fehlgeschlagen. Öffne den Link in Chrome oder Safari und versuche es erneut.');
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
 const ac=new AbortController();
 // Auf langsamen Netzen nur bei ausbleibendem Fortschritt abbrechen.
 let timer;
 const rearm=(ms=75000)=>{clearTimeout(timer);timer=setTimeout(()=>ac.abort(),ms)};
 rearm();
 try{
   const resp=await fetch('./song.bin',{signal:ac.signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
   if(!resp.ok)throw Error('Download');
   if(!resp.body?.getReader){rearm(240000);return await resp.arrayBuffer()}
   const length=Number(resp.headers.get('content-length')), reader=resp.body.getReader(), chunks=[];
   let loaded=0;
   for(;;){
     const {value,done}=await reader.read();if(done)break;
     if(value.length)rearm();loaded+=value.length;chunks.push(value);
     $('info').textContent='Lied wird geladen · '+(length>0?Math.min(100,Math.floor(100*loaded/length))+' %':(loaded/1e6).toFixed(1)+' MB');
   }
   const data=new Uint8Array(loaded);let p=0;for(const c of chunks){data.set(c,p);p+=c.length}
   return data.buffer;
 }finally{clearTimeout(timer)}

}
let packet,opening=false;
async function unlock(raw,part=new URLSearchParams(location.search).get('part')){
 if(cfg||opening)return;
 const value=(raw||'').trim();
 const code=value.split('#').at(-1);
 // Ein eingefügter vollständiger Link kann eine andere Rolle wählen.
 if(value.includes('?')&&value.includes('#'))part=new URLSearchParams(value.split('#')[0].split('?')[1]).get('part');

 $('retry').hidden=true;$('unlockBox').hidden=true;$('key').value='';
 if(!/^[A-Za-z0-9_-]{43}$/.test(code)){
  $('info').textContent='Öffne den vollständigen Liedlink in Chrome oder Safari oder setze ihn hier ein.';$('unlockBox').hidden=false;return
 }
 opening=true;$('lock').textContent='Einen Moment …';$('info').textContent='Dein Lied wird geladen und auf diesem Gerät entschlüsselt.';
 try{
  if(!crypto.subtle)throw Error('HTTPS');
  const k=Uint8Array.from(atob(code.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('raw',k,'AES-GCM',false,['decrypt']);k.fill(0);
  if(!packet)packet=await fetchPacket();
  $('info').textContent='Das Lied wird auf diesem Gerät entschlüsselt.';
  const body=await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.slice(0,12)},key,packet.slice(12));
  const hi=4+new DataView(body).getUint32(0);
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(body,4,hi-4)));
  if(!data.rows?.length||!(data.duration>0)||data.roles?.length!==2||
    !Array.isArray(data.practiceBytes)||data.practiceBytes.length!==2)throw Error('Format');
  const sizes=[data.guideBytes,data.instrumentBytes,...data.practiceBytes];
  if(sizes.some(n=>!Number.isSafeInteger(n)||n<1)||sizes.reduce((n,k)=>n+k,hi)!==body.byteLength)throw Error('Format');
  let offset=hi;
  tracks=sizes.map(n=>{const start=offset;offset+=n;return body.slice(start,offset)});
  cfg=data;packet=null;wire(part);
 }catch(e){
  $('gate').hidden=false;$('studio').hidden=true;cfg=null;$('lock').textContent='Lied gesperrt';
  $('info').textContent=e.name==='OperationError'?'Der Code passt nicht zum Lied. Bitte den vollständigen Link einsetzen.':'Das Lied konnte nicht geöffnet werden. Prüfe die Internetverbindung und öffne den vollständigen Link in Chrome oder Safari.';
  if(e.name!=='OperationError'){
    packet=null;
    $('info').textContent='Das Lied konnte nicht geladen werden. Prüfe die Verbindung und versuche es erneut. Auf dem Fold öffne den vollständigen Link direkt in Chrome.';
    $('retry').hidden=false;
    $('retry').onclick=()=>unlock(code,part);
  }
  $('unlockBox').hidden=false;
 }finally{opening=false}
}
$('unlock').onclick=()=>unlock($('key').value);
$('key').onkeydown=e=>{if(e.key==='Enter')unlock($('key').value)};
window.addEventListener('hashchange',()=>{if(!cfg)unlock(location.hash)});
unlock(location.hash);
})();
