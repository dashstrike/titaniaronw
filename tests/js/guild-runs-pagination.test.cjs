const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/js/guild-runs.js','utf8');
test('current and historical runs load all registrations even below the requested API page size',async()=>{
  const runs=Array.from({length:105},(_,i)=>({id:'run-'+i,status:i===104?'open':'ended'}));
  const regs=Array.from({length:1205},(_,i)=>({id:'reg-'+i,run_id:i<1100?'run-0':'run-104'}));
  const calls=[];
  const c={client:{from(table){let rows=table==='guild_runs'?runs:regs;const filters=[];return {
    select(){return this;},eq(k,v){rows=rows.filter(r=>r[k]===v);return this;},neq(k,v){rows=rows.filter(r=>r[k]!==v);return this;},
    in(k,ids){filters.push([...ids]);rows=rows.filter(r=>ids.includes(r[k]));return this;},order(){return this;},
    async range(from,to){calls.push({table,from,to,filters});return {data:rows.slice(from,Math.min(to+1,from+73))};}
  };}}};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf('  async function allRunRows('),source.indexOf('  async function loadRuns(')),c);
  const current=await c.loadRunData(false);assert.equal(current.runs.length,1);assert.equal(current.regs.length,105);
  assert.ok(current.regs.every(r=>r.run_id==='run-104'));
  const history=await c.loadRunData(true);assert.equal(history.runs.length,104);assert.equal(history.regs.length,1100);
  assert.ok(calls.filter(q=>q.table==='guild_run_registrations').every(q=>q.filters.length===1&&q.filters[0].length<=100));
});
test('pagination errors propagate instead of displaying partial registration counts',async()=>{
  const c={client:{}};vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf('  async function allRunRows('),source.indexOf('  async function loadRuns(')),c);
  let page=0;await assert.rejects(c.allRunRows(()=>({range:async()=>++page===1?{data:[{id:'one'}]}:{error:new Error('offline')}})),/offline/);
});
