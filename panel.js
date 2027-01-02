'use strict';
// The shaft covers a different frequency range on each band. Print all four
// scales at the same pitch, and round only when sending a carrier to the SDR.
const WIN={w:314,h:210}, ROW=WIN.h/4, LP=58, TAU=2*Math.PI;
const VISIBLE_HZ=8000, DIVISION_HZ=100, LABEL_HZ=2000;
function dialX(f,center){return WIN.w/2+(f-center)*WIN.w/VISIBLE_HZ}
function drawMark(c,x,y,color,edge){
  c.fillStyle=color;
  c.beginPath();
  c.moveTo(x-5,y+2.6);
  c.lineTo(x+5,y+2.6);
  c.lineTo(x,y+11);
  c.closePath();
  c.fill();
  if(edge){c.strokeStyle=edge;c.lineWidth=.8;c.stroke()}
}
function strip(c,b,y,turns){
  const center=b.lo+offsetHz(b,turns);
  const x=f=>dialX(f,center);
  // Extend past the edges for numbers that are partly behind the bezel.
  const extent=VISIBLE_HZ*.62;
  const start=Math.max(b.lo,Math.ceil((center-extent)/DIVISION_HZ)*DIVISION_HZ);
  const end=Math.min(b.hi,center+extent);
  const left=Math.max(0,x(b.lo)),right=Math.min(WIN.w,x(b.hi));
  c.fillStyle='#21160b';
  c.fillRect(left,y+8.5,right-left,1.1);
  c.font='19.5px Dial,"Arial Narrow",sans-serif';
  c.textAlign='center';
  for(let f=start;f<=end;f+=DIVISION_HZ){
    const major=f%1000===0,mid=f%500===0,width=major?1.9:mid?1.1:.65;
    c.fillRect(x(f)-width/2,y+9,width,major?13:mid?10:6.5);
    if(f%LABEL_HZ===0)c.fillText((f/1e6).toFixed(3),x(f),y+41.5);
  }
  for(const p of PRESETS)if(!p.edge)drawMark(c,x(b[p.id]),y,p.mark);
}

const $=id=>document.getElementById(id);
const rig=$('rig'),win=$('dial'),knob=$('wheel'),handle=$('handle');
const keys=Array.from($('filters').children);
const BW=keys.map(b=>Number(b.dataset.hz));
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
let lp=0,glow=0,on=false,frame=0,lastPaint=0,mask=null;
let shutter,rims,dims,lamps;
function scheduleDraw(){if(!frame)frame=requestAnimationFrame(draw)}
function load(name,container){
  const image=new Image();
  image.alt='';
  if(container)container.appendChild(image);
  else image.onload=scheduleDraw;
  image.src='assets/'+name+'.webp';
  return image;
}
function ok(image){return image.complete&&image.naturalWidth>0}
// Request an upright home-screen app on phones. Browser tabs may only allow
// a lock in fullscreen, so keep the panel aligned to the handset either way.
const phone=Math.min(screen.width,screen.height)<600 &&
  (navigator.maxTouchPoints>0||matchMedia('(pointer: coarse)').matches);
