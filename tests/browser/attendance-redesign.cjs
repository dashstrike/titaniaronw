const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process');

const root=path.resolve(__dirname,'../..');
const asset=file=>pathToFileURL(path.join(root,'public',file)).href;
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'titania-attendance-redesign-'));
const fixture=path.join(directory,'fixture.html');
const attendanceSource=fs.readFileSync(path.join(root,'public/js/attendance-page.js'),'utf8');
const cancelButton=attendanceSource.match(/<button[^>]+id="attCancelBtn"[^>]*>.*?<\/button>/)[0];
const chip=(value,label)=>`<div class="att-summary-chip"><b>${value}</b><span>${label}</span></div>`;
const buttons=[['success','check','Present'],['danger','xmark','Absent'],['info','calendar-check','Excused'],['warning','pause','AFK']]
  .map(([color,icon,label])=>`<button class="att-actual-btn btn btn-sm btn-outline-${color}"><span><i class="fa-solid fa-${icon}"></i></span><em>${label}</em></button>`).join('');

fs.writeFileSync(fixture,`<!doctype html><html data-bs-theme="dark" data-titania-page="index"><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${asset('vendor/darkone/css/style.min.css')}"><link rel="stylesheet" href="${asset('vendor/fontawesome/css/all.min.css')}"><link rel="stylesheet" href="${asset('css/pages/index.css')}"><link rel="stylesheet" href="${asset('css/titania.css')}"><link rel="stylesheet" href="${asset('css/attendance-page.css')}"></head>
<body data-event="attendance"><div id="titania-content"><div class="attendance-page" id="attendancePage">
<div class="att-page-head"><div><span>📋</span><div><h1>Attendance</h1><p>Choose an event, then mark each member's actual attendance.</p></div></div></div>
<div class="att-picker-card card"><div class="att-picker-row"><label class="att-grow"><span>Attendance History</span><select class="form-select"><option>Guild League (Tuesday)</option></select></label></div><div class="att-create-row" hidden><select id="attCreateType"><option value="guild_league_tuesday">GL Tue</option></select><input id="attCreateDate" value="2026-12-08"><button id="attOpenCreateBtn">Open / Create</button></div></div>
<div id="attendanceEventPanel"><div class="att-event-head"><div><span class="att-event-kicker">Guild League (Tuesday)</span><h2>Tue, Dec 8, 2026</h2><p>Mark actual attendance. Changes save immediately.</p></div><div class="att-event-actions"><button id="attCopyNoResponseBtn" class="btn small att-event-action-btn btn-outline-primary btn-sm d-inline-flex align-items-center justify-content-center gap-2"><i class="fa-regular fa-copy lh-1" aria-hidden="true"></i><span data-copy-caption>Copy Names</span></button><button id="attRefreshMembersBtn" class="btn small att-event-action-btn btn-outline-info btn-sm">Refresh Members</button><button id="attFinishBtn" class="btn small att-event-action-btn btn-outline-success btn-sm">Finish Attendance</button>${cancelButton}<button class="btn btn-outline-danger btn-sm small att-event-action-btn att-delete-event-btn">Delete Attendance</button></div></div>
<div class="att-summary-sections" aria-label="Attendance summary">
<section class="att-summary-group pre card"><h3>Pre Attendance</h3><div class="att-summary-grid">${chip(0,'Going')}${chip(0,'Not Going')}${chip(149,'No Response')}</div></section>
<section class="att-summary-group actual card"><h3>Actual Attendance</h3><div class="att-summary-grid">${chip(0,'Present')}${chip(0,'Absent')}${chip(0,'Excused')}${chip(0,'AFK')}${chip(149,'No Status')}</div></section>
<section class="att-summary-group overview card"><h3>Overview</h3><div class="att-summary-grid">${chip(149,'Members')}${chip('0%','Attendance Rate')}</div></section>
</div><div class="att-filterbar"><input class="form-control" placeholder="Search member, class, party"><select class="form-select"><option>All Pre</option></select><select class="form-select"><option>All Actual</option></select></div>
<div class="att-column-head"><span>Member</span><span>Party</span><span>Discord</span><span>Pre</span><span>Actual</span><span></span></div>
<div class="att-group card"><div class="att-group-head"><div><b>Main Battlefield · Raid 1</b><span>30 members</span></div><strong>0/30 Present</strong></div><div class="att-member-row"><div class="att-member-main"><span class="class-dot"></span><div><b>avocean305</b><span>High Priest</span></div></div><div class="att-party"><b>Party 1</b><span>Raid 1</span></div><div class="att-voice-cell"></div><div class="att-pre-cell"><span class="att-pre-pill going">Going</span></div><div class="att-actual-cell"><div class="att-actual-buttons">${buttons}</div></div><button class="att-note-btn btn btn-outline-info btn-sm" aria-label="Edit attendance note"><i class="fa-solid fa-pen-to-square"></i></button></div></div>
</div></div></div><pre id="result"></pre><script src="${asset('js/attendance-layout.js')}"></script><script>setTimeout(()=>{
const rect=selector=>document.querySelector(selector).getBoundingClientRect();
const picker=rect('.att-picker-card'),head=rect('.att-event-head'),summary=rect('.att-summary-sections'),filter=rect('.att-filterbar');
const centers=[...document.querySelectorAll('.att-actual-btn')].map(button=>{const icon=button.querySelector('span').getBoundingClientRect(),label=button.querySelector('em').getBoundingClientRect(),box=button.getBoundingClientRect();return [icon.top+icon.height/2,label.top+label.height/2,box.top+box.height/2,icon.left>=box.left&&label.right<=box.right]});
const cancelIcon=rect('#attCancelBtn i'),cancelLabel=rect('#attCancelBtn span');
const actions=[...document.querySelectorAll('.att-event-actions button')].map(x=>x.getBoundingClientRect());
document.getElementById('result').textContent=JSON.stringify({cancelCenterDelta:Math.abs(cancelIcon.top+cancelIcon.height/2-cancelLabel.top-cancelLabel.height/2),width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,copyBeforeRefresh:document.getElementById('attCopyNoResponseBtn').nextElementSibling.id==='attRefreshMembersBtn',createButtons:document.querySelectorAll('.att-create-top-btn').length,duplicateCreatePanels:document.querySelectorAll('.att-create-panel').length,hiddenCreate:document.querySelector('.att-create-row').hidden,finishClass:document.getElementById('attFinishBtn').className,actionGaps:actions.slice(1).map((box,i)=>box.left-actions[i].right),headings:[...document.querySelectorAll('.att-summary-group h3')].map(x=>x.textContent),groupColumns:getComputedStyle(document.querySelector('.att-summary-sections')).gridTemplateColumns.split(' ').length,buttonColumns:getComputedStyle(document.querySelector('.att-actual-buttons')).gridTemplateColumns.split(' ').length,gaps:[head.top-picker.bottom,summary.top-head.bottom,filter.top-summary.bottom],centers});
},200);</script></body></html>`);

