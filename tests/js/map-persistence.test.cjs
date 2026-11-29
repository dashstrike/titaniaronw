const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/js/pages/maps.js','utf8');
function fixture(){
  let save,finish;const notices=[],filters=[];
  const state={revision:4,background:'map.png',items:[{id:'label',x:10}],dirty:true};
  const c={active:()=>state,activeKey:'gl_main',user:{id:'manager'},canEdit:true,
    saveButton:{disabled:false,addEventListener:(_type,fn)=>save=fn},setStatus:message=>notices.push(message),toast(){},
    client:{from:()=>({update(payload){c.payload=payload;return {eq(k,v){filters.push([k,v]);return this;},select(){return this;},maybeSingle:()=>new Promise(resolve=>finish=resolve)};}})}};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf("  saveButton.addEventListener('click'"),source.indexOf("  document.getElementById('mapExport')")),c);
  return {c,state,filters,notices,save:()=>save(),finish:value=>finish(value)};
}
test('map save includes the loaded revision and retains draft on conflict',async()=>{
  const f=fixture();const pending=f.save();
  assert.deepEqual(f.filters,[['map_key','gl_main'],['revision',4]]);
  f.finish({data:null});await pending;
  assert.equal(f.state.dirty,true);assert.equal(f.state.revision,4);assert.equal(f.c.saveButton.disabled,false);
  assert.ok(f.notices.includes('Save failed'));
});
test('map edits during a request remain unsaved and duplicate saves are blocked',async()=>{
  const f=fixture();const pending=f.save();f.state.items[0].x=20;await f.save();
  assert.equal(f.c.payload.layout.items[0].x,10);assert.equal(f.filters.length,2);
  f.finish({data:{revision:5}});await pending;
  assert.equal(f.state.dirty,true);assert.equal(f.state.items[0].x,20);assert.equal(f.state.revision,5);
  assert.equal(f.c.saveButton.disabled,false);assert.equal(f.notices.at(-1),'Unsaved changes');
});
test('unchanged successful map saves clear the warning',async()=>{
  const f=fixture();const pending=f.save();f.finish({data:{revision:5}});await pending;
  assert.equal(f.state.dirty,false);assert.equal(f.c.saveButton.disabled,true);
});