let panelAngle=0,panelScale=1,lockPending=false;
async function requestPortrait(){
  const orientation=screen.orientation;
  if(!phone||!orientation?.lock||lockPending||document.hidden)return;
  lockPending=true;
  try{
    await orientation.lock('portrait-primary');
  }catch{
    // Do not request fullscreen or interrupt the audio gesture for a lock.
  }finally{
    lockPending=false;
    fit();
  }
}
function portraitTurn(width,height,orientation,legacyAngle){
  if(width<=height)return 0;
  // Screen angles count counterclockwise, CSS angles clockwise.
  for(const angle of [orientation?.angle,legacyAngle]){
    if(angle===90)return -90;
    if(angle===270||angle===-90)return 90;
  }
  if(orientation?.type==='landscape-secondary')return 90;
  if(orientation?.type==='landscape-primary')return -90;
  // A shorter viewport (e.g. a keyboard) isn't necessarily a rotated phone.
  if(orientation?.type?.startsWith('portrait')||legacyAngle===0)return 0;
  return -90;
}
// Unrotate screen-space drag vectors. Do not change their length or the
// mechanical tuning ratio. Translation cancels when taking differences.
function panelAxes(x,y){
  if(panelAngle===-90)return {x:-y,y:x};
  if(panelAngle===90)return {x:y,y:-x};
  return {x,y};
}
function setupPanel(){
  for(const id of ['face','bandplate','filterkeys','presetkeys','shade'])
    for(const event of ['load','error'])$(id).addEventListener(event,scheduleDraw);
  lamps=keys.map((key,i)=>{
    const lamp=load('lamp'+i,$('lamps'));
    lamp.style.top=(i*LP)+'px';
    // Key images are numbered from narrow to wide.
    load('kd'+(3-i),key);
    load('kl'+(3-i),key);
    return lamp;
  });
  shutter=load('shutter');
  rims=Array.from({length:12},(_,i)=>load('rim'+i));
  dims=Array.from({length:24},(_,i)=>load('dim'+i));
  lp=BANDS.indexOf(band);
  fit();
  document.fonts?.load('20px Dial').then(scheduleDraw,()=>{});
  window.addEventListener('resize',fit);
  if(phone){
    screen.orientation?.addEventListener?.('change',fit);
    window.addEventListener('orientationchange',fit);
    window.addEventListener('pageshow',requestPortrait);
    document.addEventListener('fullscreenchange',requestPortrait);
    rig.addEventListener('pointerup',requestPortrait,{once:true,passive:true});
  }
  if('ResizeObserver' in window)new ResizeObserver(fit).observe(document.body);
}
function fit(){
  const w=document.body.clientWidth,h=document.body.clientHeight;
  if(!w||!h)return;
  const angle=phone?portraitTurn(w,h,screen.orientation,window.orientation):0;
  const s=Math.min((angle?h:w)/rig.offsetWidth,(angle?w:h)/rig.offsetHeight,1.35);
  if(angle!==panelAngle)cancelPanelDrag();
  panelAngle=angle;
  panelScale=s;
  rig.style.setProperty('--turn',angle+'deg');
  rig.style.setProperty('--scale',s);
  const ratio=Math.min(4,Math.max(2,s*(devicePixelRatio||1)));
  for(const [canvas,w,h] of [[win,WIN.w,WIN.h],[knob,252,252]]){
    canvas.width=Math.round(w*ratio);
    canvas.height=Math.round(h*ratio);
    canvas.getContext('2d').setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
  }
  scheduleDraw();
}
function drawWin(){
  const c=win.getContext('2d'),y=lp*ROW,w=WIN.w,h=WIN.h;c.fillStyle="#151210";c.fillRect(0,0,w,h);c.globalCompositeOperation='source-over';
  c.fillStyle='#efe2bd';c.fillRect(0,y-1,w,ROW+2);
  c.save();c.beginPath();c.rect(0,y-1,w,ROW+2);c.clip();
  for(let i=0;i<4;i++){if(Math.abs(i-lp)<1.05){strip(c,BANDS[i],i*ROW,position);}if(i){c.fillStyle='rgba(60,40,15,.35)';c.fillRect(0,i*ROW-.3,w,.6)}}
  /* prosvícení žárovkou / zhasnutý papír */
  c.globalCompositeOperation='multiply';
  let g=c.createRadialGradient(w/2,y+ROW*.62,8,w/2,y+ROW*.62,w*.6);
  const L=(a,b)=>`rgb(${a.map((v,i)=>Math.round(b[i]+(v-b[i])*glow)).join()})`;
  g.addColorStop(0,L([255,246,208],[74,67,54]));g.addColorStop(.45,L([255,222,146],[62,56,45]));g.addColorStop(1,L([222,150,66],[44,39,31]));c.fillStyle=g;c.fillRect(0,y-1,w,ROW+2);
  c.globalCompositeOperation='source-over';
  /* Ivory enamel would take the colour of the lit paper, so paint it after the light. */
  for(let i=0;i<4;i++)if(Math.abs(i-lp)<1.05)for(const p of PRESETS)if(p.edge){
    const b=BANDS[i],x=dialX(b[p.id],b.lo+offsetHz(b,position));
    drawMark(c,x,i*ROW,L([255,251,238],[116,109,94]),p.edge);
  }
  /* stín hrany clony na archu */
  g=c.createLinearGradient(0,y,0,y+ROW);g.addColorStop(0,'rgba(20,9,0,.72)');g.addColorStop(.13,'rgba(20,9,0,.12)');g.addColorStop(.3,'rgba(20,9,0,0)');g.addColorStop(.9,'rgba(20,9,0,0)');g.addColorStop(1,'rgba(20,9,0,.35)');c.fillStyle=g;c.fillRect(0,y-1,w,ROW+2);c.restore();
  if(ok(shutter))c.drawImage(shutter,0,y+ROW/2-183.75,w,367.5);
  /* teplý odlesk žárovky na hranách průzoru */
  if(glow>.02){c.fillStyle=`rgba(255,190,90,${.5*glow})`;c.fillRect(0,y+ROW-.2,w,.7);g=c.createLinearGradient(0,y+ROW,0,y+ROW+26);g.addColorStop(0,`rgba(255,170,70,${.13*glow})`);g.addColorStop(1,'rgba(255,170,70,0)');c.fillStyle=g;c.fillRect(0,y+ROW,w,26);g=c.createLinearGradient(0,y,0,y-26);g.addColorStop(0,`rgba(255,170,70,${.10*glow})`);g.addColorStop(1,'rgba(255,170,70,0)');c.fillStyle=g;c.fillRect(0,y-26,w,26)}
  /* ryska: drát těsně před clonou */
  c.fillStyle='rgba(0,0,0,.28)';c.fillRect(w/2+1.2,0,1.3,h);c.fillStyle='#15100a';c.fillRect(w/2-.55,0,1.1,h);
  c.fillStyle='rgba(190,175,145,.28)';c.fillRect(w/2-.55,0,.35,y);c.fillRect(w/2-.55,y+ROW,.35,h);
  /* sklo a stín rámu */
  g=c.createLinearGradient(0,0,0,11);g.addColorStop(0,'rgba(0,0,0,.75)');g.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=g;c.fillRect(0,0,w,11);
  g=c.createLinearGradient(0,0,9,0);g.addColorStop(0,'rgba(0,0,0,.6)');g.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=g;c.fillRect(0,0,9,h);
  g=c.createLinearGradient(0,0,w*.62,h);g.addColorStop(0,'rgba(255,250,235,.10)');g.addColorStop(.42,'rgba(255,250,235,.035)');g.addColorStop(.425,'rgba(255,250,235,0)');c.fillStyle=g;c.fillRect(0,0,w,h)}

