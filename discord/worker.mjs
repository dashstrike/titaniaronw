// Cloudflare Worker. Credentials belong in Cloudflare secrets, never in public/.
import {command,voiceCommand,discordAttendanceCommand} from './commands.mjs';
import {captureVoice,voiceCsv} from './voice-list.mjs';
const API='https://discord.com/api/v10';
const EVENTS={guild_league_tuesday:{label:'Guild League (Tuesday)',day:2},guild_league_thursday:{label:'Guild League (Thursday)',day:4},siege:{label:'Siege',day:0}};
const malaysiaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
export const normalizeName=value=>String(value||'').trim().replace(/\s+/gu,' ').toLowerCase();
const json=(data,status=200)=>Response.json(data,{status});
class UserError extends Error {}
const fail=message=>{throw new UserError(message);};
const hex=value=>{
  if(!/^(?:[\da-f]{2})+$/i.test(value||''))throw new Error('Invalid hex');
  return Uint8Array.from(value.match(/../g),byte=>parseInt(byte,16));
};

export async function verifyRequest(request,publicKey,now=Date.now()){
  const body=await request.text(),timestamp=request.headers.get('X-Signature-Timestamp');
  try{
    if(!/^\d+$/.test(timestamp||'')||Math.abs(now/1000-Number(timestamp))>300)return null;
    const key=await crypto.subtle.importKey('raw',hex(publicKey),{name:'Ed25519'},false,['verify']);
    if(!await crypto.subtle.verify('Ed25519',key,hex(request.headers.get('X-Signature-Ed25519')),new TextEncoder().encode(timestamp+body)))return null;
    return JSON.parse(body);
  }catch{return null;}
}

export function isManager(interaction){
  try{return (BigInt(interaction.member?.permissions||'0')&40n)!==0n;}catch{return false;}
}

export function eventDate(type,date,now=new Date()){
  if(!EVENTS[type])fail('Choose Guild League Tuesday, Guild League Thursday, or Siege.');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  if(!date){
    const next=new Date(today+'T00:00:00Z');
    next.setUTCDate(next.getUTCDate()+(EVENTS[type].day-next.getUTCDay()+7)%7);
    return next.toISOString().slice(0,10);
  }
  const parsed=new Date(date+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==date||parsed.getUTCDay()!==EVENTS[type].day)fail('Use YYYY-MM-DD on the correct event weekday (GMT+8).');
  if(date<today)fail('Attendance messages cannot be created for past dates.');
  return date;
}

export function nextAttendanceEvent(source,now=new Date()){
  if(!EVENTS[source.event_type]||!/^\d{4}-\d{2}-\d{2}$/.test(source.event_date||''))fail('Unsupported attendance event.');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const date=new Date((source.event_date>today?source.event_date:today)+'T00:00:00Z');
  if(date.toISOString().slice(0,10)===source.event_date)date.setUTCDate(date.getUTCDate()+1);
  const days=[0,2,4];
  while(!days.includes(date.getUTCDay()))date.setUTCDate(date.getUTCDate()+1);
  return {type:date.getUTCDay()===0?'siege':date.getUTCDay()===2?'guild_league_tuesday':'guild_league_thursday',date:date.toISOString().slice(0,10)};
}

export function matchMember(roster,nickname,linkedId){
  if(linkedId){
    const member=roster.find(row=>String(row.id)===linkedId);
    if(!member||member.status==='inactive')fail('Your linked Titania member is missing or inactive. Ask management to check your account link.');
    return member;
  }
  const name=normalizeName(nickname);
  if(!name)fail('Set your Discord server nickname or display name to your Titania character name, or ask management to link your account.');
  const matches=roster.filter(member=>member.status!=='inactive'&&normalizeName(member.name)===name);
  if(matches.length!==1)fail(matches.length?'More than one active character matches your nickname. Ask management to link your account.':'Your server nickname does not match an active Titania member. Ask management to check your nickname and roster.');
    if(!matches[0].id)fail('This character has no member ID. Ask management to check the roster.');
  return matches[0];
}

async function requestJson(url,options={}){
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(5000)});
  const text=await response.text();
  let data;try{data=text?JSON.parse(text):null;}catch{throw new Error('Unexpected backend response');}
  if(!response.ok){const error=new Error('Backend request failed');error.status=response.status;error.code=data?.code;throw error;}
  return data;
}

