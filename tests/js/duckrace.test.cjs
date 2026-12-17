const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('public/js/duckrace.js','utf8');
const auction=fs.readFileSync('public/js/auction.js','utf8');
const id='12345678-1234-4234-8234-123456789abc';
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({role='admin',approved=true,query='?race='+id,mode='race',state='ready',confirm=true}={}){
  const nodes=new Map(),calls=[],redirects=[];
  const ctx={fillRect(){},fillText(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){},setLineDash(){},createLinearGradient(){return {addColorStop(){}};},measureText(){return {width:80};}};
  function el(key){
    if(!nodes.has(key))nodes.set(key,{hidden:true,dataset:{mode},textContent:key==='duckItemCatalog'?'[]':'',parentElement:{clientWidth:800},listeners:{},replaceChildren(...children){this.children=children;},addEventListener(type,fn){this.listeners[type]=fn;},getContext(){return ctx;}});
    return nodes.get(key);
  }
  const race={id,item_name:'Test Card',status:state,participants:[{id:'a',member_name:'Love棉花糖',ducks:2},{id:'b',member_name:'Same Name',ducks:3}],winner:{id:'a',member_name:'Love棉花糖',duck:2},completed_at:'2026-12-07T00:00:00Z'};
  const client={auth:{async getUser(){return {data:{user:{id:'admin'}}};}},from(table){calls.push(table);return {select(){return this;},eq(){return this;},async single(){return {data:table==='profiles'?{role,approved}:race};}};},async rpc(name,args){calls.push(name==='auction_duck_race'?args.p_action:name);return {data:{...race,status:args.p_action==='finish'?'completed':'running'}};}};
  let tick=0;const frames=[];
  const context={document:{getElementById:el,baseURI:'https://example.github.io/titaniaronw/',createElement(){return {append(){},setAttribute(){}};},createTextNode(text){return {textContent:text};}},window:{TITANIA_CONFIG:{},supabase:{createClient(){return client;}},Swal:{},addEventListener(){}},Swal:{async fire(){return {isConfirmed:confirm};}},URL,URLSearchParams,location:{search:query,replace(url){redirects.push(url);}},sessionStorage:{getItem(){return null;},setItem(){}},performance:{now(){return 0;}},fetch:async()=>({ok:false,json:async()=>({})}),requestAnimationFrame(fn){frames.push(fn);}};
  vm.runInNewContext(source.replace('  boot();','  globalThis.raceProbe={distance:duckDistance,setProgress(value){progress=value;},getDucks(){return ducks;}};boot();'),context);
  return {el,calls,redirects,race,frames,probe:context.raceProbe,step(){tick+=20500;frames.shift()?.(tick);}};
}

test('missing race data is rejected before connecting',async()=>{
  const f=fixture({query:''});await settle();
  assert.deepEqual(f.calls,[]);assert.match(f.el('duckStatus').textContent,/auction item first/);
});
test('non-admin and unapproved profiles cannot fetch race data',async()=>{
  for(const config of [{role:'member'},{approved:false}]){
    const f=fixture(config);await settle();
    assert.deepEqual(f.calls,['profiles']);assert.equal(f.el('duckPanel').hidden,true);
  }
});
test('confirmation cancellation never starts a race',async()=>{
  const f=fixture({confirm:false});await settle();
  assert.equal(f.el('duckCounts').textContent,'2 participants · 5 ducks');
  await f.el('duckStart').listeners.click();assert.ok(!f.calls.includes('start'));
});
test('confirmed race saves the winner and finishing order',async()=>{
  const f=fixture();await settle();const pending=f.el('duckStart').listeners.click();
  for(let i=0;i<6;i++){await settle();f.step();}
  await pending;
  assert.deepEqual(f.calls.slice(-3),['start','finish','save_auction_duck_placements']);
  assert.match(f.el('duckStatus').textContent,/Winner:/);
});
test('a challenger leads late before the saved winner overtakes',async()=>{
  const f=fixture();await settle();
  const winnerIndex=f.probe.getDucks().findIndex(duck=>duck.id===f.race.winner.id&&duck.duck===f.race.winner.duck);
  f.probe.setProgress(0.84);
  const winnerAt84=f.probe.distance(winnerIndex);
  assert.ok(f.probe.getDucks().some((_,index)=>index!==winnerIndex&&f.probe.distance(index)>winnerAt84));
  f.probe.setProgress(0.96);
  assert.equal(f.probe.distance(winnerIndex),1);
  assert.ok(f.probe.getDucks().every((_,index)=>index===winnerIndex||f.probe.distance(index)<1));
});
test('each existing duck becomes a separate entry, including duplicate names',()=>{
  const context={};vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  const duckColors='),source.indexOf('  let motion=')),context);
  vm.runInContext(source.slice(source.indexOf('  function expand('),source.indexOf('  function raceUrl(')),context);
  const ducks=context.expand([{id:'a',member_name:'Same',ducks:2},{id:'b',member_name:'Same',ducks:3}]);
  assert.equal(ducks.length,5);assert.equal(ducks.filter(d=>d.id==='a').length,2);assert.equal(ducks[4].duck,3);
  assert.ok(ducks.every(duck=>duck.sprite.color&&duck.sprite.accessory));
  const looks=ducks.map(duck=>duck.sprite);
  ducks.reverse();
  assert.equal(ducks[4].sprite,looks[0]);
  const largerRace=context.expand([{id:'c',member_name:'Many',ducks:20}]);
  assert.equal(new Set(largerRace.slice(0,16).map(duck=>duck.sprite.accessory)).size,16);
  assert.equal(new Set(largerRace.map(duck=>duck.sprite.accessory+' '+duck.sprite.accent)).size,20);
});
test('winner badge follows registration identity and changes colour on carry forward',()=>{
  const context={raceResults:[{item_id:'fh',winner:{id:'a'}}]};vm.createContext(context);
  vm.runInContext(auction.slice(auction.indexOf('  function winnerBadge('),auction.indexOf('  async function enterRace(')),context);
  assert.match(context.winnerBadge({id:'a',card_id:'fh'}),/bg-warning/);
  const carried=context.winnerBadge({id:'a',card_id:'fh',next_bidder:true});
  assert.match(carried,/bg-info/);assert.match(carried,/Carried Forward/);assert.match(carried,/data-titania-tooltip/);
  assert.equal(context.winnerBadge({id:'b',card_id:'fh'}),'');
});
