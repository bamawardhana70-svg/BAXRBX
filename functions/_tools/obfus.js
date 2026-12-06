// BAXDEV VIP Plus Lua obfuscator. Served only through /api/tool after server-side VIP+ validation.
export default String.raw`<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Obfus</title>
<style>
:root{color-scheme:dark;--bg1:#040a03;--glass:rgba(140,254,0,.06);--glass-hi:rgba(140,254,0,.16);--rim-hi:rgba(140,254,0,.6);--rim-lo:rgba(140,254,0,.22);--ink:#f6f6f7;--ink-2:rgba(236,248,224,.78);--track:rgba(140,254,0,.2);--accent:#8cfe00;--accent-ink:#0a0a0a;--lift:0 26px 64px rgba(0,0,0,.5);--well:rgba(0,0,0,.4)}
*{box-sizing:border-box}[hidden]{display:none!important}html{background:transparent}html.autoh,html.autoh body{overflow:hidden}
body{margin:0;background:transparent;color:var(--ink);font:15px/1.5 "SF Pro Display","SF Pro Text",-apple-system,"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif}
.shell{max-width:880px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 16px max(48px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:16px}
.hero{padding:6px 4px 10px}
.badge{display:inline-flex;align-items:center;gap:8px;padding:6px 14px 6px 8px;border-radius:99px;font-size:13px;font-weight:600;color:var(--ink);background:var(--glass);box-shadow:inset 0 1px 0 var(--rim-hi),inset 0 0 0 1px var(--rim-lo);backdrop-filter:blur(14px) saturate(160%);-webkit-backdrop-filter:blur(14px) saturate(160%)}
.badge svg{width:22px;height:22px}
h1{margin:14px 0 8px;font-size:clamp(34px,6vw,56px);font-weight:300;letter-spacing:-.03em;line-height:1.04}
.hero p{margin:0;max-width:56ch;color:var(--ink-2);font-size:15px}
.card{position:relative;padding:clamp(18px,3vw,26px);border-radius:30px;background:linear-gradient(160deg,var(--glass-hi),var(--glass) 45%);backdrop-filter:blur(26px) saturate(185%) brightness(1.04);-webkit-backdrop-filter:blur(26px) saturate(185%) brightness(1.04);box-shadow:var(--lift),inset 0 1px 0 var(--rim-hi),inset 0 -1px 0 var(--rim-lo),inset 0 0 28px rgba(255,255,255,.05)}
.card::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.2px;pointer-events:none;background:linear-gradient(140deg,var(--rim-hi),transparent 28%,transparent 68%,var(--rim-lo));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
.card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(120% 55% at 8% 0%,rgba(255,255,255,.18),transparent 60%)}
.card>*{position:relative;z-index:1}
.card h2{margin:0;font-size:18px;font-weight:600;letter-spacing:-.01em}
.card-sub{margin:4px 0 16px;color:var(--ink-2);font-size:13px}
textarea{display:block;width:100%;min-height:260px;resize:vertical;padding:14px 16px;border:0;border-radius:22px;background:var(--well);color:var(--ink);font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;outline:none;box-shadow:inset 0 1px 3px rgba(0,0,0,.25),inset 0 0 0 1px var(--rim-lo);transition:box-shadow .25s}
textarea::placeholder{color:var(--ink-2);opacity:.7}
textarea:focus{box-shadow:inset 0 1px 3px rgba(0,0,0,.25),inset 0 0 0 1.5px var(--accent),0 0 0 4px color-mix(in srgb,var(--accent) 20%,transparent)}
.out{min-height:240px}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:46px;padding:10px 22px;border:0;border-radius:99px;color:var(--ink);font:inherit;font-size:14px;font-weight:650;cursor:pointer;background:linear-gradient(180deg,var(--glass-hi),var(--glass));backdrop-filter:blur(16px) saturate(170%);-webkit-backdrop-filter:blur(16px) saturate(170%);box-shadow:inset 0 1px 0 var(--rim-hi),inset 0 0 0 1px var(--rim-lo),0 10px 24px rgba(0,0,0,.2);transition:transform .2s,filter .2s}
.btn:hover:not(:disabled){transform:translateY(-1px);filter:brightness(1.1)}.btn:active{transform:scale(.97)}.btn:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.btn-primary{color:var(--accent-ink);background:linear-gradient(180deg,color-mix(in srgb,var(--accent) 94%,#fff),color-mix(in srgb,var(--accent) 76%,transparent));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),inset 0 0 0 1px rgba(255,255,255,.3),0 10px 26px rgba(0,0,0,.28)}
.hint{margin-top:14px;color:var(--ink-2);font-size:12px;line-height:1.55}
#status{min-height:20px;margin-top:12px;color:var(--ink);font-size:13px;font-weight:600}
@media(max-width:520px){.actions .btn{flex:1 1 100%}.card{border-radius:26px}}
@media(prefers-reduced-motion:reduce){*{transition-duration:.01ms!important}}
</style></head><body><main class="shell"><header class="hero"><span class="badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13.5 6-3 12"/></svg>Lua tools</span><h1>Obfus Lua</h1><p>Samarkan nama variabel lokal dan rapikan kode Lua/Luau Roblox. Jalankan hasilnya di lingkungan uji terlebih dahulu.</p></header>
<section class="card"><h2>Kode Lua / Luau</h2><p class="card-sub">Tempel kode sumber yang ingin disamarkan.</p><textarea id="src" spellcheck="false" placeholder="Tempel kode Lua/Luau di sini..."></textarea><div class="actions"><button class="btn btn-primary" id="run">Obfuscate</button><button class="btn" id="clear">Bersihkan</button></div><div class="hint">1 credit terpakai setiap kali Obfuscate berhasil dijalankan. Mode ringan: tidak mengenkripsi kode. Hindari kode yang memakai nama lokal secara dinamis atau bergantung pada debug.getlocal.</div></section>
<section class="card"><h2>Hasil obfuscation</h2><p class="card-sub">Salin hasilnya lalu uji di Roblox Studio.</p><textarea id="out" class="out" spellcheck="false" readonly placeholder="Hasil akan muncul di sini..."></textarea><div class="actions"><button class="btn btn-primary" id="copy">Salin hasil</button></div><div id="status" role="status"></div></section></main>
<script>
const $=id=>document.getElementById(id);
function obfuscate(code){
 if(!code.trim()) throw Error('Masukkan kode terlebih dahulu.');
 // Token-aware lightweight minifier: keeps quoted strings and long-bracket strings/comments intact.
 const tokens=[]; let i=0, n=code.length;
 while(i<n){
  const c=code[i], d=code[i+1];
  if(/\s/.test(c)){i++;continue}
  if(c==='-'&&d==='-'){
   let j=i+2,eq='';
   if(code[j]==='['){let k=j+1;while(code[k]==='='){eq+='=';k++}if(code[k]==='['){const end=']'+eq+']';const p=code.indexOf(end,k+1);i=p<0?n:p+end.length;continue}}
   while(i<n&&code[i]!=='\n')i++;continue;
  }
  if(c==='"'||c==="'"||c==='\x60'){
   const q=c;let tok=q;i++;
   while(i<n){const x=code[i++];tok+=x;if(x==='\\'&&i<n){tok+=code[i++];continue}if(x===q)break}
   tokens.push(tok);continue;
  }
  if(c==='['){let j=i+1,eq='';while(code[j]==='='){eq+='=';j++}if(code[j]==='['){const end=']'+eq+']',p=code.indexOf(end,j+1);if(p>=0){tokens.push(code.slice(i,p+end.length));i=p+end.length;continue}}}
  const id=code.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
  if(id){tokens.push(id[0]);i+=id[0].length;continue}
  const num=code.slice(i).match(/^(?:0[xX][0-9A-Fa-f_]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);if(num){tokens.push(num[0]);i+=num[0].length;continue}
  const op=['...', '..','==','~=','<=','>=','+=','-=','*=','/=','//','::','->'].find(x=>code.startsWith(x,i));
  if(op){tokens.push(op);i+=op.length}else{tokens.push(c);i++}
 }
 const reserved=new Set(('and break do else elseif end false for function if in local nil not or repeat return then true until while continue export type typeof self').split(' '));
 const names=new Map();let count=0;
 for(let k=0;k<tokens.length-1;k++){
  if(tokens[k]==='local'){
   let j=k+1;
   if(tokens[j]==='function')j++;
   if(/^[A-Za-z_][A-Za-z0-9_]*$/.test(tokens[j]||'')&&!reserved.has(tokens[j])){
    const name=tokens[j];
    if(!names.has(name))names.set(name,'_v'+(++count).toString(36));
   }
  }
 }
 // Replace tokens only in syntactic identifier positions; preserve member keys after . or : and table keys before =.
 const out=[];let bd=0;
 for(let k=0;k<tokens.length;k++){
  const t=tokens[k],prev=tokens[k-1],next=tokens[k+1];
  const tableKey=bd>0&&next==='='&&(prev==='{'||prev===','||prev===';');
  if(names.has(t)&&prev!=='.'&&prev!==':'&&!tableKey) out.push(names.get(t));
  else out.push(t);
  if(t==='{')bd++;else if(t==='}'&&bd>0)bd--;
 }
 let result='';
 for(let k=0;k<out.length;k++){
  const a=out[k],b=out[k+1]||'';
  result+=a;
  if((/[A-Za-z0-9_]$/.test(a)&&/^[A-Za-z0-9_]/.test(b))||((a==='-'&&b==='-')||(a==='/'&&b==='/'))||(/^\d/.test(a)&&b.startsWith('.')))result+=' ';
 }
 return result;
}
const bxPend={};let bxSeq=0;
function bxCharge(){
 if(window.parent===window) return Promise.resolve({ok:false,message:'Tool ini hanya bisa dipakai lewat situs BAXDEV.'});
 return new Promise(res=>{const id='c'+(++bxSeq);bxPend[id]=res;parent.postMessage({bx:'charge',id},'*');setTimeout(()=>{if(bxPend[id]){delete bxPend[id];res({ok:false,message:'Tidak ada jawaban dari halaman. Muat ulang halaman.'})}},20000)});
}
addEventListener('message',e=>{if(e.source===parent&&e.data&&e.data.bx==='charge'&&bxPend[e.data.id]){const f=bxPend[e.data.id];delete bxPend[e.data.id];f({ok:!!e.data.ok,message:String(e.data.message||'')})}});
let busy=false;
$('run').onclick=async()=>{
 if(busy)return;
 let result;
 try{result=obfuscate($('src').value)}catch(e){$('status').textContent=e.message;return}
 busy=true;$('status').textContent='Memeriksa credit...';
 try{
  const r=await bxCharge();
  if(!r.ok){$('status').textContent=r.message||'Credit tidak cukup. Top up dulu untuk memakai Obfus.';return}
  $('out').value=result;$('status').textContent='Selesai (1 credit terpakai). Uji hasil di Roblox Studio.';
 }finally{busy=false}
};
$('clear').onclick=()=>{$('src').value='';$('out').value='';$('status').textContent=''};
$('copy').onclick=async()=>{const v=$('out').value;if(!v){$('status').textContent='Belum ada hasil.';return}try{await navigator.clipboard.writeText(v);$('status').textContent='Hasil disalin.'}catch(e){$('out').select();document.execCommand('copy');$('status').textContent='Hasil disalin.'}};
function applyBxTheme(data){
  if(!data||!/^#[0-9a-fA-F]{6}$/.test(data.bg)||!Array.isArray(data.p)||data.p.length!==3)return;
  const p=data.p.map(c=>Array.isArray(c)&&c.length===3?c.map(v=>Math.max(0,Math.min(255,Math.round(Number(v)||0)))):null);
  if(p.some(c=>!c))return;
  const base=[1,3,5].map(i=>parseInt(data.bg.substr(i,2),16));
  const mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
  const rgb=c=>'rgb('+c.join(',')+')',rgba=(c,a)=>'rgba('+c.join(',')+','+a+')';
  const set=(n,v)=>document.documentElement.style.setProperty(n,v);
  const strong=data.role==='owner'||data.role==='premium';
  set('--bg1',data.bg);set('--bg2',rgb(mix(base,p[2],.16)));
  set('--orb1',rgb(p[1]));set('--orb2',rgb(p[2]));set('--orb3',rgb(p[0]));set('--orb4',rgb(mix(p[2],base,.5)));
  set('--accent',rgb(p[0]));set('--accent-ink',data.bg);
  if(Array.isArray(data.accent)&&data.accent.length===3){const ac=data.accent.map(v=>Math.max(0,Math.min(255,Math.round(Number(v)||0))));set('--accent',rgb(ac));set('--accent-ink','#0a0a0a');set('--orb1',rgb(ac));set('--orb2',rgb(mix(ac,base,.5)));set('--orb3',rgb(mix(ac,[255,255,255],.35)));set('--orb4',rgb(mix(ac,base,.78)))}
  set('--glass',rgba(p[0],strong?.08:.07));set('--glass-hi',rgba(p[0],strong?.18:.16));set('--rim-hi',rgba(p[0],.6));set('--rim-lo',rgba(p[0],strong?.24:.16));
  set('--track',rgba(p[0],.17));set('--ink',rgb(p[0]));set('--ink-2',rgba(p[0],.74));
  const ac2=Array.isArray(data.accent)&&data.accent.length===3?data.accent.map(v=>Math.max(0,Math.min(255,Math.round(Number(v)||0)))):null;
  if(ac2){set('--bg1',rgb(mix(base,ac2,.05)));set('--bg2',rgb(mix(base,ac2,.1)));set('--glass',rgba(ac2,.07));set('--glass-hi',rgba(ac2,.17));set('--rim-hi',rgba(ac2,.6));set('--rim-lo',rgba(ac2,.24));set('--track',rgba(ac2,.2));set('--ink-2',rgba(mix(p[0],ac2,.22),.8))}
  if(data.scheme==='light'||data.scheme==='dark')set('color-scheme',data.scheme);
}
addEventListener('message',e=>{if(e.source===parent&&e.data&&e.data.bx==='theme')applyBxTheme(e.data)});

// Satu scroll: tinggi iframe mengikuti isi halaman (induk memakai pesan bx:height), jadi tidak ada isi yang terpotong.
(function(){
  if(window.parent===window)return;
  document.documentElement.classList.add('autoh');
  let last=0;
  const measure=()=>{const b=document.body,r=b.getBoundingClientRect();let m=Math.max(r.height,b.scrollHeight);
    for(const c of b.children){const cr=c.getBoundingClientRect();if(cr.height)m=Math.max(m,cr.bottom-r.top)}
    const cs=getComputedStyle(b);return Math.ceil(m+(parseFloat(cs.marginTop)||0)+(parseFloat(cs.marginBottom)||0))};
  const send=force=>{const h=measure();if(h>0&&(force===true||h!==last)){last=h;window.parent.postMessage({bx:'height',h:h},'*')}};
  new ResizeObserver(()=>send()).observe(document.body);
  new ResizeObserver(()=>send()).observe(document.documentElement);
  addEventListener('resize',()=>send());addEventListener('load',()=>send(true));
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>send());
  addEventListener('message',e=>{if(e.source===window.parent&&e.data&&(e.data.bx==='measure'||e.data.bx==='view'||e.data.bx==='theme'))send(e.data.bx==='measure')});
  setInterval(()=>send(),700);
  send(true);
})();
</script></body></html>`;
