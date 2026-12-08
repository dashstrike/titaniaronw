const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync('public/js/attendance-page.js','utf8');
const groupSource=source.slice(source.indexOf('  function groupRows('),source.indexOf('  function chip('));
const copySource=source.slice(source.indexOf('  async function copyNoResponseNames('),source.indexOf('  function renderEventPanel('));

function fixture(clipboard){
  const copied=[],errors=[],caption={textContent:'Copy Names'};
  const button={disabled:false,querySelector:()=>caption};
  const members=[
    {name:'Zara',pre_status:'no_response',assignment:{groupLabel:'Main Battlefield',raidId:'one',raidLabel:'Raid 1',partyOrder:2,slot:1}},
    {name:'Alpha',pre_status:'going',assignment:{groupLabel:'Main Battlefield',raidId:'one',raidLabel:'Raid 1',partyOrder:1,slot:1}},
    {name:'Cara',pre_status:'no_response',assignment:{groupLabel:'Main Battlefield',raidId:'one',raidLabel:'Raid 1',partyOrder:1,slot:3}},
    {name:'Beta',pre_status:'no_response',assignment:{groupLabel:'Main Battlefield',raidId:'one',raidLabel:'Raid 1',partyOrder:1,slot:2}}
  ];
  const textarea={value:'',readOnly:false,className:'',tabIndex:0,setAttribute(){},select(){copied.push(this.value);},remove(){}};
  const context={selectedEvent:{id:'event'},membersForEvent:()=>members,navigator:{clipboard},document:{activeElement:null,createElement:()=>textarea,body:{appendChild(){}},execCommand:()=>true},setTimeout(){},toast:(...args)=>errors.push(args)};
  vm.createContext(context);vm.runInContext(groupSource+copySource,context);
  return {context,button,caption,copied,errors,members};
}

test('copies all No Response names in roster display order',async()=>{
  const copied=[];const f=fixture({writeText:async text=>copied.push(text)});
  await f.context.copyNoResponseNames(f.button);
  assert.deepEqual(copied,['Beta\nCara\nZara']);
  assert.equal(f.caption.textContent,'Copied');
  assert.equal(f.errors.length,0);
});

test('uses the Auction-style fallback when clipboard access is unavailable',async()=>{
  const f=fixture({writeText:async()=>{throw new Error('Clipboard blocked');}});
  await f.context.copyNoResponseNames(f.button);
  assert.deepEqual(f.copied,['Beta\nCara\nZara']);
  assert.equal(f.errors.length,0);
});
