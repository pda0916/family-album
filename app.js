'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const paths = {
  picture:'<rect x="3" y="3.5" width="18" height="17" rx="3"/><path d="m3 16 4-4q1-1 2 0l3 3 3-4q1-1.4 2 0l4 5"/><circle cx="9" cy="8.5" r="1.3"/>',
  suitcase:'<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M9 6V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v2M8 6v14m8-14v14M7 20v1.5M17 20v1.5"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18M8 14h.5m3.5 0h.5m3.5 0h.5M8 17.5h.5m3.5 0h.5"/>',
  lock:'<rect x="4.5" y="10" width="15" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  home:'<path d="m3 10 9-7.6 9 7.6v9a2 2 0 0 1-2 2h-4.8v-7h-4.4v7H5a2 2 0 0 1-2-2Z"/>',
  tune:'<path d="M2.5 7h10m5 0h4M2.5 17h4m5 0h10"/><circle cx="15" cy="7" r="2.6"/><circle cx="9" cy="17" r="2.6"/>',
  film:'<rect x="3" y="3" width="18" height="18" rx="5"/><path d="m10 8 6 4-6 4Z" fill="currentColor" stroke-linejoin="round" stroke-width="1.2"/>',
  person:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-2c0-3 3-5 8-5s8 2 8 5v2"/>',
  collage:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 15h18m-6-12v12m-6 0v6m6-6v6"/>',
  heart:'<path d="M20.8 5.7a5.5 5.5 0 0 0-7.9 0l-.9 1-.9-1a5.5 5.5 0 0 0-7.9 7.7L12 22l8.8-8.6a5.5 5.5 0 0 0 0-7.7Z"/>',
  users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1M16 5a3.5 3.5 0 0 1 0 6.5m2.5 3a4.8 4.8 0 0 1 3 4.5v1"/>',
  grid:'<rect width="7" height="7" rx="2.1" x="3" y="3"/><rect width="7" height="7" rx="2.1" x="14" y="3"/><rect width="7" height="7" rx="2.1" x="3" y="14"/><rect width="7" height="7" rx="2.1" x="14" y="14"/>',
  tiles:Array.from({length:9},(_,i)=>'<rect x="'+(3+i%3*7)+'" y="'+(3+Math.floor(i/3)*7)+'" width="4" height="4" rx=".6" stroke-width="1.4"/>').join(''),
  stack:'<rect x="7" y="3" width="14" height="14" rx="3"/><path d="M3 8v10a3 3 0 0 0 3 3h10"/>',
  play:'<path d="M5 4.6Q5 2 7.4 3.4L20 10.6q2.4 1.4 0 2.8L7.4 20.6Q5 22 5 19.4Z" fill="currentColor" stroke="none"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m6 9 6 6 6-6"/>',up:'<path d="m6 15 6-6 6 6"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">'+paths[name]+'</svg>';
$$('[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
const base = location.origin + location.pathname;
const modal = $('#modal'), viewer = $('#viewer');
const storageName='family-wall:'+new URL('./',base).pathname;
let photos=[], features=[], favorites=new Set();
let tab='wall', layout='collage', people='', period='', periods=[], collections=new Map();
let toastTimer, viewing=[], current=0, interval, changed=false;
const coverDelay=3000;
let coverRotation=null, coverPaused=false;
const wall=$('#wall');
const calendarView=()=>tab==='wall';
let familyLoaded=false;
const monthName=key=>Number(key.slice(5,7))+'月';
const initial=new URLSearchParams(location.search).get('month');
const initialVideos=new URLSearchParams(location.search).get('tab')==='memories';
// Focus points and featured frames selected from the existing published album.
const focalPoints=new Map([
  ['6f3cd8aa37eba4e0',[75,35]], ['d880231a9149afd2',[16,38]],
  ['e69764f62292883e',[25,44]], ['2b65a6d6ed3e3d48',[18,53]],
  ['a77e6bc572c07a5c',[52,34]], ['3adbefab70aa7d46',[43,47]],
  ['83a3f9184a45e511',[58,15]], ['f6aa57c681d636d7',[36,39]],
  ['d30f6b527086cf18',[17,45]], ['eeed32b9d3449765',[60,54]],
  ['87d4857766e24bc5',[54,25]], ['90197ab3d9705791',[52,16]]
]);
const openingFrames=['68d61f98cb8d1d72','661bfd26687d5c3a','586db705c282ff4e',
                     'ee39ab3d13e1e8b6','9439f6fc33b0819e','2c2df91f4a39ea6c'];
const fmt=n=>n.toLocaleString('zh-TW');
const monthText=key=>key.slice(0,4)+' 年 '+Number(key.slice(5,7))+' 月';
const dateText=d=>d.slice(0,4)+' 年 '+Number(d.slice(5,7))+' 月 '+Number(d.slice(8))+' 日';
const photoPath=p=>p.trip?window.albumService.travelUrl('photo',p.id):'./photos/'+p.id+'.webp';
const recoveredSources=new Map();
const src=p=>recoveredSources.get(p.id)||photoPath(p);
const retrySrc=p=>photoPath(p)+'?retry='+Date.now();
const retryDelays=[450,1500];
const position=p=>p.x+'% '+Math.max(0,Math.min(100,Math.round(p.y*1.35-14)))+'%';
function element(tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text)el.textContent=text;
  return el;
}
function button(cls,name,label,handler){
  const el=element('button',cls);
  if(name)el.innerHTML=icon(name);
  el.setAttribute('aria-label',label);
  el.onclick=handler;
  return el;
}
function dialog(title,content,cls=''){
  modal.className=cls;
  $('#dialogBody').innerHTML='<h2 id="sheetTitle">'+title+'</h2>'+content;
  modal.showModal();
  coverRotation?.sync();
}
$('.close').onclick=()=>modal.close();
modal.addEventListener('close',()=>{
  $('#dialogBody').replaceChildren();
  coverRotation?.sync();
});
modal.onclick=e=>{
  if(e.target!==modal)return;
  const b=modal.getBoundingClientRect();
  if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom) modal.close();
};
function message(text) {
  clearTimeout(toastTimer);
  $('#toast').textContent=text;
  $('#toast').hidden=false;
  toastTimer=setTimeout(()=>$('#toast').hidden=true,2800);
}
function clearFragment(){
  if(location.hash)history.replaceState(null,'',location.pathname+location.search);
}
clearFragment();
window.addEventListener('hashchange',clearFragment);

