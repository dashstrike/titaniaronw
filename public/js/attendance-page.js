/* Titania Attendance Records page - actual attendance + event history. */
(function(){
  'use strict';

  const EVENT_META={
    guild_league_tuesday:{label:'Guild League (Tuesday)',short:'GL Tue',day:2,icon:'<i class="fa-solid fa-shield-heart mr-2" aria-hidden="true"></i>' ,planner:'guild_league'},
    guild_league_thursday:{label:'Guild League (Thursday)',short:'GL Thu',day:4,icon:'<i class="fa-solid fa-shield-heart mr-2" aria-hidden="true"></i>' ,planner:'guild_league'},
    siege:{label:'Siege',short:'Siege',day:0,icon:'<i class="fa-regular fa-chess-rook mr-2" aria-hidden="true"></i>',planner:'siege'}
  };
  const EVENT_ORDER=['guild_league_tuesday','guild_league_thursday','siege'];
  const PRE_META={
    going:{label:'GOING',symbol:'✓',className:'going'},
    not_going:{label:'NOT GOING',symbol:'✕',className:'not-going'},
    no_response:{label:'NO RESPONSE',symbol:'?',className:'no-response'}
  };
  const ACTUAL_META={
    present:{label:'Present',icon:'fa-check',className:'present'},
    absent:{label:'Absent',icon:'fa-xmark',className:'absent'},
    excused:{label:'Excused',icon:'fa-calendar-check',className:'excused'},
    afk:{label:'AFK',icon:'fa-pause',className:'afk'}
  };

  let attendanceActive=false;
  let events=[];
  let selectedEvent=null;
  let records=new Map();
  let voiceSnapshot=null;
  let loading=false;
  let filters={search:'',pre:'all',actual:'all'};

  function appReady(){return typeof supabaseClient!=='undefined'&&supabaseClient&&typeof state!=='undefined'&&state&&Array.isArray(state.roster)&&document.getElementById('eventTabs')&&document.getElementById('teamsWrap');}
  function canEdit(){try{return typeof userCanEdit==='function'?userCanEdit():true;}catch(_e){return true;}}
  function toast(title,message,type){try{if(typeof showToast==='function')showToast(title,message,type||'');}catch(_e){}}
  function esc(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');}
  function dateInputValue(date){const d=date instanceof Date?date:new Date(date);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
  function parseLocalDate(value){const p=String(value||'').split('-').map(Number);return p.length===3?new Date(p[0],p[1]-1,p[2]):new Date();}
  function formatEventDate(value){return parseLocalDate(value).toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short',year:'numeric'});}
  function latestScheduledDate(type){const meta=EVENT_META[type];const d=new Date();d.setHours(0,0,0,0);const delta=(d.getDay()-meta.day+7)%7;d.setDate(d.getDate()-delta);return dateInputValue(d);}
  function eventTitle(event){return event?(EVENT_META[event.event_type]||{}).label||event.title||event.event_type:'Attendance';}
  function normalizePre(v){return PRE_META[v]?v:'no_response';}
  function normalizeActual(v){return ACTUAL_META[v]?v:null;}
  function isGuildLeagueType(type){return type==='guild_league_tuesday'||type==='guild_league_thursday';}

  function activeRosterSnapshot(sourceState){
    const source=sourceState||state;
    return (source.roster||[])
      .filter(m=>String(m&&m.status||'active').toLowerCase()!=='inactive')
      .map(m=>({memberId:String(m.id||m.name||''),name:String(m.name||''),cls:String(m.cls||'Unknown'),gr:Number(m.gr)||0}));
  }
  function partyLabel(key){try{if(typeof displayTeamLabel==='function')return String(displayTeamLabel(key));}catch(_e){}const m=String(key).match(/(\d+)$/);return `Party ${m?m[1]:'?'}`;}
  function raidForKey(key){try{if(typeof raidForTeam==='function')return raidForTeam(key);}catch(_e){}return null;}
  function lineupSnapshot(eventType,sourceState){
    const source=sourceState||state;
    const roster=activeRosterSnapshot(source);
    const planner=isGuildLeagueType(eventType)?'guild_league':eventType;
    if(planner!=='guild_league'&&planner!=='siege')return {version:2,capturedAt:new Date().toISOString(),eventType,roster,lineup:[]};
    const memberMap=new Map(roster.map(m=>[m.name.toLowerCase(),m]));
    const lineup=[];
    const assignments=source.assignments&&typeof source.assignments==='object'?source.assignments:{};
    const keys=Object.keys(assignments).filter(key=>planner==='guild_league'?/^(main_|sub_)/.test(key):/^siege_(main_|sub_)/.test(key));
    keys.forEach(key=>{
      const raid=raidForKey(key);
      const groupLabel=planner==='guild_league'?(key.startsWith('main_')?'Main Battlefield':'Sub Battlefield'):'';
      const raidLabel=raid&&raid.label?String(raid.label):'Raid ?';
      const party=partyLabel(key);
      const partyOrder=Number((party.match(/\d+/)||[])[0]||999);
      const raidOrder=Number((raidLabel.match(/\d+/)||[])[0]||999);
      (Array.isArray(assignments[key])?assignments[key]:[]).forEach((name,slot)=>{
        if(!name)return;
        const member=memberMap.get(String(name).toLowerCase());
        lineup.push({memberId:member?member.memberId:String(name).toLowerCase(),memberName:String(name),teamKey:key,partyLabel:party,raidId:raid&&raid.id?String(raid.id):'',raidLabel,groupLabel,raidOrder,partyOrder,slot:Number(slot)||0});
      });
    });
    return {version:2,capturedAt:new Date().toISOString(),eventType,roster,lineup};
  }

  async function fetchEvents(){const r=await supabaseClient.from('attendance_events').select('id,event_type,event_date,title,status,created_at,updated_at,lineup_snapshot,closed_at').order('event_date',{ascending:false}).order('created_at',{ascending:false}).limit(100);if(r.error)throw r.error;events=r.data||[];}
  async function fetchRecords(eventId){const r=await supabaseClient.from('attendance_records').select('id,event_id,member_id,member_name,pre_status,actual_status,actual_source,note,pre_updated_at,actual_updated_at,updated_at').eq('event_id',eventId);if(r.error)throw r.error;records=new Map();(r.data||[]).forEach(row=>records.set(String(row.member_id),{...row,pre_status:normalizePre(row.pre_status),actual_status:normalizeActual(row.actual_status)}));const s=await supabaseClient.from('attendance_voice_snapshots').select('captured_at,channels,members,unmatched,applied_at').eq('event_id',eventId).maybeSingle();if(s.error)throw s.error;voiceSnapshot=s.data;}
  const isReadOnly=event=>['closed','cancelled'].includes(event.status);
  async function ensureSnapshot(event){if(!event||event.status==='cancelled'||event.lineup_snapshot||!canEdit())return;const snap=lineupSnapshot(event.event_type);const r=await supabaseClient.from('attendance_events').update({lineup_snapshot:snap}).eq('id',event.id).select('lineup_snapshot').single();if(!r.error)event.lineup_snapshot=r.data.lineup_snapshot;}
  async function loadEvent(id){const event=events.find(e=>String(e.id)===String(id));if(!event)return;selectedEvent=event;loading=true;renderShell();try{await fetchRecords(event.id);await ensureSnapshot(event);}catch(e){toast('Attendance load failed',String(e.message||e),'err');}finally{loading=false;renderShell();}}
  async function openOrCreateEvent(type,date){if(!EVENT_META[type]||!date)return;loading=true;renderShell();try{let r=await supabaseClient.from('attendance_events').select('id,event_type,event_date,title,status,created_at,updated_at,lineup_snapshot,closed_at').eq('event_type',type).eq('event_date',date).maybeSingle();if(r.error)throw r.error;let event=r.data;if(!event){if(!canEdit())throw new Error('Only Leader/Admin accounts can create an attendance event.');const payload={event_type:type,event_date:date,title:EVENT_META[type].label,status:'open',lineup_snapshot:lineupSnapshot(type)};r=await supabaseClient.from('attendance_events').insert(payload).select('id,event_type,event_date,title,status,created_at,updated_at,lineup_snapshot,closed_at').single();if(r.error)throw r.error;event=r.data;}await fetchEvents();selectedEvent=events.find(e=>String(e.id)===String(event.id))||event;await fetchRecords(selectedEvent.id);await ensureSnapshot(selectedEvent);}catch(e){toast('Attendance event failed',String(e.message||e),'err');}finally{loading=false;renderShell();}}

  function membersForEvent(){
    if(!selectedEvent)return [];
    const snapshot=selectedEvent.lineup_snapshot||lineupSnapshot(selectedEvent.event_type);
    const roster=Array.isArray(snapshot.roster)&&snapshot.roster.length?snapshot.roster:activeRosterSnapshot();
    const lineup=Array.isArray(snapshot.lineup)?snapshot.lineup:[];
    const byId=new Map();
    lineup.forEach(a=>{if(a&&a.memberId)byId.set(String(a.memberId),a);});
    const out=[],seen=new Set();
    roster.forEach(m=>{
      const id=String(m.memberId||m.id||m.name||'');
      if(!id||seen.has(id))return;
      seen.add(id);
      const r=records.get(id);
      out.push({memberId:id,name:String(m.name||r&&r.member_name||'Unknown'),cls:String(m.cls||'Unknown'),pre_status:normalizePre(r&&r.pre_status),actual_status:normalizeActual(r&&r.actual_status),actual_source:r&&r.actual_source||null,note:String(r&&r.note||''),assignment:byId.get(id)||null});
    });
    if(!snapshot.membersRefreshed){
      records.forEach((r,id)=>{if(!seen.has(id))out.push({memberId:id,name:String(r.member_name||'Unknown'),cls:'Unknown',pre_status:normalizePre(r.pre_status),actual_status:normalizeActual(r.actual_status),actual_source:r.actual_source||null,note:String(r.note||''),assignment:byId.get(id)||null});});
    }
    return out;
  }
  function counts(rows){const c={going:0,not_going:0,no_response:0,present:0,absent:0,excused:0,afk:0,unmarked:0};rows.forEach(r=>{c[r.pre_status]++;if(r.actual_status)c[r.actual_status]++;else c.unmarked++;});return c;}
  function filteredRows(rows){const q=filters.search.trim().toLowerCase();return rows.filter(r=>(filters.pre==='all'||r.pre_status===filters.pre)&&(filters.actual==='all'||(filters.actual==='unmarked'?!r.actual_status:r.actual_status===filters.actual))&&(!q||`${r.name} ${r.cls} ${r.assignment&&r.assignment.partyLabel||''} ${r.assignment&&r.assignment.raidLabel||''}`.toLowerCase().includes(q)));}
  function groupRows(rows){const groups=new Map();rows.forEach(r=>{const a=r.assignment;let key='unassigned',label='Unassigned / Reserve',order=9999;if(a){const g=String(a.groupLabel||'');label=g?`${g} · ${a.raidLabel||'Raid ?'}`:(a.raidLabel||'Raid ?');key=`${g}|${a.raidId||a.raidLabel}`;order=(g==='Sub Battlefield'?100:0)+(Number(a.raidOrder)||999);}if(!groups.has(key))groups.set(key,{label,order,rows:[]});groups.get(key).rows.push(r);});const out=[...groups.values()].sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label));out.forEach(g=>g.rows.sort((a,b)=>(Number(a.assignment&&a.assignment.partyOrder)||999)-(Number(b.assignment&&b.assignment.partyOrder)||999)||(Number(a.assignment&&a.assignment.slot)||0)-(Number(b.assignment&&b.assignment.slot)||0)||a.name.localeCompare(b.name)));return out;}
  function chip(v,l,c){return `<div class="att-summary-chip ${c}"><b>${v}</b><span>${esc(l)}</span></div>`;}
  function prePill(s){const m=PRE_META[s];return `<span class="att-pre-pill ${m.className}"><b>${m.symbol}</b>${esc(m.label)}</span>`;}
  function actualPill(s){if(!s)return '<span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle">NO STATUS</span>';const m=ACTUAL_META[s];const color=s==='present'?'success':s==='absent'?'danger':s==='excused'?'info':'warning';return `<span class="badge bg-${color}-subtle text-${color} border border-${color}-subtle"><i class="fa-solid ${m.icon} mr-2" aria-hidden="true"></i>${esc(m.label.toUpperCase())}</span>`;}
  function voiceSummary(){
    if(!voiceSnapshot)return '';
    const members=Array.isArray(voiceSnapshot.members)?voiceSnapshot.members:[];
    const channels=voiceSnapshot.channels||{};
    const main=members.filter(m=>m.channel===channels.main).length;
    const sub=channels.sub?members.filter(m=>m.channel===channels.sub).length:0;
    const time=new Date(voiceSnapshot.captured_at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'});
    return `<section class="att-voice-summary card" aria-label="Discord voice snapshot"><div class="att-voice-head"><div class="att-voice-title"><span class="att-voice-icon"><i class="fa-brands fa-discord" aria-hidden="true"></i></span><div><h3>Discord voice snapshot</h3><p title="${esc(voiceSnapshot.captured_at)}">${esc(time)} (GMT+8)</p></div></div>${voiceSnapshot.applied_at?'':'<span class="att-voice-pending">Attendance update pending</span>'}</div><div class="att-voice-stats"><div class="att-voice-stat main"><strong>${main}</strong><span>${channels.sub?'Main':'Siege'}</span></div>${channels.sub?`<div class="att-voice-stat sub"><strong>${sub}</strong><span>Sub</span></div>`:''}<div class="att-voice-stat"><strong>${(voiceSnapshot.unmatched||[]).length}</strong><span>Unmatched</span></div><div class="att-voice-stat"><strong>${members.length}</strong><span>Total</span></div></div></section>`;
  }
  function actualControls(r){const disabled=!canEdit()||isReadOnly(selectedEvent);return `<div class="att-actual-buttons">${['present','absent','excused','afk'].map(s=>{const m=ACTUAL_META[s];return `<button type="button" class="att-actual-btn btn btn-sm btn-outline-${s==='present'?'success':s==='absent'?'danger':s==='excused'?'info':'warning'} ${m.className}${r.actual_status===s?' active':''}" data-att-actual="${s}" data-member-id="${esc(r.memberId)}" ${disabled?'disabled':''}><span><i class="fa-solid ${m.icon}" aria-hidden="true"></i></span><em>${esc(m.label)}</em></button>`;}).join('')}</div>`;}

  function renderMemberGroups(){const box=document.getElementById('attendanceMemberGroups');if(!box||!selectedEvent)return;const rows=filteredRows(membersForEvent()),closed=isReadOnly(selectedEvent),voiceIds=new Set((voiceSnapshot?.members||[]).map(m=>String(m.member_id)));if(!rows.length){box.innerHTML='<div class="att-empty">No members match the current filters.</div>';return;}box.innerHTML=groupRows(rows).map(g=>`<section class="att-group card"><div class="att-group-head"><div><b>${esc(g.label)}</b><span>${g.rows.length} members</span></div><strong>${g.rows.filter(r=>r.actual_status==='present').length}/${g.rows.length} Present</strong></div><div class="att-member-list">${g.rows.map(r=>`<div class="att-member-row ${r.actual_status}"><div class="att-member-main"><span class="class-dot" style="background:${typeof classColor==='function'?classColor(r.cls):'#8b93b0'}"></span><div><b data-member-id="${esc(r.memberId)}">${esc(r.name)}</b><span>${esc(r.cls)}</span></div></div><div class="att-party">${r.assignment?`<b>${esc(r.assignment.partyLabel||'')}</b><span>${esc(r.assignment.raidLabel||'')}</span>`:'<span>Reserve / Unassigned</span>'}</div><div class="att-voice-cell">${voiceIds.has(String(r.memberId))?`<i class="fa-brands fa-discord" title="In Discord voice at ${esc(voiceSnapshot.captured_at)}" aria-label="In Discord voice snapshot"></i>`:''}</div><div class="att-pre-cell">${prePill(r.pre_status)}</div><div class="att-actual-cell">${closed?actualPill(r.actual_status):actualControls(r)}</div>${closed?'':`<button type="button" class="att-note-btn btn ${r.note?'btn-warning':'btn-outline-info'} btn-sm d-inline-flex align-items-center justify-content-center p-2 lh-1" data-att-note="${esc(r.memberId)}" title="Edit attendance note" aria-label="Edit attendance note"><i class="fa-solid fa-pen-to-square lh-1" aria-hidden="true"></i></button>`}</div>`).join('')}</div></section>`).join('');}
  async function copyNoResponseNames(button){
    if(!selectedEvent||button.disabled)return;
    const names=groupRows(membersForEvent().filter(row=>row.pre_status==='no_response')).flatMap(group=>group.rows.map(row=>row.name));
    if(!names.length){toast('Nothing to copy','Every member has a pre-attendance response.');return;}
    button.disabled=true;
    const caption=button.querySelector('[data-copy-caption]');
    const label=caption.textContent;
    try{
      const value=names.join('\n');
      let copied=false;
      if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(value);copied=true;}catch(_error){}}
      if(!copied){
        const previousFocus=document.activeElement;
        const input=document.createElement('textarea');
        input.value=value;input.readOnly=true;input.className='position-fixed top-0 start-0 opacity-0 pe-none';input.tabIndex=-1;input.setAttribute('aria-hidden','true');
        document.body.appendChild(input);
        try{input.select();copied=document.execCommand('copy');}
        finally{input.remove();previousFocus?.focus({preventScroll:true});}
      }
      if(!copied)throw new Error('Could not copy the names.');
      caption.textContent='Copied';
      setTimeout(()=>{caption.textContent=label;button.disabled=false;},1500);
    }catch(error){button.disabled=false;toast('Copy failed',String(error.message||error),'err');}
  }
  function renderEventPanel(){
    const panel=document.getElementById('attendanceEventPanel');
    if(!panel)return;
    if(loading){panel.innerHTML='<div class="att-loading"><span></span>Loading attendance…</div>';return;}
    if(!selectedEvent){panel.innerHTML='<div class="att-empty"><b>No attendance event selected.</b><span>Choose or create an event above.</span></div>';return;}
    const rows=membersForEvent(),c=counts(rows),rate=(c.present+c.absent)?Math.round(c.present/(c.present+c.absent)*100):0,closed=isReadOnly(selectedEvent);
    const copyButton=`<button type="button" class="btn small att-event-action-btn btn-outline-primary btn-sm d-inline-flex align-items-center justify-content-center gap-2" id="attCopyNoResponseBtn" aria-label="Copy names with no pre-attendance response" ${c.no_response?'':'disabled'}><i class="fa-regular fa-copy lh-1" aria-hidden="true"></i><span data-copy-caption>Copy Names</span></button>`;
    const refreshMembersButton=canEdit()&&!closed?'<button class="btn small att-event-action-btn btn-outline-info btn-sm" id="attRefreshMembersBtn"><span class="att-btn-icon">↻</span><span>Refresh Members</span></button>':'';
    const finishButton=canEdit()&&!closed?'<button class="btn small att-event-action-btn btn-outline-success btn-sm" id="attFinishBtn"><span class="att-btn-icon">✓</span><span>Finish Attendance</span></button>':'';
    const cancelButton=canEdit()&&!closed?'<button type="button" class="btn small att-event-action-btn btn-outline-warning btn-sm d-inline-flex align-items-center justify-content-center gap-2" id="attCancelBtn"><i class="fa-solid fa-ban lh-base" aria-hidden="true"></i><span>Cancel Event</span></button>':'';
    const summary=`<div class="att-summary-sections" aria-label="Attendance summary">
      <section class="att-summary-group pre card" aria-labelledby="attPreSummaryTitle"><h3 id="attPreSummaryTitle">Pre Attendance</h3><div class="att-summary-grid">${chip(c.going,'Going','going')}${chip(c.not_going,'Not Going','not-going')}${chip(c.no_response,'No Response','no-response')}</div></section>
      <section class="att-summary-group actual card" aria-labelledby="attActualSummaryTitle"><h3 id="attActualSummaryTitle">Actual Attendance</h3><div class="att-summary-grid">${chip(c.present,'Present','present')}${chip(c.absent,'Absent','absent')}${chip(c.excused,'Excused','excused')}${chip(c.afk,'AFK','afk')}${chip(c.unmarked,'No Status','unmarked')}</div></section>
      <section class="att-summary-group overview card" aria-labelledby="attOverviewSummaryTitle"><h3 id="attOverviewSummaryTitle">Overview</h3><div class="att-summary-grid">${chip(rows.length,'Members','members')}${chip(`${rate}%`,'Attendance Rate','rate')}</div></section>
    </div>`;
    panel.dataset.attendanceStatus=closed?selectedEvent.status:'open';
    panel.innerHTML=`<div class="att-event-head"><div><span class="att-event-kicker">${EVENT_META[selectedEvent.event_type].icon} ${esc(eventTitle(selectedEvent))}</span><h2>${esc(formatEventDate(selectedEvent.event_date))}</h2><p>${selectedEvent.status==='cancelled'?'Event cancelled':closed?'Attendance finalized':'Mark actual attendance. Changes save immediately.'}</p></div><div class="att-event-actions">${copyButton}${refreshMembersButton}${finishButton}${cancelButton}</div></div>${voiceSummary()}${summary}<div class="att-filterbar"><input id="attSearch" type="search" placeholder="Search member, class, party…" value="${esc(filters.search)}" class="form-control"><select id="attPreFilter" class="form-select"><option value="all">All Pre</option><option value="going">Going</option><option value="not_going">Not Going</option><option value="no_response">No Response</option></select><select id="attActualFilter" class="form-select"><option value="all">All Actual</option><option value="unmarked">No Status</option><option value="present">Present</option><option value="absent">Absent</option><option value="excused">Excused</option><option value="afk">AFK</option></select></div><div class="att-column-head"><span>Member</span><span>Party</span><span>Discord</span><span>Pre</span><span>Actual</span><span></span></div><div id="attendanceMemberGroups"></div>`;
    document.getElementById('attPreFilter').value=filters.pre;
    document.getElementById('attActualFilter').value=filters.actual;
    renderMemberGroups();
    wireEventPanel();
  }
  function renderShell(){
    if(!attendanceActive)return;
    const wrap=document.getElementById('teamsWrap');
    if(!wrap)return;
    wrap.querySelector('#attCreateDate')?._flatpickr?.destroy();
    wrap.innerHTML=`<div class="attendance-page" id="attendancePage">
      <div class="att-page-head"><div><span aria-hidden="true">📋</span><div><h1>Attendance</h1><p>Choose an event, then mark each member's actual attendance.</p></div></div></div>
      <div class="att-picker-card card">
        <div class="att-picker-row"><label class="att-grow" for="attEventSelect"><span>Attendance History</span><select id="attEventSelect" class="form-select"><option value="">Select event…</option>${events.map(e=>`<option value="${esc(e.id)}" ${selectedEvent&&String(e.id)===String(selectedEvent.id)?'selected':''}>${esc(formatEventDate(e.event_date))} · ${esc(eventTitle(e))}${e.status==='cancelled'?' · CANCELLED':e.status==='closed'?' · CLOSED':''}</option>`).join('')}</select></label></div>
        <div class="att-create-row" hidden><label><span>Event Type</span><select id="attCreateType" class="form-select">${EVENT_ORDER.map(t=>`<option value="${t}">${esc(EVENT_META[t].label)}</option>`).join('')}</select></label><label><span>Date</span><input id="attCreateDate" type="text" value="${latestScheduledDate('guild_league_tuesday')}" class="form-control"></label><button class="btn primary btn-primary" id="attOpenCreateBtn" type="button">Open / Create</button></div>
      </div><div id="attendanceEventPanel"></div>
    </div>`;
    wirePicker();renderEventPanel();updateHeader();
  }

  function wirePicker(){const select=document.getElementById('attEventSelect');select.addEventListener('change',()=>{if(select.value)loadEvent(select.value);});document.querySelectorAll('[data-att-quick]').forEach(b=>b.addEventListener('click',()=>openOrCreateEvent(b.dataset.attQuick,b.dataset.attDate)));const type=document.getElementById('attCreateType'),date=document.getElementById('attCreateDate');const picker=window.flatpickr?window.flatpickr(date,{dateFormat:'Y-m-d',altInput:true,altFormat:'F j, Y',disableMobile:true}):null;type.addEventListener('change',()=>{const value=latestScheduledDate(type.value);if(picker)picker.setDate(value,false);else date.value=value;});document.getElementById('attOpenCreateBtn').addEventListener('click',()=>openOrCreateEvent(type.value,date.value));}
  function wireEventPanel(){const s=document.getElementById('attSearch');if(s)s.addEventListener('input',()=>{filters.search=s.value;renderMemberGroups();});const p=document.getElementById('attPreFilter');if(p)p.addEventListener('change',()=>{filters.pre=p.value;renderMemberGroups();});const a=document.getElementById('attActualFilter');if(a)a.addEventListener('change',()=>{filters.actual=a.value;renderMemberGroups();});const copy=document.getElementById('attCopyNoResponseBtn');if(copy)copy.addEventListener('click',()=>copyNoResponseNames(copy));const r=document.getElementById('attRefreshMembersBtn');if(r)r.addEventListener('click',refreshMembers);const f=document.getElementById('attFinishBtn');if(f)f.addEventListener('click',finishAttendance);const c=document.getElementById('attCancelBtn');if(c)c.addEventListener('click',cancelEvent);const o=document.getElementById('attReopenBtn');if(o)o.addEventListener('click',reopenAttendance);}
  async function saveRecordField(eventId,member,field,value){
    const fields=field==='actual_status'?{[field]:value,actual_source:'manual'}:{[field]:value};
    const update=()=>supabaseClient.from('attendance_records').update(fields).eq('event_id',eventId).eq('member_id',member.memberId).select('*').maybeSingle();
    let result=await update();
    if(result.error)throw result.error;
    if(!result.data){
      result=await supabaseClient.from('attendance_records').insert({event_id:eventId,member_id:member.memberId,member_name:member.name,...fields}).select('*').single();
      // Discord or another auditor may have created the row since the update.
      if(result.error?.code==='23505')result=await update();
    }
    if(result.error)throw result.error;
    if(!result.data)throw new Error('Attendance changed or access was denied. Refresh and try again.');
    if(selectedEvent?.id!==eventId)return;
    records.set(member.memberId,{...result.data,pre_status:normalizePre(result.data.pre_status),actual_status:normalizeActual(result.data.actual_status)});
    renderEventPanel();
  }
  async function saveActual(id,status){
    if(!selectedEvent||!canEdit()||isReadOnly(selectedEvent))return;
    const member=membersForEvent().find(r=>r.memberId===id);if(!member)return;
    try{await saveRecordField(selectedEvent.id,member,'actual_status',member.actual_status===status?null:status);}
    catch(error){toast('Attendance save failed',error.message,'err');}
  }
  async function saveNote(id){
    if(!selectedEvent||!canEdit())return;
    const member=membersForEvent().find(r=>r.memberId===id);if(!member)return;
    if(!window.Swal){toast('Note unavailable','SweetAlert2 did not load. Refresh the page and try again.','err');return;}
    const result=await window.Swal.fire({title:'Attendance note',text:member.name,input:'textarea',inputValue:member.note||'',inputAttributes:{maxlength:'500'},showCancelButton:true,confirmButtonText:'Save Note',cancelButtonText:'Cancel',reverseButtons:true,focusCancel:true,confirmButtonColor:'var(--bs-primary)',cancelButtonColor:'var(--bs-border-color)',background:'var(--bs-secondary-bg)',color:'var(--bs-body-color)'});
    if(!result.isConfirmed)return;
    try{await saveRecordField(selectedEvent.id,member,'note',String(result.value||'').trim().slice(0,500));}
    catch(error){toast('Note save failed',error.message,'err');}
  }
  async function refreshMembers(){
    if(!selectedEvent||!canEdit()||isReadOnly(selectedEvent))return;
    const button=document.getElementById('attRefreshMembersBtn');
    if(button)button.disabled=true;
    try{
      const latest=await supabaseClient.from('planner_state').select('state').eq('id',1).single();
      if(latest.error)throw latest.error;
      const latestState=latest.data&&latest.data.state?latest.data.state:state;
      const snap={...lineupSnapshot(selectedEvent.event_type,latestState),membersRefreshed:true};
      const updated=await supabaseClient.from('attendance_events').update({lineup_snapshot:snap}).eq('id',selectedEvent.id).select('lineup_snapshot').single();
      if(updated.error)throw updated.error;
      selectedEvent.lineup_snapshot=updated.data.lineup_snapshot;
      const cached=events.find(e=>String(e.id)===String(selectedEvent.id));
      if(cached)cached.lineup_snapshot=selectedEvent.lineup_snapshot;
      await fetchRecords(selectedEvent.id);
      toast('Members refreshed','Attendance now uses the latest active roster and party list.');
    }catch(e){
      toast('Refresh members failed',String(e.message||e),'err');
    }finally{
      renderShell();
    }
  }
  let finishingAttendance=false;
  async function attendanceDiscordRequest(path,payload){
    const session=await supabaseClient.auth.getSession();
    if(session.error||!session.data?.session?.access_token)throw new Error('Sign in again before updating Discord.');
    const response=await fetch('https://titania-attendance.dashstrike.workers.dev/'+path,{
      method:'POST',headers:{Authorization:'Bearer '+session.data.session.access_token,'Content-Type':'application/json'},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(25000)
    });
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||'Could not update Discord.');
    return result;
  }
  function publishNextAttendance(closedEventId){return attendanceDiscordRequest('attendance-next',{closedEventId});}
  window.TitaniaSyncAttendanceEvent=(eventId,action)=>attendanceDiscordRequest('attendance-event-sync',{eventId,action});

  async function cancelEvent(){
    if(!selectedEvent||!canEdit()||isReadOnly(selectedEvent)||finishingAttendance)return;
    if(!window.Swal){toast('Cancel unavailable','SweetAlert2 did not load. Refresh the page and try again.','err');return;}
    const event=selectedEvent;
    const confirmation=await window.Swal.fire({title:'Cancel this event?',text:'The event and responses stay in Attendance History. RSVPs close and the Discord post is marked Cancelled. Use Create Attendance to add the next event if needed.',icon:'warning',showCancelButton:true,confirmButtonText:'Cancel Event',cancelButtonText:'Keep Event',reverseButtons:true,focusCancel:true,background:'var(--bs-secondary-bg)',color:'var(--bs-body-color)'});
    if(!confirmation.isConfirmed||finishingAttendance||isReadOnly(event))return;
    finishingAttendance=true;
    try{
      const result=await supabaseClient.from('attendance_events').update({status:'cancelled',closed_at:new Date().toISOString()}).eq('id',event.id).in('status',['open','upcoming']).select('id').single();
      if(result.error)throw result.error;
      event.status='cancelled';
      renderShell();
      try{
        await window.TitaniaSyncAttendanceEvent(event.id,'cancel');
        toast('Event cancelled','Use Create Attendance to add the next event if needed.');
      }catch(error){toast('Event cancelled; Discord post needs attention','Check Discord and remove any stale RSVP post manually.','warn');}
    }catch(error){toast('Cancellation failed',String(error.message||error),'err');}
    finally{finishingAttendance=false;}
  }

  async function finishAttendance(){
    if(!selectedEvent||!canEdit()||isReadOnly(selectedEvent)||finishingAttendance)return;
    if(!window.Swal){toast('Finish unavailable','SweetAlert2 did not load. Refresh the page and try again.','err');return;}
    const event=selectedEvent;
    const confirmation=await window.Swal.fire({title:'Finish attendance?',text:'Close this attendance record and publish the next pre-attendance in Discord. Members with no status will stay unmarked.',icon:'warning',showCancelButton:true,confirmButtonText:'Finish Attendance',cancelButtonText:'Cancel',reverseButtons:true,focusCancel:true,confirmButtonColor:'var(--bs-primary)',cancelButtonColor:'var(--bs-border-color)',background:'var(--bs-secondary-bg)',color:'var(--bs-body-color)'});
    if(!confirmation.isConfirmed||finishingAttendance||isReadOnly(event))return;
    const button=document.getElementById('attFinishBtn');
    finishingAttendance=true;
    if(button)button.disabled=true;
    try{
      const close=await supabaseClient.from('attendance_events').update({status:'closed',closed_at:new Date().toISOString()}).eq('id',event.id).in('status',['open','upcoming']).select('id').single();
      if(close.error)throw close.error;
      event.status='closed';
      try{
        const posted=await publishNextAttendance(event.id);
        const date=posted.eventDate.split('-').reverse().join('/');
        toast('Attendance finished',`${posted.alreadyPosted?'Next pre-attendance is already in Discord':'Next pre-attendance published in Discord'}: ${EVENT_META[posted.eventType].label} — ${date}.`);
      }catch(error){
        toast('Attendance closed; Discord post needs attention',String(error.message||error)+' Check Discord first, then use /attendance post if needed.','warn');
      }
      if(selectedEvent?.id===event.id)await fetchRecords(event.id);
      await fetchEvents();renderShell();
    }catch(error){toast('Finish attendance failed',String(error.message||error),'err');}
    finally{finishingAttendance=false;if(button)button.disabled=false;}
  }
  async function reopenAttendance(){
    if(!selectedEvent||!canEdit()||selectedEvent.status!=='closed')return;
    if(!window.Swal){toast('Reopen unavailable','SweetAlert2 did not load. Refresh the page and try again.','err');return;}
    const confirmation=await window.Swal.fire({title:'Reopen attendance?',text:'This event will be open for attendance edits again.',icon:'question',showCancelButton:true,confirmButtonText:'Reopen Attendance',cancelButtonText:'Cancel',reverseButtons:true,focusCancel:true,confirmButtonColor:'var(--bs-primary)',cancelButtonColor:'var(--bs-border-color)',background:'var(--bs-secondary-bg)',color:'var(--bs-body-color)'});
    if(!confirmation.isConfirmed)return;
    const r=await supabaseClient.from('attendance_events').update({status:'open',closed_at:null}).eq('id',selectedEvent.id).eq('status','closed').select('id').single();
    if(r.error){toast('Reopen failed',r.error.message,'err');return;}
    selectedEvent.status='open';renderShell();
  }
  function updateHeader(){const stats=document.getElementById('statsRow');if(!stats)return;const rows=selectedEvent?membersForEvent():[],c=counts(rows);stats.innerHTML=statChip(rows.length,'Members')+statChip(c.going,'Pre Going')+statChip(c.present,'Present')+statChip(c.absent,'Absent',c.absent>0);}
  function showAttendance(){currentEvent='attendance';attendanceActive=true;document.body.classList.add('attendance-view');document.body.dataset.event='attendance';const body=document.getElementById('bodyWrap');if(body){body.classList.add('dashboard-mode');body.dataset.event='attendance';}const hint=document.getElementById('hintBar');if(hint)hint.hidden=true;const action=document.getElementById('eventActionRow');if(action)action.hidden=true;const auto=document.getElementById('autoFillBtn');if(auto)auto.hidden=true;document.querySelectorAll('.event-tab').forEach(t=>t.classList.toggle('active',t.dataset.event==='attendance'));renderShell();if(!events.length&&!loading){loading=true;fetchEvents().then(()=>{const today=dateInputValue(new Date());selectedEvent=events.find(e=>e.event_date<=today)||events[0]||null;return selectedEvent?fetchRecords(selectedEvent.id):null;}).catch(e=>toast('Attendance load failed',String(e.message||e),'err')).finally(()=>{loading=false;renderShell();});}}
  function leaveAttendance(){if(!attendanceActive)return;document.getElementById('attCreateDate')?._flatpickr?.destroy();attendanceActive=false;document.body.classList.remove('attendance-view');const hint=document.getElementById('hintBar');if(hint)hint.hidden=false;const body=document.getElementById('bodyWrap');if(body)body.classList.remove('dashboard-mode');}
  function injectTab(){const tabs=document.getElementById('eventTabs');if(!tabs||tabs.querySelector('[data-event="attendance"]'))return;const b=document.createElement('button');b.className='event-tab att-tab';b.dataset.event='attendance';b.type='button';b.innerHTML='📋 Attendance';const p=tabs.querySelector('[data-event="polarity_zone"]');p?tabs.insertBefore(b,p):tabs.appendChild(b);}
  function wireGlobal(){document.addEventListener('click',e=>{const tab=e.target.closest('.event-tab');if(tab&&tab.dataset.event==='attendance'){e.preventDefault();e.stopImmediatePropagation();showAttendance();return;}if(tab&&attendanceActive&&tab.dataset.event!=='attendance')leaveAttendance();},true);document.addEventListener('click',e=>{if(!attendanceActive)return;const a=e.target.closest('[data-att-actual]');if(a){e.preventDefault();saveActual(String(a.dataset.memberId),String(a.dataset.attActual));return;}const n=e.target.closest('[data-att-note]');if(n){e.preventDefault();saveNote(String(n.dataset.attNote));}});}
  function boot(){let tries=0;const timer=setInterval(()=>{tries++;if(appReady()){clearInterval(timer);injectTab();wireGlobal();window.TitaniaShowAttendance=showAttendance;if(currentEvent==='attendance')showAttendance();}else if(tries>120)clearInterval(timer);},100);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