// Fixed illumination, 40 scallops and a rotating finger recess. Adjacent
// lighting samples blend as the knob passes between the prerendered angles.
function drawKnob(){
  const c=knob.getContext('2d');
  const angle=(position*TAU+38*Math.PI/180)%TAU;
  c.clearRect(0,0,252,252);
  const rim=rims[Math.round(angle/TAU*40*rims.length)%rims.length];
  const readyRim=ok(rim)?rim:rims.find(ok);
  if(readyRim)c.drawImage(readyRim,0,0,252,252);
  const x=96+60*Math.cos(angle),y=96+60*Math.sin(angle);
  const f=angle/TAU*dims.length,i=Math.floor(f);
  const a=dims[i%dims.length],b=dims[(i+1)%dims.length];
  const first=ok(a)?a:dims.find(ok);
  if(first)c.drawImage(first,x,y,60,60);
  if(ok(b)){
    c.globalAlpha=f-i;
    c.drawImage(b,x,y,60,60);
    c.globalAlpha=1;
  }
}
function moveMask(to,duration){
  mask=null;
  if(duration&&!motion.matches&&lp!==to)mask={from:lp,to,start:performance.now(),duration};
  else lp=to;
  scheduleDraw();
}
function draw(now){
  frame=0;
  if(drive)advanceDrive(now);
  if(mask){
    const t=clamp((now-mask.start)/mask.duration,0,1);
    lp=mask.to+(mask.from-mask.to)*(1-t)**3;
    if(t===1)mask=null;
  }
  const elapsed=clamp(now-lastPaint,1,50);
  lastPaint=now;
  const target=on?1:0;
  glow+=(target-glow)*(1-Math.exp(-elapsed/(on?200:110)));
  if(Math.abs(target-glow)<.01||motion.matches)glow=target;
  handle.style.transform='translateY('+(lp*LP)+'px)';
  lamps.forEach((lamp,i)=>lamp.classList.toggle('lit',Math.abs(lp-i)<.16));
  drawWin();
  drawKnob();
  if($('face').complete&&$('bandplate').complete&&$('filterkeys').complete&&$('presetkeys').complete&&$('shade').complete)rig.classList.add('ready');
  if(mask||glow!==target||drive)scheduleDraw();
}
