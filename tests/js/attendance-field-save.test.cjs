const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/js/attendance-page.js','utf8');
function fixture({missing=false,race=false}={}){
  let row=missing?null:{event_id:'event',member_id:'one',pre_status:'going',actual_status:'absent',note:'New remote note'};
  const writes=[],errors=[];
  const c={selectedEvent:{id:'event',status:'open'},records:new Map(),canEdit:()=>true,
    membersForEvent:()=>[{memberId:'one',name:'Player',pre_status:'no_response',actual_status:null,note:'Old note'}],
    normalizePre:v=>v,normalizeActual:v=>v,renderEventPanel(){},toast:(_title,message)=>errors.push(message),window:{Swal:{fire:async()=>({isConfirmed:true,value:'Edited note'})}},
    supabaseClient:{from(){return {
      update(payload){writes.push({update:payload});return {eq(){return this;},select(){return this;},async maybeSingle(){if(row)row={...row,...payload};return {data:row};}};},
      insert(payload){writes.push({insert:payload});return {select(){return this;},async single(){
        if(race){row={event_id:'event',member_id:'one',pre_status:'going',actual_status:'excused',note:'Concurrent note'};return {error:{code:'23505'}};}
        row={pre_status:'no_response',actual_status:null,note:'',...payload};return {data:row};
      }};}
    };}}};
  const readOnly=source.slice(source.indexOf('  const isReadOnly='),source.indexOf('  async function ensureSnapshot('));
  vm.createContext(c);vm.runInContext(readOnly+source.slice(source.indexOf('  async function saveRecordField('),source.indexOf('  async function refreshMembers(')),c);
  return {c,writes,errors,get row(){return row;}};
}
test('marking actual attendance preserves a newer Discord response and note',async()=>{
  const f=fixture();await f.c.saveActual('one','present');
  assert.equal(f.row.pre_status,'going');assert.equal(f.row.note,'New remote note');assert.equal(f.row.actual_status,'present');
  assert.deepEqual(Object.keys(f.writes[0].update),['actual_status','actual_source']);assert.equal(f.row.actual_source,'manual');assert.equal(f.errors.length,0);
});
test('editing a note preserves remote pre and actual attendance',async()=>{
  const f=fixture();await f.c.saveNote('one');
  assert.equal(f.row.note,'Edited note');assert.equal(f.row.pre_status,'going');assert.equal(f.row.actual_status,'absent');
});
test('cancelling a note dialog does not save',async()=>{
  const f=fixture();f.c.window.Swal.fire=async()=>({isConfirmed:false});await f.c.saveNote('one');
  assert.equal(f.writes.length,0);
});
test('missing records are created without specifying unrelated fields',async()=>{
  const f=fixture({missing:true});await f.c.saveActual('one','present');
  assert.equal(f.row.actual_status,'present');assert.equal(f.row.pre_status,'no_response');
  assert.equal('pre_status' in f.writes[1].insert,false);assert.equal('note' in f.writes[1].insert,false);
});
test('a concurrent insert falls back to updating only the requested field',async()=>{
  const f=fixture({missing:true,race:true});await f.c.saveNote('one');
  assert.equal(f.row.pre_status,'going');assert.equal(f.row.actual_status,'excused');assert.equal(f.row.note,'Edited note');assert.equal(f.errors.length,0);
});