export class Backend {
  constructor(env){this.env=env;}
  async call(path,method='GET',body,prefer){
    const key=this.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!key||!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(this.env.SUPABASE_URL||''))throw new Error('Backend configuration missing');
    const headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
    if(prefer)headers.Prefer=prefer;
    return requestJson(this.env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  }
  async roster(){
    const rows=await this.call('planner_state?id=eq.1&select=state');
    if(!rows?.[0]||!Array.isArray(rows[0].state?.roster))throw new Error('Roster unavailable');
    return rows[0].state.roster;
  }
  async latestVoiceEvent(){
    const rows=await this.call('attendance_events?event_date=eq.'+malaysiaToday()+'&status=in.(open,upcoming)&select=id,event_type,event_date,status&order=created_at.desc&limit=1');
    if(rows.length!==1||rows[0].status==='closed'||rows[0].event_date!==malaysiaToday())fail('The latest attendance event is not usable today. Check Attendance on the website.');
    return rows[0];
  }
  async event(type,date){
    const path='attendance_events?event_type=eq.'+type+'&event_date=eq.'+date+'&select=id,event_type,event_date,status';
    let rows=await this.call(path);
    if(!rows.length){
      try{await this.call('attendance_events','POST',{event_type:type,event_date:date,title:EVENTS[type].label,status:'upcoming'});}
      catch(error){if(error.code!=='23505')throw error;}
      rows=await this.call(path);
    }
    if(!rows[0])throw new Error('Event unavailable');
    if(rows[0].status==='cancelled')fail('This attendance event was cancelled. Choose another event date.');
    if(rows[0].status==='closed')fail('This attendance event is closed. Ask management to reopen it on Titania.');
    return rows[0];
  }
  async save(eventId,member,status){
    const events=await this.call('attendance_events?id=eq.'+encodeURIComponent(eventId)+'&select=status');
    if(events[0]?.status==='cancelled')fail('This attendance event was cancelled.');
    if(!events[0]||events[0].status==='closed')fail('This attendance event is closed or was deleted.');
    const filter='event_id=eq.'+encodeURIComponent(eventId)+'&member_id=eq.'+encodeURIComponent(member.id);
    const rows=await this.call('attendance_records?'+filter+'&select=id');
    // PATCH only these two fields: retain actual attendance, notes and audit fields.
    const update={pre_status:status,member_name:member.name};
    if(rows.length){await this.call('attendance_records?'+filter,'PATCH',update);return;}
    try{await this.call('attendance_records','POST',{event_id:eventId,member_id:String(member.id),...update});}
    catch(error){if(error.code!=='23505')throw error;await this.call('attendance_records?'+filter,'PATCH',update);}
  }
  async counts(eventId,roster){
    const rows=await this.call('attendance_records?event_id=eq.'+encodeURIComponent(eventId)+'&select=member_id,pre_status');
    const active=new Set(roster.filter(member=>member.status!=='inactive').map(member=>String(member.id)));
    const going=new Set(),notGoing=new Set();
    for(const row of rows){
      if(!active.has(String(row.member_id)))continue;
      if(row.pre_status==='going')going.add(String(row.member_id));
      if(row.pre_status==='not_going')notGoing.add(String(row.member_id));
    }
    return {going:going.size,notGoing:notGoing.size};
  }
  async setDiscordLinked(memberId,linked){
    return this.call('member_discord_link_status?on_conflict=member_id','POST',
      {member_id:String(memberId),linked,updated_at:new Date().toISOString()},'resolution=merge-duplicates,return=minimal');
  }
}

const ATTENDANCE_ROLE_ID='1559578395564843069';
export function attendanceMessage(posted,counts,notifyRole=false){
  const date=posted.date.split('-').reverse().join('/');
  const event=EVENTS[posted.type].label.replace(/[()]/g,'').toUpperCase();
  return {
    ...(notifyRole?{content:'<@&'+ATTENDANCE_ROLE_ID+'>'}:{}),
    embeds:[{
      title:'PRE-ATTENDANCE FOR '+event+' '+date,
      description:'Choose your attendance below. You can change your response.',
      color:0x8064cf,
      fields:[{name:'📅\u2002EVENT DATE',value:date+' (GMT+8)',inline:false},{name:'<:going_tick_circle:1572867047379963947>\u2002Going',value:String(counts.going),inline:true},{name:'<:not_going_x_circle:1572867073267343380>\u2002Not going',value:String(counts.notGoing),inline:true}],
      thumbnail:{url:'https://cdn.discordapp.com/emojis/1564620820838351008.png'},footer:{text:'Titania Guild • Pre-Attendance'}
    }],
    components:[{type:1,components:[{type:2,style:2,emoji:{id:'1572867047379963947',name:'going_tick_circle'},label:'Going ('+counts.going+')',custom_id:'titania:'+posted.eventId+':going'},{type:2,style:2,emoji:{id:'1572867073267343380',name:'not_going_x_circle'},label:'Not going ('+counts.notGoing+')',custom_id:'titania:'+posted.eventId+':not_going'},{type:2,style:2,label:'My Status',custom_id:'titania:'+posted.eventId+':status'}]}]
  };
}

async function discord(env,path,method,body,bot=true){
  const notifyRole=bot&&method==='POST'&&path==='/channels/'+env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages'&&body?.content==='<@&'+ATTENDANCE_ROLE_ID+'>';
  return requestJson(API+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(bot?{Authorization:'Bot '+env.DISCORD_BOT_TOKEN}:{})},...(body===undefined?{}:{body:JSON.stringify({...body,allowed_mentions:notifyRole?{parse:[],roles:[ATTENDANCE_ROLE_ID]}:{parse:[]}})})});
}
const commandOptions=interaction=>Object.fromEntries((interaction.data?.options?.[0]?.options||[]).map(option=>[option.name,option.value]));

export async function voiceEventChoices(env){
  try{
    const event=await new Backend(env).latestVoiceEvent();
    return [{name:EVENTS[event.event_type].label+' · '+event.event_date,value:event.id}];
  }catch{return [];}
}

