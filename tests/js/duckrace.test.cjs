const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('public/js/duckrace.js','utf8');
const auction=fs.readFileSync('public/js/auction.js','utf8');
const id='12345678-1234-4234-8234-123456789abc';
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({role='admin',approved=true,query='?race='+id,mode='race',state='ready',confirm=true,ymir=false,random=Math.random}={}){
  const nodes=new Map(),calls=[],redirects=[];
  const ctx={fillRect(){},fillText(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){},setLineDash(){},createLinearGradient(){return {addColorStop(){}};},measureText(){return {width:80};}};
  function el(key){
    if(!nodes.has(key))nodes.set(key,{hidden:true,dataset:{mode},textContent:key==='duckItemCatalog'?(ymir?'[{"category":"ymir","id":"11035024","image":"/images/ymir/crystal.webp"}]':'[]'):'',parentElement:{clientWidth:800},listeners:{},replaceChildren(...children){this.children=children;},addEventListener(type,fn){this.listeners[type]=fn;},getContext(){return ctx;},getAttribute(name){return this[name];}});
    return nodes.get(key);
  }
  const race={id,item_name:'Test Card',status:state,participants:[{id:'a',member_name:'Love棉花糖',ducks:2},{id:'b',member_name:'Same Name',ducks:3}],winner:{id:'a',member_name:'Love棉花糖',duck:2},completed_at:'2026-12-07T00:00:00Z'};
  if(ymir){
    race.category='ymir';
    race.item_id='11035024';
    race.placements=[
      {id:'a',member_name:'Player A',duck:2},
      {id:'a',member_name:'Player A',duck:1},
      {id:'b',member_name:'Player B',duck:3}
    ];
  }
  let savedPlacements=race.placements;
  const client={auth:{async getUser(){return {data:{user:{id:'admin'}}};}},from(table){calls.push(table);return {select(){return this;},eq(){return this;},async single(){return {data:table==='profiles'?{role,approved}:{...race,winner:state==='ready'?null:race.winner}};}};},async rpc(name,args){
    calls.push(name==='auction_duck_race'?args.p_action:name);
    if(ymir&&name==='ymir_auction_batch'&&args.p_action==='list')return {data:[{id,copies:1}]};
    if(name==='save_auction_duck_placements'){
      const first=args.p_placements[0];
      if(first.id!==race.winner.id||first.duck!==race.winner.duck)return {error:{message:'Winner must remain first.'}};
      savedPlacements=args.p_placements;
      return {data:null};
    }
    return {data:{...race,placements:savedPlacements,status:args.p_action==='finish'?'completed':'running'}};
  }};
  let tick=0;const frames=[];
  const context={document:{getElementById:el,baseURI:'https://example.github.io/titaniaronw/',createElement(){return {content:[],append(...children){this.content.push(...children);},setAttribute(){}};},createTextNode(text){return {textContent:text};}},window:{TITANIA_CONFIG:{},supabase:{createClient(){return client;}},Swal:{},addEventListener(){}},Swal:{async fire(){return {isConfirmed:confirm};}},URL,URLSearchParams,location:{search:query,replace(url){redirects.push(url);}},sessionStorage:{getItem(){return null;},setItem(){}},performance:{now(){return 0;}},fetch:async()=>({ok:false,json:async()=>({})}),requestAnimationFrame(fn){frames.push(fn);}};
  context.Math=Object.create(Math,{random:{value:random}});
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
  await settle();
  const winnerIndex=f.probe.getDucks().findIndex(duck=>duck.id===f.race.winner.id&&duck.duck===f.race.winner.duck);
  f.probe.setProgress(0.96);
  assert.equal(f.probe.distance(winnerIndex),1);
  assert.ok(f.probe.getDucks().every((_,index)=>index===winnerIndex||f.probe.distance(index)<1));
  for(let i=0;i<6;i++){await settle();f.step();}
  await pending;
  assert.deepEqual(f.calls.slice(2),['start','finish','save_auction_duck_placements','finish']);
  assert.match(f.el('duckStatus').textContent,/Winner:/);
});
test('reopening a completed race can save missing placements with the recorded winner',async()=>{
  const f=fixture({state:'completed'});
  await settle();
  assert.equal(f.el('duckStart').textContent,'Retry saving result');
  await f.el('duckStart').listeners.click();
  assert.deepEqual(f.calls.slice(2),['finish','save_auction_duck_placements','finish']);
  assert.match(f.el('duckStatus').textContent,/Winner:/);
  assert.equal(f.el('duckStart').hidden,true);
});
test('a challenger leads late before the saved winner overtakes',async()=>{
  const f=fixture({state:'running'});await settle();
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
test('selection badges follow the batch copy count and clear when it closes',()=>{
  const context={esc:String,cards:[{value:'item',dataset:{image:'/item.webp'}}],
    auctionBatches:[{item:'item',status:'completed',copies:2,order:[{id:'a'},{id:'b'},{id:'c'}]}]};
  vm.createContext(context);
  vm.runInContext(auction.slice(auction.indexOf('  function winnerBadge('),auction.indexOf('  async function enterRace(')),context);
  assert.ok(context.winnerBadge({id:'b',card_id:'item'}).includes('Selected'));
  assert.equal(context.winnerBadge({id:'c',card_id:'item'}),'');
  context.auctionBatches=[];
  assert.equal(context.winnerBadge({id:'a',card_id:'item'}),'');
});

test('every auction category sends the copy count before opening a race',async()=>{
  for(const category of ['card','accessory','relic','ymir']){
    const calls=[];
    const context={category,organizerPage:true,canManage:true,workflow:true,busy:false,revision:7,dialogTheme:{},
      auctionBatches:[],cards:[{value:'item',dataset:{name:'Test item'}}],URL,
      document:{baseURI:'https://example.test/'},window:{Swal:true,location:{assign(url){calls.push(url);}}},
      Swal:{async fire(options){assert.equal(options.input,'number');return {isConfirmed:true,value:'4'};}},
      async action(button,callback){await callback();},
      async rpc(name,args){calls.push([name,JSON.parse(JSON.stringify(args))]);return {id};}};
    vm.createContext(context);
    vm.runInContext(auction.slice(auction.indexOf('  function batchRpc('),auction.indexOf('  async function recordOutbid(')),context);
    await context.enterRace({dataset:{duckRace:'item'}});
    const args={p_action:'enter',p_item:'item',p_copies:4,p_name:'Test item',p_revision:7};
    if(category!=='ymir')args.p_category=category;
    assert.deepEqual(calls,[[category==='ymir'?'ymir_auction_batch':'auction_item_batch',args],'https://example.test/duckrace/?race='+id]);
  }
});

test('Ymir standings show each player once in finishing order',async()=>{
  const f=fixture({state:'completed',ymir:true});
  await settle();
  const rows=f.el('duckPlacementList').children;
  assert.equal(rows.length,2);
  assert.equal(rows[0].content[0].textContent,'Player A');
  assert.ok(rows[0].content.some(node=>node.src==='/images/ymir/crystal.webp'));
  assert.ok(rows[0].content.every(node=>!node.className?.includes('fa-trophy')));
  assert.equal(rows[1].content[0].textContent,'Player B');
  assert.ok(rows[1].content.every(node=>!node.src));
});

test('every duck moves forward between checkpoints until it finishes',async()=>{
  for(const random of [()=>0,()=>0.999]){
    const f=fixture({random});
    await settle();
    for(const [index] of f.probe.getDucks().entries()){
      let previous=0;
      for(let frame=1;frame<=100;frame++){
        f.probe.setProgress(frame/100);
        const distance=f.probe.distance(index);
        if(previous<1)assert.ok(distance>previous,`Duck ${index} stalled at frame ${frame}`);
        previous=distance;
      }
      assert.equal(previous,1);
    }
  }
});
