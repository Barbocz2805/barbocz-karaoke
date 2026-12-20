'use strict';
const byId=id=>document.getElementById(id);
const audio=byId('audio'), role=byId('role'), line=byId('line'), next=byId('next'), status=byId('status');
async function load(){
  const raw=location.hash.slice(1);
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw)){
    status.textContent='Bitte öffne euren vollständigen persönlichen Karaoke-Link.';return;
  }
  const key=Uint8Array.from(atob(raw.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const res=await fetch('song.bin');
  if(!res.ok)throw Error('load');
  const enc=new Uint8Array(await res.arrayBuffer());
  const imported=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['decrypt']); key.fill(0);
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:enc.subarray(0,12)},imported,enc.subarray(12));
  const size=new DataView(data).getUint32(0);
  if(size<1||size+4>=data.byteLength)throw Error('data');
  const song=JSON.parse(new TextDecoder().decode(data.slice(4,4+size))),rows=song.rows;
  byId('title').textContent=song.title;
  byId('subtitle').textContent='Orchesterbegleitung · Robert und Marine';
  audio.src=URL.createObjectURL(new Blob([data.slice(4+size)],{type:'audio/mpeg'}));
  rows.forEach(r=>{
    const li=document.createElement('li'),b=document.createElement('button'),small=document.createElement('small');
    b.type='button';small.textContent=r.role;
    b.append(small,document.createTextNode(r.line));b.onclick=()=>audio.currentTime=Math.max(0,r.at-2);
    li.append(b);byId('lyrics').append(li);
  });
  function render(){
    const active=rows.find(r=>r.at<=audio.currentTime&&audio.currentTime<r.end),ahead=rows.find(r=>r.at>audio.currentTime);
    role.textContent=active?.role||'';
    const words=active?.line.split(/\s+/)||[],groups=active?.groups||[];
    const cut=groups.reduce((n,[idx,sec])=>audio.currentTime-active.at>=sec?idx:n,0);
    line.textContent=active?'':(audio.ended?'Ende':'Orchester');
    if(active){const span=document.createElement('span');span.className='sung';span.textContent=cut?words.slice(0,cut).join(' ')+' ':'';line.append(span,document.createTextNode(words.slice(cut).join(' ')));}
    next.textContent=ahead?'Als Nächstes · '+ahead.role+': '+ahead.line:'';
  }
  ['timeupdate','seeked','loadedmetadata','ended'].forEach(event=>audio.addEventListener(event,render));
  audio.addEventListener('error',()=>{ status.hidden=false;status.textContent='Die Begleitung konnte nicht abgespielt werden.'; });
  byId('studio').hidden=false;status.hidden=true;render();
}
load().catch(()=>{status.textContent='Das Lied lässt sich nicht öffnen. Prüfe bitte euren vollständigen persönlichen Link und lade neu.';});
