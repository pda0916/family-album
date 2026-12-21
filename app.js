'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const paths = {
  photos:'<rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="9" cy="10" r="1.5"/><path d="m5 19 5-5 3 3 4-5 4 4"/>',
  heart:'<path d="M20.8 5.7a5.5 5.5 0 0 0-7.9 0l-.9 1-.9-1a5.5 5.5 0 0 0-7.9 7.7L12 22l8.8-8.6a5.5 5.5 0 0 0 0-7.7Z"/>',
  book:'<path d="M4 19V5a2 2 0 0 1 2-2h13v14H6a2 2 0 1 0 0 4h13v-4M9 3v14m4-10h3"/>',
  share:'<path d="M8 5.5 12 2l4 3.5M12 3v12M7 9H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-2"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18M8 14h.5m3.5 0h.5m3.5 0h.5M8 17.5h.5m3.5 0h.5"/>',
  users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1M16 5a3.5 3.5 0 0 1 0 6.5m2.5 3a4.8 4.8 0 0 1 3 4.5v1"/>',
  spark:'<path fill="currentColor" stroke="none" d="M10 5Q11 13 18 14Q11 15 10 23Q9 15 1 14Q9 13 10 5M18 0Q19 5 23 6Q18 7 18 12Q17 7 13 6Q17 5 18 0M4 1Q5 4 7 4Q4 5 4 8Q4 5 1 4Q4 4 4 1"/>',
  grid:'<rect width="7" height="7" rx="1.4" x="3" y="3"/><rect width="7" height="7" rx="1.4" x="14" y="3"/><rect width="7" height="7" rx="1.4" x="3" y="14"/><rect width="7" height="7" rx="1.4" x="14" y="14"/>',
  tiles:Array.from({length:9},(_,i)=>'<rect x="'+(3+i%3*7)+'" y="'+(3+Math.floor(i/3)*7)+'" width="4" height="4" rx=".6" stroke-width="1.4"/>').join(''),
  stack:'<rect x="7" y="3" width="14" height="14" rx="3"/><path d="M3 8v10a3 3 0 0 0 3 3h10"/>',
  play:'<path d="M5 4.6Q5 2 7.4 3.4L20 10.6q2.4 1.4 0 2.8L7.4 20.6Q5 22 5 19.4Z" fill="currentColor" stroke="none"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m6 9 6 6 6-6"/>',up:'<path d="m6 15 6-6 6 6"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  link:'<path d="m10 14 4-4m-6.5 1L5 13.5a4 4 0 0 0 5.5 5.5l3-3m-2-8 2-2.5a4 4 0 0 1 6 5.5l-2 2"/>',
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">'+paths[name]+'</svg>';
$$('[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
const base = location.origin + location.pathname;
const modal = $('#modal'), viewer = $('#viewer');
const storageName='family-wall:'+new URL('./',base).pathname;
let photos=[],periods=[],features=[],favorites=new Set();
let tab='wall', byDay=true, heroIndex=0, groups=[], rendered=0, filtered=[];
let toastTimer, viewing=[], current=0, interval, changed=false;
const fmt=n=>n.toLocaleString('zh-TW');
const monthText=key=>key.slice(0,4)+' 年 '+Number(key.slice(5,7))+' 月';
const dateText=d=>d.slice(0,4)+' 年 '+Number(d.slice(5,7))+' 月 '+Number(d.slice(8))+' 日';
const src=p=>'./photos/'+p.id+'.webp';
const position=p=>p.x+'% '+Math.max(0,Math.min(100,Math.round(p.y*1.35-14)))+'%';
function dialog(title,content) {
  $('#dialogBody').innerHTML='<h2 id="shareTitle">'+title+'</h2>'+content;
  modal.showModal();
}
$('.close').onclick=()=>modal.close();
modal.addEventListener('close',()=>$('#dialogBody').replaceChildren());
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
$('#share').onclick=()=>{
  dialog('分享家庭相簿','<p>任何人都能透過這個網址瀏覽相簿。</p><div class="field">'+icon('link')+'<input readonly aria-label="公開網址" id="shareURL"></div><button class="solid" id="copy">'+icon('link')+'複製網址</button>');
  const field=$('#shareURL');
  field.value=base;
  field.onclick=()=>field.select();
  $('#copy').onclick=async()=>{
    try {await navigator.clipboard.writeText(field.value);modal.close();message('已複製相簿網址');}
    catch {field.select();$('#copy').textContent='請手動複製選取的網址';}
  };
};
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
    const response=await fetch('./photos/album.json',{credentials:'omit',cache:'no-cache'});
    if(!response.ok) throw Error();
    const data=await response.json();
    photos=data.rows.map(([id,date,,multi,x,y,rank])=>{
      if(!/^[0-9a-f]{16}$/i.test(id)||!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error();
      return {id,date,multi,x,y,rank,year:date.slice(0,4),period:date.slice(0,7)};
    }).sort((a,b)=>b.date.localeCompare(a.date));
    if(!photos.length){status.textContent='相簿中還沒有照片。';return;}
    features=(data.features||[]).map(([id,title,y,x])=>({p:photos.find(p=>p.id===id),title,y,x})).filter(f=>f.p);
    if(!features.length) features=photos.slice(0,5).map(p=>({p,title:'家的時光',x:p.x,y:p.y}));
  } catch {
    status.innerHTML='無法載入相簿，請檢查網路後重試。<button class="outline">重新載入</button>';
    status.querySelector('button').onclick=loadAlbum;
    return;
  }
  try{await restoreFavorites();}catch{}
  status.hidden=true;
  $('#album').hidden=$('nav').hidden=$('#tools').hidden=false;
  $('#year').replaceChildren(new Option('所有年份',''),...[...new Set(photos.map(p=>p.year))].map(y=>new Option(y+' 年',y)));
  periods=[...new Set(photos.map(p=>p.period))];
  setPeriod();
  showHero(0);render();
}
$('.brand').onclick=e=>{if(photos.length){e.preventDefault();navigate('wall');}};
function image(p,lazy=true,alt='') {
  const img=new Image();
  img.alt=alt;img.decoding='async';img.referrerPolicy='no-referrer';
  img.loading=lazy?'lazy':'eager';
  img.style.objectPosition=position(p);
  img.src=src(p);
  return img;
}
function showHero(n){
  heroIndex=(n+features.length)%features.length;
  const f=features[heroIndex];
  const banner=$('#banner'),img=image(f.p,false,f.title);
  img.fetchPriority='high';
  img.style.objectPosition=f.x+'% '+f.y+'%';
  img.onerror=()=>{if(img.isConnected){img.remove();$('#when').textContent='暫時無法讀取照片，點選背景重試';}};
  banner.replaceChildren(img);
  banner.onclick=()=>img.isConnected?openViewer([f.p],0):showHero(heroIndex);
  $('#headline').textContent=f.title;
  $('#when').textContent=dateText(f.p.date);
  $('#dots').replaceChildren(...features.map((item,i)=>{
    const b=document.createElement('button');
    b.ariaLabel='回憶 '+(i+1)+' '+item.title;
    if(i===heroIndex)b.setAttribute('aria-current','true');
    b.onclick=()=>showHero(i);return b;
  }));
}
$('#back').onclick=()=>showHero(heroIndex-1);
$('#forward').onclick=()=>showHero(heroIndex+1);
$('#play').onclick=()=>openViewer(features.map(f=>f.p),heroIndex,true);
function swipe(element,fn){
  let start;
  element.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null;},{passive:true});
  element.addEventListener('touchend',e=>{
    if(!start||e.touches.length)return;
    const end=e.changedTouches[0],dx=end.clientX-start.clientX;
    if(Math.abs(dx)>48 && Math.abs(dx)>Math.abs(end.clientY-start.clientY)*1.4) fn(dx<0?1:-1);
    start=null;
  },{passive:true});
}
swipe($('#banner'),d=>showHero(heroIndex+d));


