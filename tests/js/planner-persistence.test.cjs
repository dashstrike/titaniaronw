const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/js/pages/index.js','utf8');
const clone=x=>JSON.parse(JSON.stringify(x));
function fixture(){
  const timers=[],notices=[];
  const c={state:{revision:1,roster:['original']},syncedStateSnapshot:{roster:['original']},syncCheckInFlight:false,
    supabaseClient:{},currentAuthUser:{},currentProfile:{approved:true},document:{hidden:false},dirty:false,saveQueued:false,saveInFlight:false,
    quickSaveInFlight:0,plannerConfirmationPending:false,saveTimer:null,userIsEditingInline:()=>false,
    plannerSnapshot:x=>({roster:clone(x.roster)}),normalizeClientState:clone,toInt:(v,f)=>Number(v??f),stringValue:v=>String(v??''),
    sameJson:(a,b)=>JSON.stringify(a)===JSON.stringify(b),applyPlannerMetadata:(x,r)=>x.revision=r,currentEditorName:()=> 'review',
    clearSelections(){},renderAll(){},setSaveFlag(){},rebuildIndex(){},renderPublicToggle(){},renderEventLastUpdated(){},
    errorMessage:e=>e.message,revisionConflict:e=>e.message.includes('REVISION_CONFLICT'),showToast:(...args)=>notices.push(args),
    setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length;},clearTimeout(){}};
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf('  async function syncRemoteIfIdle(){'),source.indexOf('  function startPlannerAutoSync(){')),c);
  vm.runInContext(source.slice(source.indexOf('  async function flushSave(){'),source.indexOf('  async function reloadFromServer(){')),c);
  return {c,timers,notices};
}
test('background response cannot replace an edit made while fetching',async()=>{
  const {c}=fixture();let finish;c.callServer=()=>new Promise(resolve=>finish=resolve);
  const pending=c.syncRemoteIfIdle();c.state.roster=['local'];c.dirty=true;c.saveQueued=true;
  finish({revision:2,roster:['remote']});await pending;
  assert.deepEqual(c.state.roster,['local']);assert.equal(c.state.revision,1);
});
test('background response cannot replace a newer state loaded during the fetch',async()=>{
  const {c}=fixture();let finish;c.callServer=()=>new Promise(resolve=>finish=resolve);
  const pending=c.syncRemoteIfIdle();c.state={revision:3,roster:['newer']};
  finish({revision:2,roster:['remote']});await pending;assert.equal(c.state.revision,3);
});
test('idle background synchronization still adopts a newer revision',async()=>{
  const {c}=fixture();c.callServer=async()=>({revision:2,roster:['remote']});await c.syncRemoteIfIdle();
  assert.equal(c.state.revision,2);assert.equal(c.state.roster[0],'remote');
});
test('failed saves retain the draft without scheduling repeated requests',async()=>{
  for(const message of ['permission denied','Failed to fetch','invalid payload']){
    const {c,timers}=fixture();let calls=0;c.dirty=true;c.callServer=async()=>{calls++;throw new Error(message);};
    await c.flushSave();assert.equal(calls,1);assert.equal(c.dirty,true);assert.equal(timers.length,0);
    c.callServer=async()=>({revision:2});await c.flushSave();assert.equal(c.dirty,false);
  }
});
test('a planner conflict merges remote data before retrying the revision-controlled write',async()=>{
  const {c}=fixture();const writes=[];c.dirty=true;c.state.roster=['local'];
  c.mergePlannerSnapshots=(_base,local,remote)=>({roster:[...local.roster,...remote.roster]});
  c.callServer=async(method,snapshot,revision)=>{
    if(method==='getPlannerState')return {revision:2,roster:['remote']};
    writes.push({snapshot,revision});if(revision===1)throw new Error('REVISION_CONFLICT');return {revision:3};
  };
  await c.flushSave();assert.equal(writes.length,2);assert.equal(writes[1].revision,2);
  assert.deepEqual(writes[1].snapshot.roster,['local','remote']);assert.equal(c.state.revision,3);
});
