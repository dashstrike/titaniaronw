/* Dashboard attendance: read-only charts using the existing signed-in client. */
(function TitaniaDashboardAttendance(){
  'use strict';
  if(!(document.documentElement.dataset.titaniaPage==='index'))return;

  const EVENT_LABELS={guild_league_tuesday:'GL Tue',guild_league_thursday:'GL Thu',siege:'Siege'};
  const MODES={
    actual:[['present','Present'],['absent','Absent'],['excused','Excused'],['afk','AFK']],
    pre:[['going','Going'],['not_going','Not going'],['no_response','No response']],
    voice:[['main','Main'],['sub','Sub']]
  };
  const PAGE_SIZE=5;
  let mode='actual';
  let page=1;
  let totalEvents=0;
  let pending=null;

  function esc(value){return String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function userId(){return typeof currentAuthUser!=='undefined'&&currentAuthUser?currentAuthUser.id:'';}
  function canRead(){return userId()&&typeof currentProfile!=='undefined'&&currentProfile&&currentProfile.approved&&typeof supabaseClient!=='undefined'&&supabaseClient;}
  function dateLabel(value){const d=new Date(String(value)+'T12:00:00');return Number.isNaN(d.getTime())?String(value):d.toLocaleDateString(undefined,{day:'numeric',month:'short'});}

  function summarize(events,records,snapshots=[]){
    const voiceByEvent=new Map(snapshots.map(snapshot=>[String(snapshot.event_id),snapshot]));
    const grouped=new Map(events.map(event=>[String(event.id),new Map()]));
    records.forEach(row=>{
      const group=grouped.get(String(row.event_id));
      if(group&&row.member_id)group.set(String(row.member_id),row);
    });
    return events.map(event=>{
      const snapshot=event.lineup_snapshot||{};
      const hasRoster=Array.isArray(snapshot.roster);
      const members=new Map();
      // Use the saved event roster, never today's roster, for historical totals.
      if(hasRoster)snapshot.roster.forEach(member=>{
        if(!member)return;
        const id=String(member.memberId||member.id||member.name||'');
        if(id)members.set(id,{});
      });
      grouped.get(String(event.id)).forEach((row,id)=>{
        // Refresh Members deliberately removes old members from this event.
        if(!hasRoster||!snapshot.membersRefreshed||members.has(id))members.set(id,row);
      });
      const actual={present:0,absent:0,excused:0,afk:0};
      const pre={going:0,not_going:0,no_response:0};
      members.forEach(row=>{
        const a=Object.hasOwn(actual,row.actual_status)?row.actual_status:null;
        const p=Object.hasOwn(pre,row.pre_status)?row.pre_status:'no_response';
        if(a)actual[a]++;
        pre[p]++;
      });
      const voiceSnapshot=voiceByEvent.get(String(event.id));
      const captured=Array.isArray(voiceSnapshot?.members)?voiceSnapshot.members:[];
      const voice={main:captured.filter(member=>member.channel===voiceSnapshot?.channels?.main).length,sub:voiceSnapshot?.channels?.sub?captured.filter(member=>member.channel===voiceSnapshot.channels.sub).length:0};
      return {id:event.id,label:EVENT_LABELS[event.event_type]||'Event',date:event.event_date,status:event.status,total:members.size,actual,pre,voice,voiceCapturedAt:voiceSnapshot?.captured_at||null,hasRoster};
    });
  }

  async function fetchData(requestedPage){
    const client=supabaseClient;
    const from=(requestedPage-1)*PAGE_SIZE;
    // Include unfinished events: some already contain actual attendance marks.
    const result=await client.from('attendance_events')
      .select('id,event_type,event_date,status,lineup_snapshot',{count:'exact'})
      .in('event_type',Object.keys(EVENT_LABELS)).neq('status','cancelled')
      .order('event_date',{ascending:false}).order('id',{ascending:false}).range(from,from+PAGE_SIZE-1);
    if(result.error)throw result.error;
    totalEvents=typeof result.count==='number'?result.count:0;
    const events=result.data||[];
    if(!events.length)return [];
    const records=[];
    let offset=0;
    // A history chart can exceed Supabase's default response row limit.
    while(true){
      const page=await client.from('attendance_records')
        .select('event_id,member_id,pre_status,actual_status',{count:'exact'})
        .in('event_id',events.map(event=>event.id))
        .order('id',{ascending:true}).range(offset,offset+499);
      if(page.error)throw page.error;
      const rows=page.data||[];
      records.push(...rows);
      offset+=rows.length;
      if(typeof page.count==='number'){
        if(offset>=page.count)break;
        if(!rows.length)throw new Error('Attendance records were incomplete. Please refresh.');
      }else if(rows.length<500)break;
    }
    const snapshots=await client.from('attendance_voice_snapshots').select('event_id,captured_at,channels,members').in('event_id',events.map(event=>event.id));
    if(snapshots.error)throw snapshots.error;
    return summarize(events,records,snapshots.data||[]);
  }

  function renderChart(panel,events){
    const content=panel.querySelector('.dash-att-content');
    if(!events.length){
      content.innerHTML='<p class="dash-att-message" role="status">No attendance events yet. Create an event in the Attendance tab to see it here.</p>';
      return;
    }
    const meta=MODES[mode];
    const primary=meta[0][0];
    const segmentClass=key=>key==='main'?'voice-main':key;
    const legend=meta.map(([key,label])=>`<span><i class="dash-att-dot ${segmentClass(key)}" aria-hidden="true"></i>${label}</span>`).join('');
    const bars=events.map(event=>{
      const counts=event[mode];
      const markedTotal=Object.values(counts).reduce((sum,value)=>sum+value,0);
      const pct=markedTotal?Math.round(counts[primary]/markedTotal*100):null;
      const detail=mode==='voice'?`${event.label} ${event.date}. ${event.voiceCapturedAt?'Captured '+event.voiceCapturedAt+'.':'No Discord voice snapshot.'} Main: ${counts.main}, Sub: ${counts.sub}.`:`${event.label} ${event.date}. ${meta.map(([key,label])=>`${label}: ${counts[key]}`).join(', ')}. ${markedTotal} marked of ${event.total} event members. ${event.status==='closed'?'Closed.':'Not final.'}`;
      return `<div class="dash-att-column">
        <strong>${mode==='voice'?(event.voiceCapturedAt?markedTotal:'\u2014'):(pct===null?'\u2014':pct+'%')}</strong>
        <div class="dash-att-bar" role="group" aria-label="${esc(detail)}">
          ${meta.filter(([key])=>counts[key]>0).map(([key,label])=>`<span class="${segmentClass(key)}" style="height:${counts[key]/markedTotal*100}%" tabindex="0" role="img" aria-label="${esc(event.label+' '+event.date+'. '+label+': '+counts[key])}" data-event="${esc(event.label+' '+event.date)}" data-label="${esc(label)}" data-count="${counts[key]}"></span>`).join('')}
        </div>
        <b>${esc(dateLabel(event.date))}</b><span>${esc(event.label)}</span>
        <small>${mode==='voice'?(event.voiceCapturedAt?`${counts.main} Main${event.label==='Siege'?'':` · ${counts.sub} Sub`}`:'No snapshot'):`${counts[primary]}/${mode==='actual'?markedTotal:event.total} ${mode==='actual'?'present':'going'}`}</small>
        <small class="dash-att-state">${event.status==='closed'?'Closed':'Not final'}</small>
      </div>`;
    }).join('');
    const totalPages=Math.max(1,Math.ceil(totalEvents/PAGE_SIZE));
    content.innerHTML=`<div class="dash-att-legend">${legend}</div>
      <div class="dash-att-scroll" tabindex="0" role="region" aria-label="Attendance chart; scroll horizontally on small screens">
        <div class="dash-att-chart">${bars}</div>
      </div>
      <div class="dash-att-footer"><p class="dash-att-note">${mode==='voice'?'Discord voice shows only each event’s latest capture. GL bars split Main and Sub; Siege uses one bar.':`Percentages use that event's saved data, not today's roster. ${mode==='actual'?'Members with no actual status are excluded.':'No response is separate from Not going.'} Unfinished events are marked Not final.${events.some(event=>!event.hasRoster)?' Events without a saved roster use recorded members only.':''}`}</p><div class="dash-att-pagination"><button class="btn btn-outline-secondary btn-sm" type="button" data-att-page="prev" ${page<=1?'disabled':''}>Previous</button><span>Page ${page} of ${totalPages}</span><button class="btn btn-outline-secondary btn-sm" type="button" data-att-page="next" ${page>=totalPages?'disabled':''}>Next</button></div></div>`;
    const tooltip=document.createElement('div');tooltip.className='dash-att-tooltip';tooltip.setAttribute('role','tooltip');tooltip.hidden=true;content.append(tooltip);
    const hideTooltip=()=>{tooltip.hidden=true;};
    const showTooltip=(segment,x,y)=>{
      tooltip.innerHTML=`<strong>${esc(segment.dataset.event)}</strong><span><i class="dash-att-dot ${segment.className}" aria-hidden="true"></i>${esc(segment.dataset.label)}: ${segment.dataset.count}</span>`;
      tooltip.hidden=false;
      const bounds=tooltip.getBoundingClientRect();
      tooltip.style.left=Math.max(8,Math.min(x+12,window.innerWidth-bounds.width-8))+'px';
      tooltip.style.top=Math.max(8,Math.min(y-bounds.height-12>=8?y-bounds.height-12:y+12,window.innerHeight-bounds.height-8))+'px';
    };
    content.onpointermove=event=>{const segment=event.target.closest('.dash-att-bar > span[data-count]');if(segment)showTooltip(segment,event.clientX,event.clientY);else hideTooltip();};
    content.onpointerleave=hideTooltip;
    content.onfocusin=event=>{const segment=event.target.closest('.dash-att-bar > span[data-count]');if(!segment)return;const bounds=segment.getBoundingClientRect();showTooltip(segment,bounds.left+bounds.width/2,bounds.top);};
    content.onfocusout=hideTooltip;
    content.querySelector('.dash-att-scroll').addEventListener('scroll',hideTooltip);
    content.querySelector('[data-att-page="prev"]')?.addEventListener('click',()=>{if(page>1){page--;load(panel);}});
    content.querySelector('[data-att-page="next"]')?.addEventListener('click',()=>{if(page<totalPages){page++;load(panel);}});
  }

  async function load(panel){
    const id=userId();
    if(!canRead())return;
    const button=panel.querySelector('[data-dash-att-refresh]');
    const select=panel.querySelector('select');
    const content=panel.querySelector('.dash-att-content');
    button.disabled=true;
    select.disabled=true;
    content.setAttribute('aria-busy','true');
    content.innerHTML='<p class="dash-att-message" role="status">Loading attendance...</p>';
    try{
      if(!pending||pending.user!==id||pending.page!==page){
        const request={user:id,page,promise:fetchData(page)};
        pending=request;
        request.promise.finally(()=>{if(pending===request)pending=null;}).catch(()=>{});
      }
      const events=await pending.promise;
      if(!panel.isConnected||userId()!==id||!canRead())return;
      renderChart(panel,events);
      panel.querySelector('select').onchange=event=>{mode=event.target.value;renderChart(panel,events);};
    }catch(error){
      if(panel.isConnected&&userId()===id){
        content.innerHTML='<p class="dash-att-message" role="alert">Could not load attendance. Select Refresh to try again.</p>';
        console.warn('Dashboard attendance load failed',error);
      }
    }finally{
      button.disabled=false;
      select.disabled=false;
      content.removeAttribute('aria-busy');
    }
  }

  // Match the attendance card without rebuilding chart nodes or their listeners.
  function addCardHeader(card,icon,title,subtitle,templateHeader=false){
    if(!card||card.querySelector('.dash-card-head'))return false;
    const header=document.createElement('header');
    header.className=`dash-card-head${templateHeader?' card-header border-bottom':''}`;
    header.innerHTML=`<h2><i class="fa-solid ${icon} mr-2" aria-hidden="true"></i>${esc(title)}</h2><p>${esc(subtitle)}</p>`;
    card.prepend(header);
    card.classList.add('dash-headed-card');
    if(templateHeader)card.classList.add('dash-template-card');
    return true;
  }

  function styleDashboardCards(wrap){
    const panels=[
      ['.dash-class-bars','fa-users','Active Members by Class',`${wrap.querySelectorAll('.dash-class-bars .dash-bar-row').length} classes - count, share and average GR`],
      ['.dash-class-pie-panel','fa-chart-pie','Class Distribution','Hover a slice for class %'],
      ['.dash-gr-class-chart-panel','fa-chart-column','Average GR by Class','Hover a bar for class details'],
      ['.dash-gr-spread-panel','fa-chart-simple','Gear Rating Spread','Active members by rating range'],
      ['.dash-gr-rank-col:first-child .dash-panel','fa-trophy','Top 5 Active Members','Ranked by Gear Rating - highest first'],
      ['.dash-gr-rank-col:last-child .dash-panel','fa-arrow-trend-down','Lowest 5 Active Members','Ranked by Gear Rating - lowest first']
    ];
    panels.forEach(([selector,icon,title,subtitle])=>{
      const card=wrap.querySelector(selector);
      if(!addCardHeader(card,icon,title,subtitle,true))return;
      card.querySelectorAll('.dash-class-pie-title,.dash-class-pie-note,.dash-gr-class-chart-title,.dash-gr-class-chart-note').forEach(el=>el.remove());
      // The ranking title used to sit outside its panel.
      const previous=card.previousElementSibling;
      if(previous&&previous.matches('.section-head'))previous.remove();
    });
    // Each chart now owns its header; keep the main Guild Dashboard heading.
    wrap.querySelectorAll('.dash-class-analytics-grid,.dash-gr-analytics-grid').forEach(grid=>{
      const previous=grid.previousElementSibling;
      if(previous&&previous.matches('.section-head'))previous.remove();
    });
  }

  function mount(){
    if(document.body.dataset.event!=='dashboard')return;
    const wrap=document.getElementById('teamsWrap');
    if(!wrap)return;
    styleDashboardCards(wrap);
    if(!canRead()||wrap.querySelector('#dashAttendance'))return;
    const panel=document.createElement('section');
    panel.id='dashAttendance';
    panel.className='dash-panel dash-attendance dash-template-card card';
    panel.setAttribute('aria-labelledby','dashAttendanceTitle');
    panel.innerHTML=`<div class="dash-att-head card-header border-bottom">
      <div><h2 id="dashAttendanceTitle"><i class="fa-solid fa-chart-column mr-2" aria-hidden="true"></i>Attendance Overview</h2><p>5 events per page \u00b7 newest first \u00b7 Guild League &amp; Siege</p></div>
      <div class="dash-att-controls"><select class="edit-input form-select" aria-label="Attendance chart view"><option value="actual">Actual attendance</option><option value="pre">Pre-attendance</option><option value="voice">Discord voice</option></select><button class="btn small btn-outline-secondary btn-sm" type="button" data-dash-att-refresh title="Refresh" data-titania-tooltip="Refresh" aria-label="Refresh"><i class="fa-solid fa-rotate" aria-hidden="true"></i></button></div>
    </div><div class="dash-att-content"></div>`;
    panel.querySelector('select').value=mode;
    panel.querySelector('[data-dash-att-refresh]').addEventListener('click',()=>load(panel));
    wrap.appendChild(panel);
    load(panel);
  }

  function boot(){
    const wrap=document.getElementById('teamsWrap');
    if(!wrap)return;
    // Reuse one observer for card headers and attendance after dashboard redraws.
    new MutationObserver(mount).observe(wrap,{childList:true});
    mount();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});
  else boot();
})();