function setPeriod(year='',period=''){
  $('#year').value=year;
  const keys=periods.filter(key=>key.startsWith(year));
  const options=keys.map(key=>new Option(year?Number(key.slice(5))+' 月':monthText(key),key));
  $('#month').replaceChildren(new Option('所有月份',''),...options);
  $('#month').value=period;
}
function navigate(target,period='',keepPeople=false) {
  tab=target;setPeriod(period.slice(0,4),period);
  if(!keepPeople)$('#people').value='';
  byDay=tab!=='saved';render();
  window.scrollTo(0,0);
}
$$('nav button').forEach(b=>b.onclick=()=>navigate(b.dataset.tab));
$('#byDay').onclick=()=>{byDay=true;render();};
$('#byPhoto').onclick=()=>{byDay=false;render();};
$('#year').onchange=()=>{setPeriod($('#year').value);render();};
$('#month').onchange=()=>{
  const key=$('#month').value;
  if(key&&!$('#year').value)setPeriod(key.slice(0,4),key);
  render();
};
$('#people').onchange=render;
function render(){
  const year=$('#year').value,month=$('#month').value,people=$('#people').value,months=tab==='months';
  $$('nav button').forEach(b=>{
    if(b.dataset.tab===tab)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  $('#hero').hidden=tab!=='wall'||!!year||!!month||!!people;
  $('#layout').hidden=months;
  $('#byDay').setAttribute('aria-pressed',String(byDay));
  $('#byPhoto').setAttribute('aria-pressed',String(!byDay));
  $$('select').forEach(s=>s.parentNode.querySelector('span').textContent=s.selectedOptions[0].text);
  $('#heading').textContent=months?'月份相簿':tab==='saved'?'我的收藏':'家庭照片';
  $('#note').textContent=tab==='saved'?'收藏只保存在目前的瀏覽器。':'';
  const eligible=photos.filter(p=>(!people||String(p.multi)===people)&&(tab!=='saved'||favorites.has(p.id)));
  const available=month?[...new Set(eligible.map(p=>p.period))]:[];
  filtered=eligible.filter(p=>(!year||p.year===year)&&(!month||p.period===month));
  const map=new Map(),sections=new Map();
  filtered.forEach(p=>{
    const key=months?p.period:byDay?p.date:p.id;
    const sectionKey=months?p.year:p.period;
    if(!sections.has(sectionKey))sections.set(sectionKey,{key:sectionKey,count:0,available});
    const section=sections.get(sectionKey);
    section.count++;
    if(!map.has(key))map.set(key,{cover:p,items:[],section});
    const g=map.get(key);
    if(p.rank>g.cover.rank||(months&&p.rank===g.cover.rank&&p.multi>g.cover.multi))g.cover=p;
    g.items.push(p);
  });
  groups=[...map.values()];
  $('#count').textContent=(months?groups.length+' 個月':byDay?fmt(groups.length)+' 天':'')+((months||byDay)?' · ':'')+fmt(filtered.length)+' 張';
  const grid=$('#grid');
  grid.replaceChildren();grid.className=months?'months':byDay?'':'compact';
  $('#empty').hidden=!!groups.length;
  if(!groups.length){
    const saved=tab==='saved'&&!year&&!month&&!people;
    $('#empty').innerHTML=icon(saved?'heart':'photos')+'<h3>'+(saved?'還沒有收藏照片':'找不到符合條件的照片')+'</h3><p>'+(saved?'按下照片右上角的愛心，就能在這裡找到它。':'換個月份或試試其他人物篩選。')+'</p><button class="outline">'+(saved?'瀏覽家庭照片':'清除篩選')+'</button>';
    $('#empty button').onclick=()=>navigate(saved?'wall':tab);
  }
  rendered=0;append();
}
function sectionTitle(section){
  const heading=document.createElement('h3');
  heading.className='period';
  const count=document.createElement('span');
  count.textContent=fmt(section.count)+' 張';
  heading.append(tab==='months'?section.key+' 年':monthText(section.key),count);
  if($('#month').value&&tab!=='months'){
    const options=section.available;
    const i=options.indexOf(section.key);
    for(const [index,direction,label] of [[i+1,'left','上一個月'],[i-1,'right','下一個月']]){
      const key=options[index];
      const button=document.createElement('button');
      button.disabled=!key;
      button.innerHTML=icon(direction);
      button.ariaLabel=label;
      button.title=key?monthText(key):label;
      button.onclick=()=>{setPeriod(key.slice(0,4),key);render();};
      heading.append(button);
    }
  }
  return heading;
}
function append(){
  const months=tab==='months';
  const end=Math.min(rendered+(byDay?24:40),groups.length);
  const grid=$('#grid');
  for(;rendered<end;rendered++){
    const g=groups[rendered],p=g.cover,num=rendered;
    if(!num||groups[num-1].section!==g.section)grid.append(sectionTitle(g.section));
    const card=document.createElement('article');card.className='card';
    const b=document.createElement('button');b.className='photo';
    const date=months?monthText(p.period):Number(p.date.slice(5,7))+' 月 '+Number(p.date.slice(8))+' 日';
    b.ariaLabel=months?'瀏覽 '+date:dateText(p.date)+'，'+(byDay?g.items.length+' 張照片':'第 '+(num+1)+' 張照片');
    const img=image(p);
    img.onerror=()=>{
      img.remove();
      const note=document.createElement('div');
      note.className='missing';note.textContent='點開重試';b.prepend(note);
    };
    const label=document.createElement('span');label.className='caption';
    const text=document.createElement('span');text.textContent=date;label.append(text);
    if(byDay||months){
      const q=document.createElement('span');q.className='qty';
      q.innerHTML=icon('stack')+fmt(g.items.length)+(months?' 張':'');label.append(q);
    }
    b.append(img,label);
    b.onclick=()=>{
      if(months)navigate('wall',p.period,true);
      else if(byDay)openViewer(g.items,g.items.indexOf(p));
      else openViewer(filtered,num);
    };
    card.append(b);
    if(!months){
      const heart=document.createElement('button');
      heart.className='save';heart.innerHTML=icon('heart');
      heart.dataset.id=p.id;setHeart(heart,p);
      heart.onclick=()=>{favorite(p);if(tab==='saved')render();};
      card.append(heart);
    }
    grid.append(card);
  }
  $('#more').hidden=rendered>=groups.length;
}
$('#more').onclick=append;
window.addEventListener('scroll',()=>{$('#top').hidden=scrollY<620;},{passive:true});
$('#top').onclick=()=>window.scrollTo(0,0);
function setHeart(button,p){
  button.setAttribute('aria-pressed',String(favorites.has(p.id)));
  button.ariaLabel=(favorites.has(p.id)?'取消收藏':'收藏照片')+' '+dateText(p.date);
}
function favorite(p){
  if(favorites.has(p.id))favorites.delete(p.id);else favorites.add(p.id);
  try{localStorage.setItem(storageName,JSON.stringify([...favorites]));}
  catch{message('瀏覽器無法儲存收藏，關閉網頁後將會清除。');}
  $$('.save').filter(b=>b.dataset.id===p.id).forEach(b=>setHeart(b,p));
  if(viewer.open){setHeart($('#vheart'),p);changed=true;}
}
function openViewer(items,i,play=false) {
  viewing=items;changed=false;
  viewer.showModal();showPhoto(i);playing(play);
}
function showPhoto(i){
  current=(i+viewing.length)%viewing.length;
  const p=viewing[current];
  $('#vdate').textContent=dateText(p.date);
  $('#position').textContent=fmt(current+1)+' / '+fmt(viewing.length);
  setHeart($('#vheart'),p);
  $('#prev').hidden=$('#next').hidden=$('#vplay').hidden=viewing.length<2;
  const stage=$('#stage'),large=image(p,false,dateText(p.date)+' 家庭照片');
  large.style.objectPosition='center';
  large.fetchPriority='high';
  const loading=document.createElement('span');loading.textContent='正在讀取照片…';
  stage.replaceChildren(loading,large);
  large.onload=()=>loading.remove();
  large.onerror=()=>{
    if(!large.isConnected)return;
    large.remove();playing(false);
    loading.innerHTML='這張照片目前無法讀取，請稍後再試。<button class="outline">重新載入</button>';
    loading.querySelector('button').onclick=()=>showPhoto(current);
  };
  const start=Math.max(0,Math.min(viewing.length-9,current-4));
  const strip=$('#strip');strip.replaceChildren();
  for(let n=start;n<Math.min(viewing.length,start+9);n++){
    const b=document.createElement('button');b.ariaLabel='顯示第 '+(n+1)+' 張';
    if(n===current)b.setAttribute('aria-current','true');
    b.append(image(viewing[n],false));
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
};
viewer.onkeydown=e=>{
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();move(e.key==='ArrowRight'?1:-1);}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&interval)playing(false);});
loadAlbum();
