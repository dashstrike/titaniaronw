// Offline Chromium: real canvas and SweetAlert2; synthetic data only.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'titania-duckrace-'));
const fixture=path.join(directory,'test.html');
const asset=file=>pathToFileURL(path.join(root,'public',file)).href;
let content=fs.readFileSync(path.join(root,'resources/views/pages/duckrace.blade.php'),'utf8').split("@section('content')")[1].split('@endsection')[0];
content=content.replace("{{ route('auction') }}",'#');
content=content.replace(/(<script type="application\/json" id="duckItemCatalog">)[\s\S]*?(<\/script>)/,'$1[]$2');
fs.writeFileSync(fixture,`<!doctype html><html data-bs-theme="dark"><head>
<link rel="stylesheet" href="${asset('vendor/darkone/css/style.min.css')}">
<script src="${asset('vendor/sweetalert2/sweetalert2.all.min.js')}"></script></head><body>
${content}<pre id="browserResult"></pre><script>
const calls=[],errors=[];
window.addEventListener('error',e=>errors.push(e.message));
window.TITANIA_CONFIG={};
const race={id:'12345678-1234-4234-8234-123456789abc',status:'ready',item_name:'Mirage Mistress Card',participants:Array.from({length:7},(_,i)=>({id:'r'+i,member_name:'Player '+i,ducks:2})),winner:{id:'r3',member_name:'Player 3',duck:2}};
window.supabase={createClient(){return {auth:{async getUser(){return {data:{user:{id:'admin'}}};}},from(table){return {select(){return this;},eq(){return this;},async single(){return {data:table==='profiles'?{role:'admin',approved:true}:race};}};},async rpc(name,args){calls.push(args.p_action);if(args.p_action==='finish')return {error:{message:'Synthetic save failure'}};return {data:{...race,status:'running'}};}};}};
let frameTime=performance.now();
window.requestAnimationFrame=callback=>setTimeout(()=>callback(frameTime+=21000),10);
</script><script src="${asset('js/duckrace.js')}"></script><script>
const wait=()=>new Promise(resolve=>setTimeout(resolve,150));
(async()=>{
  await wait();
  const counts=document.getElementById('duckCounts').textContent;
  document.getElementById('duckStart').click();await wait();
  const confirmation=Swal.isVisible();Swal.clickCancel();await wait();
  const cancelled=calls.length===0;
  document.getElementById('duckStart').click();await wait();Swal.clickConfirm();await wait();await wait();
  const painted=document.getElementById('duckCanvas').getContext('2d').getImageData(0,0,1,1).data[3]===255;
  document.getElementById('browserResult').textContent=JSON.stringify({errors,calls,counts,confirmation,cancelled,painted,retry:document.getElementById('duckStart').textContent});
})().catch(e=>document.getElementById('browserResult').textContent=JSON.stringify({errors:[e.stack]}));
</script></body></html>`);
const chrome=process.env.CHROME_PATH||path.join(process.env.PROGRAMFILES||'C:/Program Files','Google/Chrome/Application/chrome.exe');
const url=pathToFileURL(fixture).href+'?race=12345678-1234-4234-8234-123456789abc';
const html=execFileSync(chrome,['--headless','--disable-gpu','--no-first-run','--window-size=1200,1000','--user-data-dir='+path.join(directory,'profile'),'--dump-dom','--virtual-time-budget=5000',url],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:25000,maxBuffer:4*1024*1024});
const match=html.match(/<pre id="browserResult"[^>]*>([\s\S]*?)<\/pre>/);
assert.ok(match,'Browser did not return a result');
const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));
assert.deepEqual(result.errors,[]);
assert.equal(result.counts,'7 participants · 14 ducks');
assert.equal(result.confirmation,true);assert.equal(result.cancelled,true);assert.equal(result.painted,true);
assert.deepEqual(result.calls,['start','finish']);assert.equal(result.retry,'Retry saving result');
console.log('PASS: SweetAlert2 confirm/cancel, 14-duck canvas, failed-save recovery.');