for(const width of [1440,500]){
  const html=execFileSync('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--disable-gpu','--no-first-run','--allow-file-access-from-files',`--window-size=${width},900`,`--user-data-dir=${path.join(directory,'profile-'+width)}`,'--dump-dom','--virtual-time-budget=1000',pathToFileURL(fixture).href],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:25000});
  const match=html.match(/<pre id="result">([^<]+)<\/pre>/);
  assert.ok(match,'Missing browser result');
  const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));
  assert.equal(result.overflow,false,`Horizontal overflow at ${width}px`);
  assert.equal(result.copyBeforeRefresh,true,'Copy Names must be before Refresh Members');
  assert.equal(result.createButtons,1,'Expected one Create Attendance button');
  assert.equal(result.duplicateCreatePanels,0,'Duplicate creation panel is still visible');
  assert.equal(result.hiddenCreate,true,'Modal source form should remain hidden');
  assert.match(result.finishClass,/btn-outline-success/);
  assert.ok(result.cancelCenterDelta<1,`Cancel Event icon and label differ at ${width}px`);
  if(width>700)for(const gap of result.actionGaps)assert.ok(Math.abs(gap-8)<1,`Unequal action gap ${gap}px`);
  assert.deepEqual(result.headings,['Pre Attendance','Actual Attendance','Overview']);
  assert.equal(result.groupColumns,width<700?1:3);
  if(width<700)assert.equal(result.buttonColumns,2);
  for(const gap of result.gaps)assert.ok(Math.abs(gap-16)<1,`Section gap ${gap}px at ${width}px`);
  for(const [icon,label,button,inside] of result.centers){
    assert.ok(Math.abs(icon-label)<1,`Icon and label differ at ${width}px`);
    assert.ok(Math.abs(icon-button)<1,`Button contents are off center at ${width}px`);
    assert.ok(inside,`Button contents overflow at ${width}px`);
  }
}
console.log('PASS: grouped attendance summary, equal section spacing, and centered controls at desktop and phone widths.');