async function restoreFavorites(){
  const saved=localStorage.getItem(storageName);
  if(saved!==null){favorites=new Set(JSON.parse(saved));return;}
  // Carry forward this album's old local selections without sending them anywhere.
  const ids=new Set(photos.map(photo=>photo.id));
  const encoder=new TextEncoder();
  for(const key of Object.keys(localStorage)){
    if(!/^family-wall-\d+-\d+-\d+$/.test(key))continue;
    const old=JSON.parse(localStorage.getItem(key)||'[]');
    if(!Array.isArray(old))continue;
    for(const id of old){
      if(!/^\d+$/.test(id))continue;
      const bytes=await crypto.subtle.digest('SHA-256',encoder.encode('family-photo-v1-'+id));
      const name=Array.from(new Uint8Array(bytes,0,8),n=>n.toString(16).padStart(2,'0')).join('');
      if(ids.has(name))favorites.add(name);
    }
  }
  localStorage.setItem(storageName,JSON.stringify([...favorites]));
}

async function loadAlbum(){
  const status=$('#status');
  status.textContent='正在翻開相簿…';
  try {
    const data=await window.albumService.load();
    photos=data.rows.map(([id,date,,multi,x,y,rank])=>{
      if(!/^[0-9a-f]{16}$/i.test(id)||!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error();
      return {id,date,multi,x,y,rank,year:date.slice(0,4),period:date.slice(0,7)};
    }).sort((a,b)=>b.date.localeCompare(a.date));
    features=(data.features||[]).map(([id,title,y,x])=>({p:photos.find(p=>p.id===id),title,y,x})).filter(f=>f.p);
    if(!features.length) features=photos.slice(0,5).map(p=>({p,title:'家的時光',x:p.x,y:p.y}));
  } catch {
    status.innerHTML='無法載入相簿，請檢查網路後重試。<button class="outline">重新載入</button>';
    status.querySelector('button').onclick=loadAlbum;
    return;
  }
  try{await restoreFavorites();}catch{}
  familyLoaded=true;
  status.hidden=true;
  $('#album').hidden=$('#mast').hidden=$('#dock').hidden=false;
  period=photos.some(p=>p.period===initial)?initial:photos[0]?.period||'';
  if(initialVideos||!photos.length)tab='memories';
  render();
}
function image(p,lazy=true,alt='',url=src(p)) {
  const img=new Image();
  img.alt=alt;img.decoding='async';img.referrerPolicy='no-referrer';
  img.loading=lazy?'lazy':'eager';
  const point=focalPoints.get(p.id);
  img.style.objectPosition=point?point[0]+'% '+point[1]+'%':position(p);
  img.src=url;
  return img;
}

function groupBy(list,key){
  const groups=new Map();
  for(const item of list){
    if(!groups.has(item[key]))groups.set(item[key],[]);
    groups.get(item[key]).push(item);
  }
  return groups;
}
function best(items){
  return items.find(p=>focalPoints.has(p.id))||items.reduce((a,b)=>a.rank>=b.rank?a:b);
}
function frames(items){
  if(layout==='days'){
    return [...groupBy(items,'date').values()].map(day=>({p:best(day),day}));
  }
  if(layout==='tiles')return items.map(p=>({p}));
  const cover=best(items);
  const front=[cover,...openingFrames.map(id=>items.find(p=>p.id===id)).filter(p=>p&&p!==cover)];
  return front.concat(items.filter(p=>!front.includes(p))).map(p=>({p}));
}
function badge(p){
  const tag=element('span','loved');
  tag.innerHTML=icon('heart');
  tag.hidden=!favorites.has(p.id);
  tag.dataset.id=p.id;
  return tag;
}
// Track the failed image itself: cover rotation can move it into a different
// button while a request is in flight. Removed months must stay detached.
const resumeTile=new WeakMap();
function recoverTile(img,p){
  if(!img.isConnected)return;
  const slot=element('span','missing','載入中…');
  slot.dataset.retryPhoto=p.id;
  img.replaceWith(slot);
  let attempt=0,timer,busy=false;
  const thumb=image(p,false,'','./thumbs/'+p.id+'.webp');
  thumb.onload=()=>{if(slot.isConnected)slot.replaceChildren(thumb);};
  function schedule(){
    if(!slot.isConnected||busy||timer)return;
    const offline=navigator.onLine===false;
    if(offline||attempt===retryDelays.length){
      if(!slot.firstElementChild)slot.textContent=offline?'等待連線':'點開重試';
      return;
    }
    if(document.hidden)return;
    timer=setTimeout(()=>{
      timer=null;
      if(!slot.isConnected||document.hidden)return;
      if(navigator.onLine===false)return schedule();
      busy=true;
      attempt++;
      img.src=retrySrc(p);
    },retryDelays[attempt]+Math.random()*250);
  }
  img.loading='eager';
  img.onload=()=>{
    if(!slot.isConnected)return;
    recoveredSources.set(p.id,img.src);
    img.onload=img.onerror=null;
    slot.replaceWith(img);
  };
  img.onerror=()=>{busy=false;schedule();};
  resumeTile.set(slot,()=>{
    if(busy||timer)return;
    attempt=0;
    schedule();
  });
  schedule();
}
function resumePhotos(){
  if(document.hidden||navigator.onLine===false)return;
  for(const slot of $$('[data-retry-photo]'))resumeTile.get(slot)?.();
  if(viewer.open&&viewing.length&&$('#stage .outline'))showPhoto(current,true);
}
window.addEventListener('online',resumePhotos);
window.addEventListener('pageshow',event=>{if(event.persisted)resumePhotos();});
document.addEventListener('visibilitychange',resumePhotos);
function addPhoto(parent,p,eager){
  const img=image(p,!eager);
  if(eager)img.fetchPriority='high';
  img.onerror=()=>recoverTile(img,p);
  parent.append(img);
}
// The cover has its own cursor and timer, independent of the full-screen viewer.
function rotatingCover(frame,photo,list,slots){
  let shown=0, timer, observer, inView=true;
  function preload(step,from=shown){
    let index=(from+step+list.length)%list.length;
    if(index===shown)index=(index+step+list.length)%list.length;
    return {index,img:image(list[index],false)};
  }
  let next=preload(1), prev=preload(-1);
  const controls=element('div','coverControls');
  const toggle=button('coverToggle','','',()=>{
    coverPaused=!coverPaused;
    updateToggle();
    sync();
  });
  function updateToggle(){
    toggle.innerHTML=icon(coverPaused?'play':'pause');
    toggle.setAttribute('aria-label',coverPaused?'繼續輪播封面':'暫停輪播封面');
  }
  function visible(){
    return frame.isConnected&&inView&&!document.hidden&&!viewer.open&&!modal.open;
  }
  function cancelPending(){
    clearTimeout(timer);
    next.img.onload=next.img.onerror=prev.img.onload=prev.img.onerror=null;
  }
  function sync(){
    cancelPending();
    if(visible()&&!coverPaused)timer=setTimeout(advance,coverDelay);
  }
  function advance(step=1){
    cancelPending();
    const {index:candidate,img:incoming}=step<0?prev:next;
    function swap(){
      incoming.onload=incoming.onerror=null;
      if(!visible())return;
      if(incoming.naturalWidth){
        // Swap with the corresponding tile so no photo appears twice in the grid.
        const thumb=slots[candidate];
        const previous=shown;
        const outgoing=photo.querySelector('img,.missing');
        const label=photo.getAttribute('aria-label');
        outgoing.replaceWith(incoming);
        thumb.querySelector('img,.missing').replaceWith(outgoing);
        thumb.querySelector('.loved').replaceWith(badge(list[previous]));
        thumb.setAttribute('aria-label',label);
        thumb.onclick=()=>openViewer(list,previous);
        slots[previous]=thumb;
        slots[candidate]=photo;
        shown=candidate;
        const p=list[shown];
        photo.querySelector('.loved').replaceWith(badge(p));
        photo.setAttribute('aria-label',dateText(p.date)+'，第 '+fmt(shown+1)+' 張照片');
        next=preload(1);
        prev=preload(-1);
      }else if(step<0)prev=preload(-1,candidate);
      else next=preload(1,candidate);
      sync();
    }
    if(incoming.complete)swap();
    else incoming.onload=incoming.onerror=swap;
  }
  photo.onclick=()=>openViewer(list,shown);
  updateToggle();
  controls.append(
    button('coverPrev','left','上一張封面照片',()=>advance(-1)),
    toggle,
    button('coverNext','right','下一張封面照片',()=>advance(1))
  );
  frame.append(controls);
  if('IntersectionObserver' in window){
    observer=new IntersectionObserver(([entry])=>{
      if(inView!==entry.isIntersecting){inView=entry.isIntersecting;sync();}
    });
    observer.observe(frame);
  }
  return {sync,dispose(){
    cancelPending();
    observer?.disconnect();
  }};
}
function photoGrid(items,key,style=layout){
  const panel=element('div','panel');
  const grid=element('div','grid '+style);
  const cards=style==='saved'?items.map(p=>({p})):frames(items);
  const list=cards.map(c=>c.p);
  const slots=[];
  cards.forEach(({p,day},i)=>{
    const main=style==='collage'&&i===0;
    const frame=element('article','frame'+(main?' cover':''));
    const label=dateText(p.date)+(day?'，'+fmt(day.length)+' 張照片':'，第 '+fmt(i+1)+' 張照片');
    const b=button('photo','',label,()=>day?openViewer(day,day.indexOf(p)):openViewer(list,i));
    addPhoto(b,p,main);
    if(main){
      const caption=element('span','coverLabel');
      caption.append(element('strong','',monthName(key)),element('span','',fmt(items.length)+' 張照片'));
      b.append(caption);
    }else if(day){
      const cap=element('span','dayLabel');
      cap.append(element('strong','',Number(p.date.slice(8))+' 日'));
      const size=element('span','quantity');
      size.innerHTML=icon('stack')+day.length;
      cap.append(size);
      b.append(cap);
    }
    b.append(badge(p));
    frame.append(b);
    slots.push(b);
    if(main&&list.length>1)coverRotation=rotatingCover(frame,b,list,slots);
    grid.append(frame);
  });
  panel.append(grid);
  return panel;
}
function countHeading(label,count){
  const h=element('h3','sectionTitle',label);
  h.append(element('span','',fmt(count)+' 張'));
  return h;
}
function openOverview(){
  const count=[...collections.values()].reduce((sum,list)=>sum+list.length,0);
  dialog('月份相簿','<p>'+periods.length+' 個月 · '+fmt(count)+' 張'+(people?' · '+(people==='1'?'多人合照':'單人入鏡'):'')+'</p><div id="covers"></div>','overview');
  const grid=$('#covers');
  let year;
  for(const [key,items] of collections){
    const y=key.slice(0,4);
    if(y!==year){
      year=y;grid.append(element('h3','',year+' 年'));
    }
    const b=button('monthCover','',monthText(key)+'，'+items.length+' 張',()=>{
      modal.close();go(key);
    });
    if(key===period)b.setAttribute('aria-current','true');
    addPhoto(b,best(items),false);
    const caption=element('span','monthCaption');
    caption.append(element('strong','',monthName(key)),element('span','',items.length+' 張'));
    b.append(caption);
    grid.append(b);
  }
  const active=grid.querySelector('[aria-current]');
  if(active)modal.scrollTop=Math.max(0,active.offsetTop-modal.clientHeight*.4);
}
$('#overview').onclick=openOverview;

function filterPanel(){
  const sets=[
    ['人物','who',people,[['','users','全部人物'],['1','users','多人合照'],['0','person','單人入鏡']]],
    ['顯示方式','mode',layout,[['collage','collage','大小拼貼'],['tiles','tiles','整齊方格'],['days','calendar','按日分組']]]
  ];
  dialog('篩選與顯示方式','<div id="choices"></div><button id="apply" class="solid">套用</button>'+
    '<a class="manageLink" href="manage.html">'+icon('lock')+'管理照片</a>');
  for(const [label,id,value,options] of sets){
    const row=element('div','picker');
    row.id=id;
    row.setAttribute('role','group');row.setAttribute('aria-label',label);
    for(const [val,glyph,text] of options){
      const b=button('',glyph,text,()=>{
        for(const child of row.children)child.setAttribute('aria-pressed',String(child===b));
      });
      b.append(text);b.dataset.value=val;
      b.setAttribute('aria-pressed',String(value===val));
      row.append(b);
    }
    $('#choices').append(element('h3','',label),row);
  }
  $('#apply').onclick=()=>{
    people=$('#who [aria-pressed=true]').dataset.value;
    layout=$('#mode [aria-pressed=true]').dataset.value;
    modal.close();navigate('wall',true);
  };
}
$('#settings').onclick=filterPanel;
function centerMonth(){
  const rail=$('#months'),active=rail.querySelector('[aria-current]');
  if(active)rail.scrollLeft=active.offsetLeft+(active.clientWidth-rail.clientWidth)/2;
}
function showCalendar(){
  const year=period.slice(0,4);
  const years=[...new Set(periods.map(key=>key.slice(0,4)))];
  $('#yearText').textContent=year;
  $('#year').replaceChildren(...years.map(y=>new Option(y+' 年',y)));
  $('#year').value=year;
  $('#months').replaceChildren(...periods.filter(key=>key.startsWith(year)).map(key=>{
    const b=button('','',monthText(key),()=>go(key));
    b.textContent=monthName(key);
    if(key===period)b.setAttribute('aria-current','date');
    return b;
  }));
  centerMonth();
  const i=periods.indexOf(period);
  $('#newer').disabled=i===0;
  $('#older').disabled=i===periods.length-1;
  $('#settings').classList.toggle('active',!!people||layout!=='collage');
}
$('#year').onchange=()=>{
  const year=$('#year').value;
  const match=year+period.slice(4);
  go(collections.has(match)?match:periods.find(key=>key.startsWith(year)));
};
$('#newer').onclick=()=>changeMonth(-1);
$('#older').onclick=()=>changeMonth(1);
window.addEventListener('resize',centerMonth);
function changeMonth(step){
  const key=periods[periods.indexOf(period)+step];
  if(key)go(key);
}
function go(key){
  const direction=key===period?0:key<period?1:-1;
  period=key;
  render(direction);
  window.scrollTo(0,0);
}
function navigate(target,keep=false){
  if(!keep&&target==='wall')people='';
  tab=target;
  const url=new URL(location.href);
  if(tab==='memories'||tab==='travel')url.searchParams.set('tab',tab);
  else url.searchParams.delete('tab');
  if(tab==='travel')url.searchParams.delete('month');
  if(url.href!==location.href)history.replaceState({albumTab:tab},'',url);
  if(!familyLoaded&&(tab==='wall'||tab==='saved')){
    $('#album').hidden=$('#mast').hidden=$('#dock').hidden=true;
    $('#status').hidden=false;
    window.scrollTo(0,0);
    return loadAlbum();
  }
  render();
  window.scrollTo(0,0);
}
$('.brand').onclick=e=>{e.preventDefault();period=photos[0]?.period||'';layout='collage';navigate('wall');};
$$('[data-tab]').forEach(b=>b.onclick=()=>{
  if(b.dataset.tab==='travel'&&tab==='travel'&&history.state?.travel?.trip)history.back();
  else navigate(b.dataset.tab);
});

// Videos have their own dates and scroll position, independent of the photo filters.
const videoViewer=$('#videoViewer');
let videos=[], videoMonths=new Map(), videoPeriod='', posterObserver, videoFrame;
let videoRequest=0, playingVideo='';
function openVideo({id,date,trip}){
  playingVideo=id;
  $('#videoDate').textContent=dateText(date);
  videoViewer.showModal();
  window.albumService.player(id,$('#videoStage'),!!trip);
}
$('#closeVideo').onclick=()=>videoViewer.close();
function stopVideo(){
  if(videoViewer.open)return;
  playingVideo='';
  window.albumService.stopPlayer($('#videoStage'));
}
videoViewer.onclose=stopVideo;
window.addEventListener('pagehide',()=>{
  if(videoViewer.open)videoViewer.close();
  stopVideo();
});

function videoTile(item,index){
  const {id,date,seconds}=item;
  const label='播放 '+dateText(date)+' 的影片，本月第 '+(index+1)+' 部';
  const b=button('memory','',label,()=>openVideo(item));
  const img=new Image();
  img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
  img.onerror=()=>img.remove();
  const play=element('span','memoryPlay');
  play.innerHTML=icon('play');
  const cap=element('span','memoryCaption');
  cap.append(element('span','',Number(date.slice(5,7))+' 月 '+Number(date.slice(8))+' 日'));
  const duration=window.albumService.durationLabel(seconds);
  if(duration)cap.append(element('span','duration',duration));
  b.append(img,play,cap);
  if(posterObserver){
    img.dataset.id=id;
    posterObserver.observe(img);
  }else img.src=window.albumService.videoPoster(id);
  return b;
}
function setVideoPeriod(key){
  if(!key||videoPeriod===key)return;
  const year=key.slice(0,4);
  if(videoPeriod.slice(0,4)!==year){
    $('#videoYear').value=year;
    const keys=[...videoMonths.keys()].filter(k=>k.startsWith(year));
    $('#videoMonth').replaceChildren(...keys.map(k=>new Option(Number(k.slice(5))+' 月',k)));
  }
  $('#videoMonth').value=videoPeriod=key;
}
function trackVideoPeriod(){
  videoFrame=null;
  if(tab!=='memories'||!videoMonths.size)return;
  const top=$('#mast').getBoundingClientRect().bottom+32;
  let active;
  for(const [key,section] of videoMonths){
    if(active&&section.getBoundingClientRect().top>top)break;
    active=key;
  }
  setVideoPeriod(active);
}
window.addEventListener('scroll',()=>{
  if(tab==='memories'&&!videoFrame)videoFrame=requestAnimationFrame(trackVideoPeriod);
},{passive:true});
function jumpVideoMonth(key){
  const section=videoMonths.get(key);
  if(!section)return;
  setVideoPeriod(key);
  window.scrollBy(0,section.getBoundingClientRect().top-$('#mast').getBoundingClientRect().bottom);
}
$('#videoYear').onchange=()=>{
  const year=$('#videoYear').value;
  const match=year+videoPeriod.slice(4);
  jumpVideoMonth(videoMonths.has(match)?match:[...videoMonths.keys()].find(k=>k.startsWith(year)));
};
$('#videoMonth').onchange=()=>jumpVideoMonth($('#videoMonth').value);

function renderVideos(){
  posterObserver?.disconnect();
  videoMonths.clear();
  videoPeriod='';
  $('#videoCalendar').hidden=!videos.length;
  const count='共 '+fmt(videos.length)+' 部影片';
  $('#summary').textContent='影片回憶，'+count;
  $('#videoCount').textContent=count;
  if(!videos.length){
    wall.replaceChildren(element('p','empty','目前沒有影片。'));
    return;
  }
  // Start a poster request near the viewport only. Video bytes load on a user click.
  if('IntersectionObserver' in window){
    posterObserver=new IntersectionObserver((entries,observer)=>{
      for(const {target,isIntersecting} of entries){
        if(!isIntersecting||!target.isConnected)continue;
        observer.unobserve(target);
        target.src=window.albumService.videoPoster(target.dataset.id);
      }
    },{rootMargin:'250px 0px'});
  }
  for(const [key,items] of groupBy(videos,'period')){
    const section=element('section','videoPeriod');
    const heading=element('h3','sectionTitle',monthText(key));
    heading.append(element('span','',fmt(items.length)+' 部'));
    const grid=element('div','memories');
    items.forEach((item,i)=>grid.append(videoTile(item,i)));
    section.append(heading,grid);
    videoMonths.set(key,section);
  }
  const years=[...new Set(videos.map(item=>item.date.slice(0,4)))];
  $('#videoYear').replaceChildren(...years.map(y=>new Option(y+' 年',y)));
  wall.replaceChildren(...videoMonths.values());
  trackVideoPeriod();
}
async function memories(){
  const request=++videoRequest;
  const state=element('div','empty','正在載入影片…');
  state.setAttribute('role','status');
  wall.replaceChildren(state);
  try{
    const {rows}=await window.albumService.loadVideos();
    if(request!==videoRequest||tab!=='memories')return;
    videos=rows.map(([id,date,seconds])=>({id,date,seconds,period:date.slice(0,7)}))
      .sort((a,b)=>b.date.localeCompare(a.date));
    renderVideos();
  }catch{
    if(request!==videoRequest||tab!=='memories')return;
    state.textContent='無法載入影片，請檢查網路後重試。';
    const retry=button('outline','','重新載入影片',memories);
    retry.textContent='重新載入';
    state.append(retry);
  }
}
// Keep travel media separate, even when dates coincide with family photos.
let travelItems=[], travelRequest=0, tripObserver;
const tripPicker=$('#tripPicker'),tripBack=$('#tripBack');
// Cover choices from the two-column preview, keyed by the public photo alias.
// Only match items still in the filtered catalogue, never an old array index.
const tripCovers=new Set([
  '765170c2ca9776ac','a91e4d88cb42c9f5','29362ca4d295eb95','efa8b5bec04aa65f',
  'e282e6c5ee60c853','cf662dbd258f10cb','185f618c5c815b61','81fee7c575bbf75d',
  'b685c6626c4a7041','1deaadbc33a56442','d6027eb1046c4c9d','d5efcb4451f2287b',
  '3b0910d8d00dc7a5','064639d2494ce69a','54c608f4097bd190','da88587dbc6932bb',
  '0dc51a6a2550cb18','0c9167af4603ef84','d1e9d6470747fa22','bfe45092f50fee6a'
]);
tripPicker.onchange=()=>{
  history.replaceState({travel:{year:tripPicker.value}},'');
  renderTrips(true);
};
function openTrip(title,folder){
  const list={year:tripPicker.value,focus:title,top:folder.getBoundingClientRect().top};
  history.replaceState({travel:list},'');
  history.pushState({travel:{...list,trip:title}},'');
  renderTrips(true);
}
tripBack.onclick=()=>history.back();
window.addEventListener('popstate',({state})=>{
  if(!state?.travel&&!state?.albumTab)return;
  if(viewer.open)viewer.close();
  if(videoViewer.open)videoViewer.close();
  if(modal.open)modal.close();
  if(state.travel&&tab==='travel'&&travelItems.length)renderTrips(true);
  else navigate(state.travel?'travel':state.albumTab);
});

function observePoster(img,url){
  if(posterObserver){
    img.dataset.poster=url;
    posterObserver.observe(img);
  }else img.src=url;
}
function tripFolder(trip){
  const {title,start,items,stills,index}=trip;
  const folder=button('tripFolder','',title,()=>openTrip(title,folder));
  folder.classList.add('shade'+index%6);
  const shell=element('span','folderShell');
  const date=start.slice(5,7)+' 月 '+start.slice(8)+' 日';
  const cover=element('span','folderCover');
  shell.append(element('span','folderDate',date),cover);
  const pool=stills.length?stills:items;
  const chosen=pool.find(item=>tripCovers.has(item.id))||pool[0];
  const fallback=pool.find(item=>item!==chosen);
  const img=new Image();
  img.alt='';img.decoding='async';img.loading='lazy';img.referrerPolicy='no-referrer';
  if(chosen.id==='d5efcb4451f2287b')img.style.objectPosition='center 10%';
  const url=window.albumService.travelUrl('poster',chosen.id);
  let triedFallback=false;
  img.onerror=()=>{
    if(!img.isConnected)return;
    if(!triedFallback){
      triedFallback=true;
      img.style.objectPosition='';
      img.src=fallback?window.albumService.travelUrl('poster',fallback.id):url+'?retry=1';
    }else cover.innerHTML=icon('picture');
  };
  cover.append(img);
  observePoster(img,url);
  const counts=element('span','folderCounts');
  for(const [name,n,unit] of [['picture',stills.length,'張'],['film',items.length-stills.length,'部']]){
    if(!n)continue;
    const count=element('span');
    count.innerHTML=icon(name);
    count.append(fmt(n)+' '+unit);
    counts.append(count);
  }
  folder.setAttribute('aria-label','開啟'+title+'，'+dateText(start)+'，'+tripCount(items));
  folder.append(shell,element('span','folderName',title),counts);
  return folder;
}
function tripCount(items){
  const photos=items.filter(i=>i.kind==='photo').length,videos=items.length-photos;
  return [photos&&fmt(photos)+' 張照片',videos&&fmt(videos)+' 部影片'].filter(Boolean).join(' · ');
}
function travelTile(item,stills,index){
  const video=item.kind==='video';
  const label=item.trip+'，'+dateText(item.date)+(video?'，播放影片':'，查看照片');
  const b=button(video?'memory':'tripPhoto','',label,()=>video?openVideo(item):openViewer(stills,index));
  const img=new Image();
  img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
  const url=window.albumService.travelUrl('poster',item.id);
  let attempt=0;
  img.onerror=()=>{
    if(!img.isConnected)return;
    if(attempt<retryDelays.length){
      setTimeout(()=>{if(img.isConnected)img.src=url+'?retry='+Date.now();},retryDelays[attempt++]);
    }else{
      img.remove();
      if(!video)b.textContent='點開查看';
    }
  };
  b.append(img);
  if(video){
    const play=element('span','memoryPlay');
    play.innerHTML=icon('play');
    b.append(play);
  }
  observePoster(img,url);
  return b;
}
// Keep the scroll position stable while loading long trips in sections.
function tripGrids(section,items,stills){
  const size=48; // whole rows at all three column counts
  let photoIndex=0;
  for(let offset=0;offset<items.length;offset+=size){
    const grid=element('div','tripGrid');
    const part=items.slice(offset,offset+size);
    const first=photoIndex;
    photoIndex+=part.filter(item=>item.kind==='photo').length;
    const fill=()=>{
      let i=first;
      for(const item of part)grid.append(travelTile(item,stills,item.kind==='photo'?i++:0));
    };
    section.append(grid);
    if(!tripObserver){fill();continue;}
    for(const columns of [3,4,6])grid.style.setProperty('--rows'+columns,Math.ceil(part.length/columns));
    grid.fillTrip=fill;
    tripObserver.observe(grid);
  }
}
function renderTrips(restore=false){
  posterObserver?.disconnect();
  tripObserver?.disconnect();
  tripObserver=null;
  if(!travelItems.length){
    $('#travelBar').hidden=true;
    wall.replaceChildren(element('p','empty','目前沒有旅行照片或影片。'));
    return;
  }
  const state=history.state?.travel||{};
  const trips=[];
  for(const [title,items] of groupBy(travelItems,'trip')){
    const dates=items.map(item=>item.date).sort();
    const start=dates[0],end=dates.at(-1);
    const stills=items.filter(item=>item.kind==='photo');
    trips.push({title,items,stills,start,end,year:end.slice(0,4),index:trips.length});
  }
  const years=groupBy(trips,'year');
  const year=years.has(state.year)?state.year:'';
  const current=trips.find(t=>t.title===state.trip);
  if(state.trip&&!current){
    // The last item in the open folder was removed.
    history.replaceState({travel:{year}},'');
    restore=true;
  }
  if('IntersectionObserver' in window){
    if(current&&current.items.length>400){
      tripObserver=new IntersectionObserver(entries=>{
        for(const {target,isIntersecting} of entries){
          if(!target.isConnected)continue;
          if(isIntersecting){
            if(!target.childElementCount)target.fillTrip();
          }else if(target.childElementCount&&!target.contains(document.activeElement)){
            for(const img of target.querySelectorAll('img'))posterObserver.unobserve(img);
            target.replaceChildren();
          }
        }
      },{rootMargin:'1100px 0px'});
    }
    posterObserver=new IntersectionObserver((entries,observer)=>{
      for(const {target,isIntersecting} of entries){
        if(!isIntersecting||!target.isConnected)continue;
        observer.unobserve(target);
        target.src=target.dataset.poster;
      }
    },{rootMargin:'280px 0px'});
  }
  $('#travelBar').hidden=false;
  tripPicker.parentElement.hidden=!!current;
  tripBack.hidden=!current;
  if(current){
    const {title,start,end,items,stills}=current;
    const backLabel=year?year+' 年':'全部旅行';
    tripBack.querySelector('span').textContent=backLabel;
    tripBack.setAttribute('aria-label','返回'+backLabel+'資料夾');
    const count=tripCount(items);
    $('#travelCount').textContent=count;
    $('#summary').textContent=title+'，'+count;
    const section=element('section','trip');
    const range=start===end?dateText(start):dateText(start)+' 至 '+(start.slice(0,7)===end.slice(0,7)?Number(end.slice(-2))+' 日':dateText(end));
    section.append(element('h3','sectionTitle',title),element('p','tripDates',range));
    tripGrids(section,items,stills);
    wall.replaceChildren(section);
    if(restore){
      window.scrollTo(0,0);
      tripBack.focus({preventScroll:true});
    }
    return;
  }
  const list=year?years.get(year):trips;
  const count=tripCount(year?list.flatMap(t=>t.items):travelItems);
  $('#travelCount').textContent=count;
  $('#summary').textContent='旅行，'+list.length+' 趟，'+count;
  tripPicker.replaceChildren(new Option('全部年份',''));
  const folders=element('div','tripFolders');
  let focus;
  for(const y of [...years.keys()].sort().reverse()){
    tripPicker.add(new Option(y+' 年',y));
    if(year&&year!==y)continue;
    const group=years.get(y);
    const heading=element('h3','folderYear',y+' 年');
    heading.append(element('span','',group.length+' 趟'));
    const grid=element('div','folderGrid');
    for(const trip of group){
      const folder=tripFolder(trip);
      if(trip.title===state.focus)focus=folder;
      grid.append(folder);
    }
    folders.append(heading,grid);
  }
  tripPicker.value=year;
  wall.replaceChildren(folders);
  if(restore){
    if(focus){
      window.scrollBy(0,focus.getBoundingClientRect().top-state.top);
      focus.focus({preventScroll:true});
    }else window.scrollTo(0,0);
  }
}
async function travel(){
  const request=++travelRequest;
  const state=element('div','empty','正在載入旅行照片與影片…');
  state.setAttribute('role','status');
  wall.replaceChildren(state);
  try{
    const {rows}=await window.albumService.loadTravel();
    if(request!==travelRequest||tab!=='travel')return;
    travelItems=rows.map(([id,date,kind,trip])=>({id,date,kind,trip}));
    renderTrips(true);
  }catch{
    if(request!==travelRequest||tab!=='travel')return;
    state.textContent='暫時無法讀取旅行清單，請檢查網路後再試。';
    const retry=button('outline','','重新載入旅行',travel);
    retry.textContent='重新載入';
    state.append(retry);
  }
}
function savedPhotos(){
  const items=photos.filter(p=>favorites.has(p.id));
  if(!items.length){
    const empty=element('div','empty');
    empty.innerHTML=icon('heart')+'<h3>還沒有收藏照片</h3><p>點開照片，按右上角的愛心就能收藏。</p>';
    empty.append(button('outline','','瀏覽相簿',()=>navigate('wall')));
    empty.lastChild.textContent='瀏覽相簿';
    wall.append(empty);
    return;
  }
  for(const [key,list] of groupBy(items,'period')){
    wall.append(countHeading(monthText(key),list.length),photoGrid(list,key,'saved'));
  }
  wall.append(element('p','footnote','收藏只儲存在這個瀏覽器。'));
}
function monthly(direction){
  const source=people?photos.filter(p=>String(p.multi)===people):photos;
  if(!source.length){
    people='';tab='wall';message('暫時沒有符合的照片，已顯示全部人物。');
    render();return;
  }
  collections=groupBy(source,'period');
  periods=[...collections.keys()];
  if(!collections.has(period)){
    period=periods.find(key=>key<period)||periods.at(-1);
    message('原月份沒有符合的照片，已切換至 '+monthText(period));
  }
  const url=new URL(location.href);
  if(period===photos[0].period&&!initial)url.searchParams.delete('month');
  else url.searchParams.set('month',period);
  if(url.href!==location.href)history.replaceState(null,'',url);
  showCalendar();
  const items=collections.get(period);
  $('#summary').textContent=monthText(period)+'，'+items.length+' 張照片';
  if(people){
    const off=button('clear','close','清除人物篩選',()=>navigate('wall'));
    off.prepend(people==='1'?'多人合照':'單人入鏡');
    $('#notice').replaceChildren(off);
    $('#notice').hidden=false;
  }
  if(layout!=='collage')wall.append(countHeading(monthText(period),items.length));
  const grid=photoGrid(items,period);
  wall.append(grid);
  if(direction&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&grid.animate){
    grid.animate([{transform:'translateX('+direction*12+'%)',opacity:.55},{transform:'translateX(0)',opacity:1}],
      {duration:240,easing:'cubic-bezier(.2,.65,.25,1)'});
  }
  const index=periods.indexOf(period);
  for(const step of [-1,1]){
    const key=periods[index+step];
    if(!key)continue;
    const b=button('page',step<0?'left':'right',monthText(key),()=>go(key));
    b.append(monthText(key));
    if(step>0)b.classList.add('earlier');
    $('#paging').append(b);
  }
}
function render(direction=0){
  coverRotation?.dispose();
  coverRotation=null;
  posterObserver?.disconnect();
  tripObserver?.disconnect();
  videoMonths.clear();
  videos=[];
  travelItems=[];
  $('#travelBar').hidden=true;
  $('#videoCalendar').hidden=true;
  const show=calendarView()&&photos.length>0;
  const title=tab==='saved'?'我的收藏':tab==='memories'?'影片回憶':tab==='travel'?'旅行':'家庭相簿';
  $('#yearLabel').hidden=$('#calendar').hidden=$('#settings').hidden=!show;
  $('#pageTitle').hidden=show;
  $('#pageTitle').textContent=show?'':title;
  $('#manageVideos').hidden=tab!=='memories';
  $('#manageTravel').hidden=tab!=='travel';
  $('#summary').textContent=show?'':title;
  $('#notice').hidden=true;
  $('#paging').replaceChildren();
  for(const b of $$('[data-tab]')){
    if(b.dataset.tab===tab)b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  }
  wall.replaceChildren();
  if(show)monthly(direction);
  else if(calendarView())wall.append(element('p','empty','相簿中還沒有照片。'));
  else if(tab==='saved')savedPhotos();
  else if(tab==='travel')travel();
  else memories();
  coverRotation?.sync();
}
function swipe(element,fn){
  let start=null;
  element.addEventListener('touchstart',e=>{
    const point=e.touches[0];
    start=e.touches.length===1?{x:point.clientX,y:point.clientY}:null;
  },{passive:true});
  element.addEventListener('touchcancel',()=>{start=null;},{passive:true});
  element.addEventListener('touchend',e=>{
    if(!start||e.touches.length)return;
    const end=e.changedTouches[0],dx=end.clientX-start.x,dy=end.clientY-start.y;
    start=null;
    if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.5)fn(dx<0?1:-1);
  },{passive:true});
}
swipe(wall,d=>{if(calendarView())changeMonth(d);});
document.addEventListener('keydown',e=>{
  if(!calendarView()||viewer.open||modal.open||e.target.tagName==='SELECT'||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    e.preventDefault();changeMonth(e.key==='ArrowLeft'?-1:1);
  }
});
window.addEventListener('scroll',()=>{$('#top').hidden=scrollY<620;},{passive:true});
$('#top').onclick=()=>window.scrollTo(0,0);
function setHeart(button,p){
  button.setAttribute('aria-pressed',String(favorites.has(p.id)));
  button.ariaLabel=(favorites.has(p.id)?'取消收藏':'收藏照片')+' '+dateText(p.date);
}
function favorite(p){
  if(p.trip)return;
  if(favorites.has(p.id))favorites.delete(p.id);else favorites.add(p.id);
  try{localStorage.setItem(storageName,JSON.stringify([...favorites]));}
  catch{message('瀏覽器無法儲存收藏，關閉網頁後將會清除。');}
  for(const tag of $$('.loved'))if(tag.dataset.id===p.id)tag.hidden=!favorites.has(p.id);
  if(viewer.open){setHeart($('#vheart'),p);changed=true;}
}
function openViewer(items,i,play=false) {
  viewing=items;changed=false;
  viewer.showModal();coverRotation?.sync();
  showPhoto(i);playing(play&&items.length>1);
}
function showPhoto(i,force=false){
  current=(i+viewing.length)%viewing.length;
  const p=viewing[current];
  $('#vdate').textContent=dateText(p.date);
  $('#position').textContent=fmt(current+1)+' / '+fmt(viewing.length);
  $('#vheart').hidden=!!p.trip;
  if(!p.trip)setHeart($('#vheart'),p);
  $('#prev').hidden=$('#next').hidden=$('#vplay').hidden=viewing.length<2;
  const pending='[data-retry-photo="'+p.id+'"]';
  const url=(force||$(pending))?retrySrc(p):src(p);
  const stage=$('#stage'),large=image(p,false,dateText(p.date)+(p.trip?' 旅行照片':' 家庭照片'),url);
  large.style.objectPosition='center';
  large.fetchPriority='high';
  const loading=document.createElement('span');loading.textContent='正在讀取照片…';
  stage.replaceChildren(loading,large);
  let attempts=0;
  large.onload=()=>{
    if(!large.isConnected)return;
    loading.remove();
    if(large.src.includes('?retry=')){
      recoveredSources.set(p.id,large.src);
      const selected=$('#strip [aria-current] img');
      if(selected&&selected.src!==large.src)selected.src=large.src;
    }
    // A successful manual open repairs the wall as well as the viewer.
    for(const slot of $$(pending))slot.replaceWith(image(p,false,'',large.src));
  };
  large.onerror=()=>{
    if(!large.isConnected)return;
    if(attempts<retryDelays.length&&navigator.onLine!==false){
      setTimeout(()=>{if(large.isConnected)large.src=retrySrc(p);},retryDelays[attempts++]);
      return;
    }
    large.remove();playing(false);
    loading.innerHTML='這張照片目前無法讀取，請稍後再試。<button class="outline">重新載入</button>';
    loading.querySelector('button').onclick=()=>showPhoto(current,true);
  };
  const start=Math.max(0,Math.min(viewing.length-9,current-4));
  const strip=$('#strip');strip.replaceChildren();
  for(let n=start;n<Math.min(viewing.length,start+9);n++){
    const b=document.createElement('button');b.ariaLabel='顯示第 '+(n+1)+' 張';
    if(n===current)b.setAttribute('aria-current','true');
    const thumb=viewing[n].trip?window.albumService.travelUrl('poster',viewing[n].id):src(viewing[n]);
    b.append(image(viewing[n],false,'',n===current?url:thumb));
    b.onclick=()=>{playing(false);showPhoto(n);};
    strip.append(b);
  }
  const selected=strip.querySelector('[aria-current]');
  strip.scrollLeft=selected.offsetLeft-(strip.clientWidth-selected.clientWidth)/2;
}
function playing(on){
  if(interval)clearInterval(interval);
  interval=on?setInterval(()=>showPhoto(current+1),5000):null;
  $('#vplay').ariaLabel=on?'暫停播放':'播放幻燈片';
  $('#vplay').innerHTML=icon(on?'pause':'play');
}
function move(dir){playing(false);showPhoto(current+dir);}
$('#vplay').onclick=()=>playing(!interval);
$('#vheart').onclick=()=>favorite(viewing[current]);
$('#prev').onclick=()=>move(-1);
$('#next').onclick=()=>move(1);
swipe($('#stage'),move);
$('#vclose').onclick=()=>viewer.close();
viewer.onclose=()=>{
  playing(false);viewing=[];
  $('#strip').replaceChildren();$('#stage').replaceChildren();
  if(tab==='saved'&&changed)render();
  coverRotation?.sync();
};
viewer.onkeydown=e=>{
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();move(e.key==='ArrowRight'?1:-1);}
};
let refreshing=false;
async function checkRemovals(){
  if(document.hidden||refreshing||!window.albumService)return;
  const items=tab==='travel'?travelItems:[...photos,...videos];
  if(!items.length)return;
  refreshing=true;
  try{
    const hidden=new Set(await window.albumService.removedIds(items.map(p=>p.id)));
    if(!hidden.size)return;
    if(tab==='travel'&&travelItems===items){
      if(hidden.has(playingVideo))videoViewer.close();
      if(viewer.open&&viewing.some(p=>hidden.has(p.id)))viewer.close();
      travelItems=items.filter(p=>!hidden.has(p.id));
      renderTrips();
      return;
    }
    if(photos.some(p=>hidden.has(p.id)))return location.reload();
    if(tab==='memories'&&videos.some(p=>hidden.has(p.id))){
      if(hidden.has(playingVideo))videoViewer.close();
      videos=videos.filter(p=>!hidden.has(p.id));
      renderVideos();
    }
  }catch{ /* Keep the current view and retry when the device reconnects. */ }
  finally{refreshing=false;}
}
window.addEventListener('pageshow',event=>{if(event.persisted)checkRemovals();});
window.addEventListener('online',checkRemovals);
window.addEventListener('storage',event=>{if(event.key?.startsWith('family:removed:'))checkRemovals();});
setInterval(checkRemovals,60000);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&interval)playing(false);
  if(!document.hidden)checkRemovals();
  coverRotation?.sync();
});
if(new URLSearchParams(location.search).get('tab')==='travel'){
  tab='travel';
  $('#status').hidden=true;
  $('#album').hidden=$('#mast').hidden=$('#dock').hidden=false;
  render();
}else loadAlbum();
