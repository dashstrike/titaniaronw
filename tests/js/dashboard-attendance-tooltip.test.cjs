const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync('public/js/dashboard-attendance.js','utf8');

test('attendance chart legend has labels only and tooltips show one segment',()=>{
  const tooltip={hidden:true,style:{},setAttribute(){},getBoundingClientRect(){return {width:140,height:45};}};
  const scroll={addEventListener(){}};
  const content={innerHTML:'',append(node){this.tooltip=node;},querySelector(selector){return selector==='.dash-att-scroll'?scroll:null;}};
  const panel={querySelector(){return content;}};
  const context={
    MODES:{actual:[['present','Present'],['absent','Absent'],['excused','Excused'],['afk','AFK']]},
    mode:'actual',page:1,totalEvents:1,PAGE_SIZE:5,
    document:{createElement(){return tooltip;}},window:{innerWidth:1200,innerHeight:800},
    esc:value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    dateLabel:()=> '8 Dec',load(){}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  function renderChart('),source.indexOf('  async function load(')),context);
  context.renderChart(panel,[{label:'GL Tue',date:'2026-12-08',status:'closed',total:150,hasRoster:true,actual:{present:128,absent:13,excused:7,afk:2}}]);
  const legend=content.innerHTML.match(/<div class="dash-att-legend">([\s\S]*?)<\/div>/)[1];
  assert.match(legend,/Present/);
  assert.doesNotMatch(legend,/<b>|128|13|7|2/);
  assert.doesNotMatch(content.innerHTML,/class="dash-att-bar"[^>]*title=/);
  const segment={className:'present',dataset:{event:'GL Tue 2026-12-08',label:'Present',count:'128'},getBoundingClientRect(){return {left:50,width:48,top:200};}};
  content.onpointermove({target:{closest(){return segment;}},clientX:60,clientY:200});
  assert.equal(tooltip.hidden,false);
  assert.match(tooltip.innerHTML,/Present: 128/);
  assert.doesNotMatch(tooltip.innerHTML,/Absent|Excused|AFK/);
  content.onpointermove({target:{closest(){return null;}}});
  assert.equal(tooltip.hidden,true);
  content.onfocusin({target:{closest(){return segment;}}});
  assert.equal(tooltip.hidden,false);
  content.onfocusout();
  assert.equal(tooltip.hidden,true);
});
