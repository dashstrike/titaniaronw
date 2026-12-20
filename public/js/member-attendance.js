/* A member's attendance history. Uses the approved page session; reads only. */
window.TitaniaMemberAttendance = function(client, memberId, viewerId){
  'use strict';
  const panel=document.getElementById('memberAttendance');
  if(!panel)return;
  const content=document.getElementById('memberAttendanceContent');
  const select=document.getElementById('memberAttendanceMode');
  const refresh=document.getElementById('memberAttendanceRefresh');
  const labels={guild_league_tuesday:'GL Tue',guild_league_thursday:'GL Thu',siege:'Siege'};
  const actual={present:['Present','fa-solid fa-circle-check'],absent:['Absent','fa-solid fa-circle-xmark'],excused:['Excused','fa-solid fa-circle-info'],afk:['AFK','fa-solid fa-circle-exclamation']};
  const pre={going:['Going','fa-regular fa-circle-check'],not_going:['Not going','fa-regular fa-circle-xmark'],no_response:['No response','fa-regular fa-circle-question']};
  const other={not_listed:['Not listed','fa-solid fa-minus'],unknown:['No record','fa-solid fa-minus']};
  let events=[];
  let voiceSnapshots=new Map();
  let loading=false;
  const esc=value=>String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=value=>new Date(value+'T12:00:00').toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});

  function prepare(rows,records){
    const byEvent=new Map(records.map(row=>[String(row.event_id),row]));
    return rows.map(event=>{
      const record=byEvent.get(String(event.id));
      const snapshot=event.lineup_snapshot||{};
      const hasRoster=Array.isArray(snapshot.roster);
      const listed=hasRoster&&snapshot.roster.some(member=>member&&String(member.memberId||member.id||member.name||'')===memberId);
      // A refreshed snapshot is authoritative; ignore records for removed members.
      const eligible=listed||Boolean(record&&(!hasRoster||!snapshot.membersRefreshed));
      const missing=hasRoster?'not_listed':'unknown';
      return {...event,
        actual:eligible?(record&&Object.hasOwn(actual,record.actual_status)?record.actual_status:'unknown'):missing,
        pre:eligible?(record&&Object.hasOwn(pre,record.pre_status)?record.pre_status:'no_response'):missing,
        eligible
      };
    });
  }

  function render(){
    if(!events.length){
      content.innerHTML='<p class="muted" role="status">No Guild League or Siege events have been recorded yet.</p>';
      return;
    }
    const mode=select.value==='pre'?'pre':'actual';
    const meta=mode==='actual'?actual:pre;
    const countedEvents=events.filter(event=>event.status!=='cancelled');
    const counts=Object.fromEntries(Object.keys(meta).map(key=>[key,countedEvents.filter(event=>event[mode]===key).length]));
    const eligible=countedEvents.filter(event=>event.eligible&&(mode!=='actual'||Object.hasOwn(actual,event.actual))).length;
    const positive=mode==='actual'?counts.present:counts.going;
    const rate=eligible?Math.round(positive/eligible*100):null;
    const pct=rate===null?'N/A':rate+'%';
    const rateTone=rate===null?'neutral':rate>=80?'high':rate>=50?'medium':'low';
    const legend=Object.entries(meta).map(([key,[label,icon]])=>`<span><i class="att-key ${key} ${icon}" aria-hidden="true"></i><span>${label}</span></span>`).join('');
    const bars=events.map(event=>{
      const key=event[mode];
      const [status,icon]=meta[key]||other[key];
      const final=event.status==='cancelled'?'Cancelled':event.status==='closed'?'Closed':'Not final';
      const voice=voiceSnapshots.get(String(event.id));
      const inVoice=voice&&Array.isArray(voice.members)&&voice.members.some(member=>String(member.member_id)===memberId);
      const voiceLabel=!voice?'No Discord voice snapshot':inVoice?'In Discord voice':'Not in Discord voice';
      const voiceIcon=!voice?'<i class="att-event-discord-unknown fa-regular fa-circle-question" aria-hidden="true"></i>':inVoice?'<i class="att-event-discord fa-brands fa-discord" aria-hidden="true"></i>':'<i class="att-event-discord-absent fa-solid fa-ban" aria-hidden="true"></i>';
      const detail=`${labels[event.event_type]} ${event.event_date}: ${status}. ${final}. ${voiceLabel}.`;
      return `<div class="att-event ${key}" role="listitem" tabindex="0" aria-label="${esc(detail)}" data-event="${esc(labels[event.event_type]+' '+event.event_date)}">
        <div class="att-event-top"><b>${esc(date(event.event_date))}</b><span>${esc(labels[event.event_type])}${event.status==='cancelled'?' · Cancelled':''}</span></div>
        <div class="att-event-result"><i class="att-event-icon ${key} ${icon}" aria-hidden="true"></i><strong>${esc(status)}</strong></div>
        <small class="att-event-final" aria-label="${voiceLabel}"><span title="${voiceLabel}">${voiceIcon}</span></small>
      </div>`;
    }).join('');
    content.innerHTML=`<div class="att-summary"><strong class="att-rate ${rateTone}">${pct}</strong><span class="att-rate-label">${positive}/${eligible} eligible events ${mode==='actual'?'marked present':'marked going'}</span><div class="att-legend">${legend}</div></div>
      <div class="att-scroll" tabindex="0" role="region" aria-label="Member attendance timeline; scroll horizontally on small screens"><div class="att-event-chart" role="list">${bars}</div></div>
      <p class="att-note">Each tile is one event, with colour showing this member's status. ${mode==='actual'?'Events with no actual status are excluded.':'No response is not Not going.'} Cancelled, Not listed, and No record events are excluded from the percentage. Results for unfinished events are provisional.</p>`;
    const tooltip=document.createElement('div');tooltip.className='member-chart-tooltip';tooltip.setAttribute('role','tooltip');tooltip.hidden=true;content.append(tooltip);
    const hide=()=>{tooltip.hidden=true;};
    const show=(bar,x,y)=>{
      tooltip.innerHTML=`<strong>${esc(bar.dataset.event)}</strong>`;
      tooltip.hidden=false;
      const bounds=tooltip.getBoundingClientRect();
      tooltip.style.left=Math.max(8,Math.min(x+12,window.innerWidth-bounds.width-8))+'px';
      tooltip.style.top=Math.max(8,Math.min(y-bounds.height-12>=8?y-bounds.height-12:y+12,window.innerHeight-bounds.height-8))+'px';
    };
    content.onpointermove=event=>{if(event.target.closest('.att-event-final')){hide();return;}const bar=event.target.closest('.att-event[data-event]');if(bar)show(bar,event.clientX,event.clientY);else hide();};
    content.onpointerleave=hide;
    content.onfocusin=event=>{if(event.target.closest('.att-event-final')){hide();return;}const bar=event.target.closest('.att-event[data-event]');if(!bar)return;const rect=bar.getBoundingClientRect();show(bar,rect.left+rect.width/2,rect.top);};
    content.onfocusout=hide;
    content.querySelector('.att-scroll').addEventListener('scroll',hide);
  }

  async function checkViewer(){
    const user=await client.auth.getUser();
    if(user.error||!user.data?.user||user.data.user.id!==viewerId)throw new Error('Sign in to Titania again to view attendance.');
  }

  async function load(){
    if(loading)return;
    loading=true;
    refresh.disabled=true;
    select.disabled=true;
    content.setAttribute('aria-busy','true');
    content.innerHTML='<p class="muted" role="status">Loading attendance...</p>';
    try{
      await checkViewer();
      const rows=[];
      for(let offset=0;;offset+=100){
        const result=await client.from('attendance_events').select('id,event_type,event_date,status,lineup_snapshot')
          .in('event_type',Object.keys(labels)).order('event_date',{ascending:false}).order('id',{ascending:false}).range(offset,offset+99);
        if(result.error)throw result.error;
        rows.push(...(result.data||[]));
        if((result.data||[]).length<100)break;
      }
      let records=[];
      voiceSnapshots=new Map();
      for(let offset=0;offset<rows.length;offset+=100){
        const ids=rows.slice(offset,offset+100).map(event=>event.id);
        const [response,snapshots]=await Promise.all([
          client.from('attendance_records').select('event_id,member_id,pre_status,actual_status').eq('member_id',memberId).in('event_id',ids),
          client.from('attendance_voice_snapshots').select('event_id,members').in('event_id',ids)
        ]);
        if(response.error)throw response.error;
        if(snapshots.error)throw snapshots.error;
        records.push(...(response.data||[]));
        for(const snapshot of snapshots.data||[])voiceSnapshots.set(String(snapshot.event_id),snapshot);
      }
      // Do not show a delayed response after the signed-in user has changed.
      await checkViewer();
      events=prepare(rows,records);
      render();
    }catch(error){
      events=[];
      content.innerHTML='<p class="muted" role="alert">Could not load attendance. Check your sign-in and select Refresh to try again.</p>';
      console.warn('Member attendance load failed',error);
    }finally{
      loading=false;
      refresh.disabled=false;
      select.disabled=false;
      content.removeAttribute('aria-busy');
    }
  }
  select.addEventListener('change',render);
  refresh.addEventListener('click',load);
  load();
};