// One object per guild: private, strongly consistent links and interaction receipts.
// SQLite-backed storage is supported on Cloudflare's Free plan.
export class AttendanceStore {
  constructor(ctx,env){this.ctx=ctx;this.env=env;this.refreshes=new Map();this.nextPosts=new Map();this.eventPosts=new Map();this.linkSyncs=new Map();}
  async latestAttendanceMessage(){
    const current=await this.ctx.storage.get('current-attendance-message');
    if(current?.messageId)return current;
    const published=await this.ctx.storage.list({prefix:'published-event:'});
    return [...published].map(([key,value])=>({key,value,date:key.slice(-10)}))
      .filter(item=>item.value?.messageId&&/^\d{4}-\d{2}-\d{2}$/.test(item.date))
      .sort((a,b)=>b.date.localeCompare(a.date))[0]?.value||null;
  }
  async registerAttendanceMessage(message,posted,publishedKey){
    const previous=await this.latestAttendanceMessage();
    const previousPost=previous?.messageId?await this.ctx.storage.get('message:'+previous.messageId):null;
    await this.ctx.storage.transaction(async transaction=>{
      await transaction.put('message:'+message.id,posted);
      await transaction.put(publishedKey,{messageId:message.id,eventId:posted.eventId});
      await transaction.put('current-attendance-message',{messageId:message.id,eventId:posted.eventId});
    });
    if(!previous?.messageId||previous.messageId===message.id)return;
    try{
      await discord(this.env,'/channels/'+this.env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages/'+previous.messageId,'DELETE');
    }catch(error){
      if(error.status!==404){
        console.error('New attendance posted but the previous message could not be deleted',{messageId:previous.messageId,status:error.status||null});
        return;
      }
    }
    await this.ctx.storage.transaction(async transaction=>{
      await transaction.delete('message:'+previous.messageId);
      if(!previousPost)return;
      const key='published-event:'+previousPost.type+':'+previousPost.date;
      if((await transaction.get(key))?.messageId===previous.messageId)await transaction.delete(key);
    });
  }
  async postWhileEventOpen(posted,backend,send){
    const eventId=posted.eventId;
    const previous=this.eventPosts.get(eventId)||Promise.resolve();
    const posting=previous.catch(()=>{}).then(async()=>{
      const rows=await backend.call('attendance_events?id=eq.'+encodeURIComponent(eventId)+'&select=status');
      if(!['open','upcoming'].includes(rows[0]?.status))fail('This attendance event no longer accepts RSVPs.');
      return send();
    });
    this.eventPosts.set(eventId,posting);
    try{return await posting;}finally{if(this.eventPosts.get(eventId)===posting)this.eventPosts.delete(eventId);}
  }

  async syncAttendanceEvent(eventId,action){
    const backend=new Backend(this.env);
    const rows=await backend.call('attendance_events?id=eq.'+encodeURIComponent(eventId)+'&select=status');
    if(action==='delete'?rows.length!==0:rows[0]?.status!=='cancelled')fail('The attendance event change could not be verified.');
    await this.eventPosts.get(eventId)?.catch(()=>{});
    const registrations=await this.ctx.storage.list({prefix:'message:'});
    const receipts=await this.ctx.storage.list({prefix:'published-event:'});
    const messages=new Map();
    for(const [key,posted] of registrations){
      if(posted.eventId===eventId)messages.set(key.slice('message:'.length),posted);
    }
    for(const [key,receipt] of receipts){
      if(receipt.eventId!==eventId)continue;
      if(!receipt.messageId)fail('An earlier Discord posting attempt could not be confirmed. Check the attendance channel.');
      const registered=registrations.get('message:'+receipt.messageId);
      if(registered&&registered.eventId!==eventId)continue;
      if(!messages.has(receipt.messageId))messages.set(receipt.messageId,{type:key.slice('published-event:'.length,-11),date:key.slice(-10)});
    }
    for(const [id,posted] of messages){
      // Hide RSVP controls after any counter update that was already in progress.
      const previous=this.refreshes.get(id)||Promise.resolve();
      const update=previous.catch(()=>{}).then(async()=>{
        const path='/channels/'+this.env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages/'+id;
        try{
          if(action==='delete')await discord(this.env,path,'DELETE');
          else await discord(this.env,path,'PATCH',{
            embeds:[{title:'CANCELLED: '+EVENTS[posted.type].label+' · '+posted.date.split('-').reverse().join('/'),
              description:'This event has been cancelled. RSVPs are closed.',color:0xe6a23c}],
            components:[]
          });
        }catch(error){if(error.status!==404)throw error;}
        const key='published-event:'+posted.type+':'+posted.date;
        await this.ctx.storage.transaction(async transaction=>{
          if((await transaction.get('message:'+id))?.eventId===eventId)await transaction.delete('message:'+id);
          const receipt=await transaction.get(key);
          if(receipt?.messageId===id&&receipt.eventId===eventId)await transaction.delete(key);
          const current=await transaction.get('current-attendance-message');
          if(current?.messageId===id&&current.eventId===eventId)await transaction.delete('current-attendance-message');
        });
      });
      this.refreshes.set(id,update);
      try{await update;}finally{if(this.refreshes.get(id)===update)this.refreshes.delete(id);}
    }
    return {updated:messages.size};
  }

  async refreshMessage(messageId,posted,backend,roster){
    // Serialize counter updates, not attendance writes, so older edits cannot
    // finish after newer ones when several members respond together.
    const previous=this.refreshes.get(messageId)||Promise.resolve();
    const update=previous.catch(()=>{}).then(async()=>{
      if((await this.ctx.storage.get('message:'+messageId))?.eventId!==posted.eventId)return;
      const counts=await backend.counts(posted.eventId,roster);
      await discord(this.env,'/channels/'+this.env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages/'+messageId,'PATCH',attendanceMessage(posted,counts));
    });
    this.refreshes.set(messageId,update);
    try{await update;}finally{if(this.refreshes.get(messageId)===update)this.refreshes.delete(messageId);}
  }
  async fetch(request){
    if(new URL(request.url).pathname==='/ensure-account-mirror'){
      const today=new Date().toISOString().slice(0,10);
      if(await this.ctx.storage.get('account-mirror-v1')!==today){
        let start;
        do{
          const entries=await this.ctx.storage.list({prefix:'member:',limit:500,...(start?{startAfter:start}:{})});
          for(const key of entries.keys())await this.ctx.storage.put('link-status-pending:'+key.slice(7),Date.now());
          start=entries.size===500?[...entries.keys()].at(-1):null;
        }while(start);
        await this.ctx.storage.setAlarm(Date.now()+1000);
        await this.ctx.storage.put('account-mirror-v1',today);
      }
      return json({queued:true});
    }
    if(new URL(request.url).pathname==='/attendance-event-sync'){
      try{
        const {eventId,action}=await request.json();
        return json(await this.syncAttendanceEvent(eventId,action));
      }catch(error){return json({error:error instanceof UserError?error.message:'The Discord RSVP post could not be updated.'},error instanceof UserError?409:502);}
    }
    if(new URL(request.url).pathname==='/attendance-next'){
      try{
        const input=await request.json();
        return json(await this.publishNext(input.closedEventId));
      }catch(error){return json({error:error instanceof UserError?error.message:'Attendance is closed, but the next Discord post could not be confirmed.'},error instanceof UserError?409:502);}
    }
    if(new URL(request.url).pathname==='/member-profile'){
      try{return json(await this.memberProfile(await request.json()));}
      catch(error){return json({error:error instanceof UserError?error.message:'Could not load Discord account details.'},error instanceof UserError?409:502);}
    }
    if(new URL(request.url).pathname==='/sync-link-status')return json(await this.backfillLinkStatus());
    if(new URL(request.url).pathname==='/register'){
      if(await this.ctx.storage.get('commandVersion')!==6){
        for(const item of [command,voiceCommand,discordAttendanceCommand])await requestJson(API+'/applications/'+this.env.DISCORD_APPLICATION_ID+'/guilds/'+this.env.DISCORD_GUILD_ID+'/commands',{
          method:'POST',headers:{Authorization:'Bot '+this.env.DISCORD_BOT_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(item)
        });
        await this.ctx.storage.put('commandVersion',6);
      }
      return json({registered:true});
    }
    return this.process(await request.json());
  }
  async process(interaction){
    const key='delivery:'+interaction.id;
    const receipt=await this.ctx.storage.transaction(async transaction=>{
      const existing=await transaction.get(key);
      if(existing)return existing;
      await transaction.put(key,{at:Date.now()});
      return null;
    });
    if(receipt)return json({content:receipt.content||'This request was already received. Check Titania before submitting another response.'});
    // Retain receipts for 24 hours; signatures older than five minutes are rejected.
    if(await this.ctx.storage.getAlarm()===null)await this.ctx.storage.setAlarm(Date.now()+86400000);
    let content;
    try{content=await this.handle(interaction);}
    catch(error){
      content=error instanceof UserError?error.message:'Attendance could not be confirmed. Check Titania, then try again or contact management.';
      if(!(error instanceof UserError))console.error('Discord attendance failed',{interactionId:interaction.id,status:error.status||null});
    }
    await this.ctx.storage.put(key,{at:Date.now(),content});
    return json({content});
  }
  async alarm(){
    // Paginate: storage.list returns at most 1,000 keys by default.
    let start;
    do{
      const entries=await this.ctx.storage.list({prefix:'delivery:',limit:500,...(start?{startAfter:start}:{})});
      if(!entries.size)break;
      const stale=[...entries].filter(([,value])=>value.at<Date.now()-86400000).map(([key])=>key);
      if(stale.length)await this.ctx.storage.delete(stale);
      start=[...entries.keys()].at(-1);
      if(entries.size<500)break;
    }while(start);
    const pending=await this.ctx.storage.list({prefix:'link-status-pending:',limit:500});
    for(const [key] of [...pending].sort((a,b)=>a[1]-b[1]).slice(0,10))await this.syncLinkStatus(key.slice('link-status-pending:'.length));
    const voicePending=await this.ctx.storage.list({prefix:'voice-apply:',limit:5});
    for(const [key,item] of voicePending){
      try{
        await new Backend(this.env).call('rpc/apply_attendance_voice_snapshot','POST',{p_event_id:key.slice(12),p_captured_at:item.capturedAt});
        if((await this.ctx.storage.get(key))?.capturedAt===item.capturedAt)await this.ctx.storage.delete(key);
      }catch(error){
        if(item.attempts>=3||String(error.message).includes('was replaced'))await this.ctx.storage.delete(key);
        else await this.ctx.storage.put(key,{...item,attempts:item.attempts+1});
      }
    }
    if((await this.ctx.storage.list({prefix:'link-status-pending:',limit:1})).size||(await this.ctx.storage.list({prefix:'voice-apply:',limit:1})).size)await this.ctx.storage.setAlarm(Date.now()+10000);
    else if((await this.ctx.storage.list({prefix:'delivery:',limit:1})).size)await this.ctx.storage.setAlarm(Date.now()+86400000);
  }
  async syncLinkStatus(memberId){
    const previous=this.linkSyncs.get(memberId)||Promise.resolve();
    const task=previous.catch(()=>{}).then(async()=>{
      const userId=await this.ctx.storage.get('member:'+memberId)||null;
      const linked=Boolean(userId);
      try{
        await new Backend(this.env).setDiscordLinked(memberId,linked);
        const backend=new Backend(this.env);
        let username=null,profileError=null;
        if(userId){
          try{username=(await requestJson(API+'/users/'+userId,{headers:{Authorization:'Bot '+this.env.DISCORD_BOT_TOKEN}})).username||null;}
          catch(error){profileError=error;}
        }
        await backend.call('member_discord_accounts?on_conflict=member_id','POST',
          {member_id:String(memberId),discord_user_id:userId,discord_username:username,updated_at:new Date().toISOString()},'resolution=merge-duplicates,return=minimal');
        if(profileError)throw profileError;
        await this.ctx.storage.delete('link-status-pending:'+memberId);
      }catch(error){
        console.error('Discord link status mirror failed',{memberId,status:error.status||null});
        await this.ctx.storage.put('link-status-pending:'+memberId,Date.now());
        await this.ctx.storage.setAlarm(Date.now()+60000);
      }
    });
    this.linkSyncs.set(memberId,task);
    try{await task;}finally{if(this.linkSyncs.get(memberId)===task)this.linkSyncs.delete(memberId);}
  }
  async backfillLinkStatus(){
    let start,count=0;
    do{
      const entries=await this.ctx.storage.list({prefix:'member:',limit:500,...(start?{startAfter:start}:{})});
      if(!entries.size)break;
      const rows=[...entries].filter(([,userId])=>Boolean(userId)).map(([key])=>({member_id:key.slice(7),linked:true,updated_at:new Date().toISOString()}));
      if(rows.length)await new Backend(this.env).call('member_discord_link_status?on_conflict=member_id','POST',rows,'resolution=merge-duplicates,return=minimal');
      count+=rows.length;start=[...entries.keys()].at(-1);
      if(entries.size<500)break;
    }while(start);
    return {synced:count};
  }
  async link(userId,member,automatic,matchSource='nickname'){
    const created=await this.ctx.storage.transaction(async transaction=>{
      const existing=await transaction.get('user:'+userId),owner=await transaction.get('member:'+member.id);
      if(owner&&owner!==userId)fail('That Titania character is already linked to another Discord account. Ask management to resolve it.');
      if(existing&&existing.memberId!==String(member.id))fail('This Discord account is already linked. Management must unlink it before changing the character.');
      await transaction.put('user:'+userId,{memberId:String(member.id),automatic:existing?.automatic??automatic,matchSource:existing?.matchSource||matchSource,linkedAt:existing?.linkedAt||new Date().toISOString()});
      await transaction.put('member:'+member.id,userId);
      return !existing;
    });
    if(created)await this.syncLinkStatus(String(member.id));
  }
  async publishNext(closedEventId){
    const backend=new Backend(this.env);
    const rows=await backend.call('attendance_events?id=eq.'+encodeURIComponent(closedEventId)+'&select=id,event_type,event_date,status');
    const source=rows[0];
    if(!source||source.status!=='closed')fail('Finish and close the attendance event before posting the next pre-attendance.');
    const next=nextAttendanceEvent(source),key='published-event:'+next.type+':'+next.date;
    const existingTask=this.nextPosts.get(key);if(existingTask)return existingTask;
    const task=this.publishNextOnce(key,next,backend);
    this.nextPosts.set(key,task);
    try{return await task;}finally{if(this.nextPosts.get(key)===task)this.nextPosts.delete(key);}
  }
  async publishNextOnce(key,next,backend){
    let previous=await this.ctx.storage.get(key);
    const result=messageId=>({posted:true,eventType:next.type,eventDate:next.date,messageUrl:'https://discord.com/channels/'+this.env.DISCORD_GUILD_ID+'/'+this.env.DISCORD_ATTENDANCE_CHANNEL_ID+'/'+messageId});
    if(previous?.messageId){
      try{
        await discord(this.env,'/channels/'+this.env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages/'+previous.messageId,'GET');
        return {...result(previous.messageId),alreadyPosted:true};
      }catch(error){
        if(error.status!==404)throw error;
        // Reconcile receipts left by older deployments or manual deletions.
        const removed=await this.ctx.storage.transaction(async transaction=>{
          if((await transaction.get(key))?.messageId!==previous.messageId)return false;
          await transaction.delete('message:'+previous.messageId);
          await transaction.delete(key);
          return true;
        });
        if(!removed)fail('The attendance post changed. Try again to check the latest message.');
        previous=null;
      }
    }
    if(previous)fail('A previous posting attempt could not be confirmed. Check Discord before using /attendance post to avoid a duplicate.');
    const event=await backend.event(next.type,next.date),posted={eventId:event.id,...next};
    const counts=await backend.counts(event.id,await backend.roster());
    return this.postWhileEventOpen(posted,backend,async()=>{
      await this.ctx.storage.put(key,{startedAt:Date.now(),eventId:event.id});
      let message;
      try{
        message=await discord(this.env,'/channels/'+this.env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages','POST',{
          ...attendanceMessage(posted,counts,true),nonce:'pre-'+event.id.replaceAll('-','').slice(0,20),enforce_nonce:true
        });
      }catch(error){
        // A definite HTTP error created no message; an interrupted request may have.
        if(error.status)await this.ctx.storage.delete(key);
        throw error;
      }
      await this.registerAttendanceMessage(message,posted,key);
      return result(message.id);
    });
  }
  async guildMember(userId){
    let member;
    try{member=await requestJson(API+'/guilds/'+this.env.DISCORD_GUILD_ID+'/members/'+userId,{headers:{Authorization:'Bot '+this.env.DISCORD_BOT_TOKEN}});}
    catch(error){if(error.status===404)fail('This Discord account is not in the Titania server.');throw error;}
    if(!member.user||member.user.bot)fail('Choose a human member of the Titania Discord server.');
    return member;
  }
  async memberProfile(input){
    const {memberId,action,userId,expectedUserId,actorId}=input;
    const member=(await new Backend(this.env).roster()).find(row=>String(row.id)===memberId);
    if(!member)fail('This Titania member no longer exists.');
    if(action!=='read'){
      if(!['link','unlink'].includes(action))fail('Unknown account action.');
      if(action==='link'&&(typeof userId!=='string'||!/^\d{17,20}$/.test(userId)||member.status==='inactive'))fail('Enter a Discord user ID for an active Titania member.');
      if(action==='link')await this.guildMember(userId);
      await this.ctx.storage.transaction(async transaction=>{
        const current=await transaction.get('member:'+memberId)||null;
        if(current!==(expectedUserId||null))fail('The account link changed. Refresh the card and try again.');
        if(action==='link'){
          const existing=await transaction.get('user:'+userId);
          if(existing&&existing.memberId!==memberId)fail('That Discord account is already linked to another Titania character.');
          if(current&&current!==userId)await transaction.delete('user:'+current);
          await transaction.put('user:'+userId,{memberId,automatic:false,linkedAt:new Date().toISOString(),linkedBy:actorId});
          await transaction.put('member:'+memberId,userId);
        }else if(current){
          await transaction.delete('user:'+current);await transaction.delete('member:'+memberId);
        }
      });
      await this.syncLinkStatus(memberId);
    }
    const linkedUserId=await this.ctx.storage.get('member:'+memberId);
    // Repair the status mirror during an existing profile read request.
    if(action==='read')await this.syncLinkStatus(memberId);
    if(!linkedUserId)return {linked:false};
    const link=await this.ctx.storage.get('user:'+linkedUserId);
    if(!link||link.memberId!==memberId)fail('Account link is inconsistent. Ask management to check it.');
    let profile=null;
    try{
      const discordMember=await this.guildMember(linkedUserId),user=discordMember.user;
      const hash=/^(a_)?[a-f0-9]+$/i.test(user.avatar||'')?user.avatar:null;
      profile={username:user.username,nickname:discordMember.nick||null,avatarUrl:hash?'https://cdn.discordapp.com/avatars/'+linkedUserId+'/'+hash+'.png?size=128':'https://cdn.discordapp.com/embed/avatars/'+((BigInt(linkedUserId)>>22n)%6n)+'.png'};
    }catch{/* Keep the link visible if Discord is temporarily unavailable or the user left. */}
    return {linked:true,userId:linkedUserId,linkedAt:link.linkedAt,method:link.automatic?(link.matchSource==='display'?'Automatic display-name match':'Automatic nickname match'):'Management',profile};
  }
  async handle(interaction){
    const env=this.env;
    if(interaction.guild_id!==env.DISCORD_GUILD_ID)fail('Use this command in the Titania server.');
    if(!['voice-list','discord-attendance'].includes(interaction.data?.name)&&interaction.channel_id!==env.DISCORD_ATTENDANCE_CHANNEL_ID)fail('Use the configured Titania attendance channel.');
    const userId=interaction.member?.user?.id;
    if(!userId||interaction.member.user.bot)fail('A Discord server member is required.');
    const backend=new Backend(env);
    if(interaction.type===3){
      const match=/^titania:([0-9a-f-]{36}):(going|not_going|status)$/.exec(interaction.data?.custom_id||'');
      if(!match||interaction.message?.author?.id!==interaction.application_id)fail('This is not a valid Titania attendance button.');
      const posted=await this.ctx.storage.get('message:'+interaction.message.id);
      if(!posted||posted.eventId!==match[1])fail('This message is not registered. Ask management to post a new attendance message.');
      const roster=await backend.roster(),link=await this.ctx.storage.get('user:'+userId);
      const member=matchMember(roster,interaction.member.nick||interaction.member.user.global_name,link?.memberId);
      if(match[2]==='status'){
        const rows=await backend.call('attendance_records?event_id=eq.'+encodeURIComponent(posted.eventId)+'&member_id=eq.'+encodeURIComponent(member.id)+'&select=pre_status');
        const status=rows[0]?.pre_status;
        const response=status==='going'?'<:going_tick_circle:1572867047379963947> GOING':status==='not_going'?'<:not_going_x_circle:1572867073267343380> NOT GOING':"You haven't responded yet.";
        return '**YOUR RESPONSE: '+response+'**\n'+EVENTS[posted.type].label+' · '+posted.date.split('-').reverse().join('/');
      }
      await this.link(userId,member,!link,interaction.member.nick?'nickname':'display');
      await backend.save(posted.eventId,member,match[2]);
      try{await this.refreshMessage(interaction.message.id,posted,backend,roster);}
      catch{console.error('Attendance saved but message counts could not refresh',{messageId:interaction.message.id});}
      const response=match[2]==='going'?'<:going_tick_circle:1572867047379963947>\u2002Going':'<:not_going_x_circle:1572867073267343380>\u2002Not going';
      return member.name+': '+response+' saved for '+EVENTS[posted.type].label+' on '+posted.date.split('-').reverse().join('/')+'.';
    }
    if(interaction.type!==2||!['attendance','voice-list','discord-attendance'].includes(interaction.data?.name))fail('Unknown command.');
    if(!isManager(interaction))fail('Only Discord administrators or members with Manage Server can manage attendance messages and links.');
    if(interaction.data.name==='discord-attendance'){
      const options=Object.fromEntries((interaction.data.options||[]).map(option=>[option.name,String(option.value)]));
      const event=await backend.latestVoiceEvent(),type=event.event_type;
      if(options.event!==event.id)fail('Choose the latest attendance event from the event field.');
      const main=options.main_channel,sub=options.sub_channel;
      const channels=interaction.data.resolved?.channels||{};
      if(!/^\d{17,20}$/.test(main||'')||![2,13].includes(channels[main]?.type))fail('Choose a voice channel in this server.');
      if(type==='siege'&&sub)fail('Siege uses one voice channel.');
      if(type!=='siege'&&(!/^\d{17,20}$/.test(sub||'')||sub===main||![2,13].includes(channels[sub]?.type)))fail('Guild League needs two different voice channels: Main and Sub.');
      const ids=sub?[main,sub]:[main];
      let byChannel;
      try{byChannel=await captureVoice(env.DISCORD_GUILD_ID,ids,env.DISCORD_BOT_TOKEN);}
      catch(error){console.error('Discord voice capture failed',{message:error.message});fail('Could not capture voice. No snapshot was saved.');}
      const capturedAt=new Date().toISOString();
      const roster=await backend.roster();
      const active=new Map(roster.filter(m=>m.status!=='inactive').map(m=>[String(m.id),m]));
      const accounts=await backend.call('member_discord_accounts?select=member_id,discord_user_id&discord_user_id=not.is.null');
      const linked=new Map(accounts.map(row=>[row.discord_user_id,String(row.member_id)]));
      const members=new Map(),unmatched=[];
      for(const [channelId,rows] of Object.entries(byChannel))for(const row of rows){
        const memberId=linked.get(row.id),member=active.get(memberId);
        if(member)members.set(memberId,{member_id:memberId,name:member.name,channel:channelId,discord_user_id:row.id});
        else unmatched.push({discord_user_id:row.id,name:row.name,channel:channelId});
      }
      await backend.call('rpc/save_attendance_voice_snapshot','POST',{p_event_id:event.id,p_captured_at:capturedAt,p_channels:{main,...(sub?{sub}:{})},p_members:[...members.values()],p_unmatched:unmatched});
      const retryKey='voice-apply:'+event.id;
      await this.ctx.storage.put(retryKey,{capturedAt,attempts:0});
      await this.ctx.storage.setAlarm(Date.now()+10000);
      try{
        await backend.call('rpc/apply_attendance_voice_snapshot','POST',{p_event_id:event.id,p_captured_at:capturedAt});
        if((await this.ctx.storage.get(retryKey))?.capturedAt===capturedAt)await this.ctx.storage.delete(retryKey);
      }catch(error){console.error('Voice snapshot saved but actual attendance update failed',{eventId:event.id,message:error.message});return 'Voice snapshot saved for '+EVENTS[type].label+' on '+event.event_date+' at '+capturedAt+'. Actual attendance update is pending an automatic retry.';}
      return 'Voice snapshot saved for '+EVENTS[type].label+' on '+event.event_date+' at '+capturedAt+'. '+members.size+' matched member(s) marked Present; '+unmatched.length+' unmatched Discord user(s).';
    }
    if(interaction.data.name==='voice-list'){
      const options=Object.fromEntries((interaction.data.options||[]).map(option=>[option.name,String(option.value)]));
      const voice=options.voice_channel,destination=options.post_in;
      const channels=interaction.data.resolved?.channels||{};
      if(!/^\d{17,20}$/.test(voice||'')||!/^\d{17,20}$/.test(destination||'')||![2,13].includes(channels[voice]?.type)||![0,5].includes(channels[destination]?.type))fail('Choose a voice channel and a text channel in this server.');
      let rows;
      try{rows=await captureVoice(env.DISCORD_GUILD_ID,voice,env.DISCORD_BOT_TOKEN);}catch(error){console.error('Discord voice capture failed',{message:error.message});fail('Could not capture the voice channel. Try again shortly.');}
      const form=new FormData();
      form.set('payload_json',JSON.stringify({content:'Voice channel snapshot: <#'+voice+'> · '+rows.length+' user'+(rows.length===1?'':'s')+' · <t:'+Math.floor(Date.now()/1000)+':F>',allowed_mentions:{parse:[]},attachments:[{id:0,filename:'voice-list.csv'}]}));
      form.set('files[0]',new Blob([voiceCsv(rows)],{type:'text/csv;charset=utf-8'}),'voice-list.csv');
      try{await requestJson(API+'/channels/'+destination+'/messages',{method:'POST',headers:{Authorization:'Bot '+env.DISCORD_BOT_TOKEN},body:form});}
      catch(error){if(error.status===403)fail('I cannot post in that text channel. Give the bot View Channel, Send Messages, and Attach Files.');throw error;}
      return 'Posted '+rows.length+' name'+(rows.length===1?'':'s')+' from <#'+voice+'> to <#'+destination+'>.';
    }
    const subcommand=interaction.data.options?.[0]?.name,options=commandOptions(interaction);
    if(subcommand==='post'){
      const date=eventDate(options.event,options.date),event=await backend.event(options.event,date);
      const posted={eventId:event.id,type:options.event,date};
      const counts=await backend.counts(event.id,await backend.roster());
      return this.postWhileEventOpen(posted,backend,async()=>{
        const message=await discord(env,'/channels/'+env.DISCORD_ATTENDANCE_CHANNEL_ID+'/messages','POST',attendanceMessage(posted,counts,true));
        await this.registerAttendanceMessage(message,posted,'published-event:'+options.event+':'+date);
        return 'Attendance posted: https://discord.com/channels/'+env.DISCORD_GUILD_ID+'/'+env.DISCORD_ATTENDANCE_CHANNEL_ID+'/'+message.id;
      });
    }
    if(subcommand==='link'){
      if(!/^\d{17,20}$/.test(String(options.user||'')))fail('Select a Discord member.');
      if(!interaction.data.resolved?.members?.[options.user]||interaction.data.resolved?.users?.[options.user]?.bot)fail('Select a human member of this Discord server.');
      const member=matchMember(await backend.roster(),options.character);
      await this.link(String(options.user),member,false);
      return 'Linked Discord account '+options.user+' to '+member.name+'.';
    }
    if(subcommand==='unlink'){
      const id=String(options.user||'');
      let unlinkedMemberId=null;
      await this.ctx.storage.transaction(async transaction=>{
        const link=await transaction.get('user:'+id);
        if(link){unlinkedMemberId=link.memberId;await transaction.delete('member:'+link.memberId);await transaction.delete('user:'+id);}
      });
      if(unlinkedMemberId)await this.syncLinkStatus(unlinkedMemberId);
      return 'Account link removed. No attendance records were deleted.';
    }
    fail('Choose post, link, or unlink.');
  }
}

export async function finishInteraction(interaction,env){
  let content;
  try{
    const store=env.ATTENDANCE.get(env.ATTENDANCE.idFromName(env.DISCORD_GUILD_ID));
    const result=await store.fetch('https://attendance.internal/',{method:'POST',body:JSON.stringify(interaction)});
    content=(await result.json()).content;
  }catch{content='Attendance could not be confirmed. Check Titania or contact management.';}
  try{await discord(env,'/webhooks/'+interaction.application_id+'/'+interaction.token+'/messages/@original','PATCH',{content},false);}
  catch{console.error('Could not deliver private attendance confirmation',{interactionId:interaction.id});}
}

export async function websiteRequest(request,env){
  const origin=request.headers.get('Origin');
  const allowed=['https://dashstrike.github.io','http://titaniaronw.test','http://127.0.0.1:8015','http://localhost:8015'];
  if(!allowed.includes(origin))return json({error:'Origin not allowed.'},403);
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Vary':'Origin','Cache-Control':'no-store'};
  const reply=(body,status=200)=>Response.json(body,{status,headers});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(request.method!=='POST')return reply({error:'Method not allowed.'},405);
  const authorization=request.headers.get('Authorization');
  if(!/^Bearer \S+$/.test(authorization||''))return reply({error:'Sign in to Titania first.'},401);
  let user;
  try{user=await requestJson(env.SUPABASE_URL+'/auth/v1/user',{headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:authorization}});}
  catch{return reply({error:'Your session could not be verified. Sign in again.'},401);}
  if(!user?.id)return reply({error:'Sign in to Titania first.'},401);
  try{
    const profiles=await new Backend(env).call('profiles?id=eq.'+encodeURIComponent(user.id)+'&select=approved,role');
    if(!profiles[0]?.approved)return reply({error:'Approved Titania access is required.'},403);
    const canManage=['admin','party_organizer'].includes(profiles[0].role);
    let input;try{input=await request.json();}catch{return reply({error:'Invalid request.'},400);}
    if(new URL(request.url).pathname==='/attendance-event-sync'){
      if(!input||!['delete','cancel'].includes(input.action)||typeof input.eventId!=='string'||! /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.eventId))return reply({error:'Invalid attendance event action.'},400);
      const roles=input.action==='delete'?['admin']:['admin','leader','party_organizer','attendance_auditor'];
      if(!roles.includes(profiles[0].role))return reply({error:'Attendance management access is required.'},403);
      const store=env.ATTENDANCE.get(env.ATTENDANCE.idFromName(env.DISCORD_GUILD_ID));
      const result=await store.fetch('https://attendance.internal/attendance-event-sync',{method:'POST',body:JSON.stringify({eventId:input.eventId,action:input.action})});
      return reply(await result.json(),result.status);
    }
    if(new URL(request.url).pathname==='/attendance-next'){
      if(!['admin','party_organizer','attendance_auditor'].includes(profiles[0].role))return reply({error:'Attendance management access is required.'},403);
      if(!input||typeof input.closedEventId!=='string'||! /^[0-9a-f-]{36}$/i.test(input.closedEventId))return reply({error:'Invalid attendance event.'},400);
      const store=env.ATTENDANCE.get(env.ATTENDANCE.idFromName(env.DISCORD_GUILD_ID));
      const result=await store.fetch('https://attendance.internal/attendance-next',{method:'POST',body:JSON.stringify({closedEventId:input.closedEventId})});
      return reply(await result.json(),result.status);
    }
    if(!input||typeof input.memberId!=='string'||!input.memberId||input.memberId.length>120||!['read','link','unlink'].includes(input.action))return reply({error:'Invalid member request.'},400);
    if(input.action!=='read'&&!canManage)return reply({error:'Only administrators and party organizers can change account links.'},403);
    const store=env.ATTENDANCE.get(env.ATTENDANCE.idFromName(env.DISCORD_GUILD_ID));
    const result=await store.fetch('https://attendance.internal/member-profile',{method:'POST',body:JSON.stringify({memberId:input.memberId,action:input.action,userId:input.userId,expectedUserId:input.expectedUserId,actorId:user.id})});
    return reply({...await result.json(),canManage},result.status);
  }catch{return reply({error:'Discord account details are unavailable. Try again shortly.'},502);}
}

export default {
  async scheduled(_event,env,ctx){
    ctx.waitUntil(env.ATTENDANCE.get(env.ATTENDANCE.idFromName(env.DISCORD_GUILD_ID)).fetch('https://attendance.internal/ensure-account-mirror'));
  },
  async fetch(request,env,ctx){
    if(['/member-discord','/attendance-next','/attendance-event-sync'].includes(new URL(request.url).pathname))return websiteRequest(request,env);
    if(request.method==='GET')return new Response('Titania attendance endpoint is running.');
    if(request.method!=='POST')return new Response('Method not allowed',{status:405});
    const interaction=await verifyRequest(request,env.DISCORD_PUBLIC_KEY);
    if(!interaction)return new Response('Invalid signature',{status:401});
    if(interaction.type===1){
      // Only a signed Discord verification request can trigger setup.
      if(env.ATTENDANCE&&env.DISCORD_BOT_TOKEN)ctx.waitUntil((async()=>{
        try{
          const store=env.ATTENDANCE.get(env.ATTENDANCE.idFromName(env.DISCORD_GUILD_ID));
          await store.fetch('https://attendance.internal/register',{method:'POST'});
        }catch{console.error('Attendance command registration failed; check bot token and installation.');}
      })());
      return json({type:1});
    }
    const privateReply=content=>json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
    if(interaction.guild_id!==env.DISCORD_GUILD_ID)return privateReply('This bot is restricted to the Titania server.');
    if(interaction.application_id!==env.DISCORD_APPLICATION_ID)return new Response('Wrong application',{status:401});
    if(!['voice-list','discord-attendance'].includes(interaction.data?.name)&&interaction.channel_id!==env.DISCORD_ATTENDANCE_CHANNEL_ID)return privateReply('Use the configured Titania attendance channel.');
    if(interaction.type===4&&interaction.data?.name==='discord-attendance')return json({type:8,data:{choices:isManager(interaction)?await voiceEventChoices(env):[]}});
    if(![2,3].includes(interaction.type))return new Response('Unsupported interaction',{status:400});
    if(interaction.type===2&&!isManager(interaction))return privateReply('Only management can use this command. Members can use the Going and Not going buttons.');
    ctx.waitUntil(finishInteraction(interaction,env));
    return json({type:5,data:{flags:64}});
  }
};
