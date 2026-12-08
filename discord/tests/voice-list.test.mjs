import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureVoice,voiceCsv,voiceRows} from '../voice-list.mjs';
import {voiceCommand} from '../commands.mjs';
import {AttendanceStore,Backend,voiceEventChoices} from '../worker.mjs';

test('voice command requires a voice channel and destination text channel',()=>{
  assert.equal(voiceCommand.name,'voice-list');
  assert.deepEqual(voiceCommand.options.map(option=>option.channel_types),[[2,13],[0,5]]);
});

test('snapshot selects only the requested channel and prefers server nicknames',()=>{
  const guild={members:[{user:{id:'1',username:'First'},nick:'A nickname'},{user:{id:'2',username:'Second',global_name:'Second display'}}],voice_states:[{user_id:'2',channel_id:'voice'},{user_id:'1',channel_id:'voice'},{user_id:'3',channel_id:'other'}]};
  assert.deepEqual(voiceRows(guild,'voice'),[{id:'1',name:'A nickname'},{id:'2',name:'Second display'}]);
});

test('CSV contains only names, escapes quotes, and protects spreadsheet formulas',()=>{
  const csv=voiceCsv([{id:'123',name:'=SUM(1,2)'},{id:'456',name:'Name "quoted"'}]);
  assert.match(csv,/^\uFEFFname\r\n/);
  assert.match(csv,/"'=SUM\(1,2\)"/);
  assert.match(csv,/"Name ""quoted"""/);
  assert.doesNotMatch(csv,/123|456/);
});

test('one time Gateway connection identifies and returns current voice members',async()=>{
  const listeners={},sent=[];
  const socket={accept(){},send(data){sent.push(JSON.parse(data));},close(){},addEventListener(name,fn){listeners[name]=fn;}};
  const result=captureVoice('guild','voice','secret',{connect:async()=>({webSocket:socket}),timeoutMs:1000});
  await Promise.resolve();
  listeners.message({data:JSON.stringify({op:10,d:{heartbeat_interval:45000}})});
  assert.equal(sent[0].op,2);
  assert.equal(sent[0].d.intents,129);
  listeners.message({data:JSON.stringify({op:0,t:'GUILD_CREATE',d:{id:'guild',members:[{user:{id:'1',username:'Player'}}],voice_states:[{user_id:'1',channel_id:'voice'}]}})});
  assert.deepEqual(await result,[{id:'1',name:'Player'}]);
});

test('command posts CSV attachment without writing attendance',async()=>{
  const previous=globalThis.fetch,storeData=new Map(),calls=[];
  const guild='505382879983960064',voice='111111111111111111',destination='222222222222222222';
  const storage={get:key=>storeData.get(key),put:(key,value)=>{storeData.set(key,value);},transaction:fn=>fn(storage),getAlarm:()=>null,setAlarm:()=>{}};
  const env={DISCORD_GUILD_ID:guild,DISCORD_ATTENDANCE_CHANNEL_ID:'333333333333333333',DISCORD_BOT_TOKEN:'test'};
  const store=new AttendanceStore({storage},env);
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith('https://gateway.discord.gg/')){
      assert.equal(options.headers.Upgrade,'websocket');
      const listeners={};
      const socket={accept(){queueMicrotask(()=>listeners.message({data:JSON.stringify({op:10})}));},addEventListener(name,fn){listeners[name]=fn;},send(packet){if(JSON.parse(packet).op===2)queueMicrotask(()=>listeners.message({data:JSON.stringify({op:0,t:'GUILD_CREATE',d:{id:guild,members:[{user:{id:'444444444444444444',username:'Test Player'}}],voice_states:[{user_id:'444444444444444444',channel_id:voice}]}})}));},close(){}};
      return {webSocket:socket};
    }
    calls.push({url:String(url),options});return Response.json({id:'posted'});
  };
  try{
    const interaction={id:'555555555555555555',type:2,guild_id:guild,channel_id:'777777777777777777',member:{user:{id:'666666666666666666'},permissions:'32'},data:{name:'voice-list',options:[{name:'voice_channel',value:voice},{name:'post_in',value:destination}],resolved:{channels:{[voice]:{type:2},[destination]:{type:0}}}}};
    const response=await store.process(interaction);
    assert.match((await response.json()).content,/Posted 1 name/);
    assert.equal(calls.length,1);
    assert.match(calls[0].url,new RegExp('/channels/'+destination+'/messages$'));
    assert.match(await calls[0].options.body.get('files[0]').text(),/Test Player/);
    assert.deepEqual(JSON.parse(calls[0].options.body.get('payload_json')).allowed_mentions,{parse:[]});
  }finally{globalThis.fetch=previous;}
});

test('Discord attendance captures 150 members across two channels before one batched apply',async()=>{
  const original=globalThis.fetch,calls=[],data=new Map();
  const guild='505382879983960064',main='111111111111111111',sub='222222222222222222',eventId='11111111-1111-4111-8111-111111111111';
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const users=Array.from({length:150},(_,i)=>({id:String(100000000000000000n+BigInt(i)),name:'Player '+i,memberId:'member_'+i,channel:i<75?main:sub}));
  const storage={get:key=>data.get(key),put:(key,value)=>data.set(key,value),delete:key=>data.delete(key),transaction:fn=>fn(storage),getAlarm:()=>null,setAlarm:()=>{}};
  const store=new AttendanceStore({storage},{DISCORD_GUILD_ID:guild,DISCORD_BOT_TOKEN:'bot',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'private'});
  globalThis.fetch=async(url,options)=>{
    const path=String(url);
    if(path.startsWith('https://gateway.discord.gg/')){
      const listeners={};
      const socket={accept(){queueMicrotask(()=>listeners.message({data:JSON.stringify({op:10})}));},addEventListener(name,fn){listeners[name]=fn;},send(packet){if(JSON.parse(packet).op===2)queueMicrotask(()=>listeners.message({data:JSON.stringify({op:0,t:'GUILD_CREATE',d:{id:guild,members:users.map(u=>({user:{id:u.id,username:u.name}})),voice_states:users.map(u=>({user_id:u.id,channel_id:u.channel}))}})}));},close(){}};
      return {webSocket:socket};
    }
    calls.push({path,body:options?.body&&JSON.parse(options.body)});
    if(path.includes('/attendance_events?'))return Response.json([{id:eventId,event_type:'guild_league_tuesday',event_date:today,status:'upcoming'}]);
    if(path.includes('/planner_state?'))return Response.json([{state:{roster:users.map(u=>({id:u.memberId,name:u.name,status:'active'}))}}]);
    if(path.includes('/member_discord_accounts?'))return Response.json(users.map(u=>({member_id:u.memberId,discord_user_id:u.id})));
    return Response.json(null);
  };
  try{
    const interaction={id:'333333333333333333',type:2,guild_id:guild,channel_id:'777777777777777777',member:{user:{id:'444444444444444444'},permissions:'32'},data:{name:'discord-attendance',options:[{name:'event',value:eventId},{name:'main_channel',value:main},{name:'sub_channel',value:sub}],resolved:{channels:{[main]:{type:2},[sub]:{type:2}}}}};
    const result=await store.process(interaction);
    assert.match((await result.json()).content,/150 matched/);
    const save=calls.find(c=>c.path.includes('rpc/save_attendance_voice_snapshot'));
    const apply=calls.find(c=>c.path.includes('rpc/apply_attendance_voice_snapshot'));
    assert.match(calls[0].path,/attendance_events\?event_date=eq\.\d{4}-\d{2}-\d{2}&status=in\.\(open,upcoming\).*order=created_at\.desc&limit=1/);
    assert.equal(save.body.p_members.length,150);
    assert.deepEqual(save.body.p_channels,{main,sub});
    assert.ok(calls.indexOf(save)<calls.indexOf(apply));
    assert.equal(calls.length,5);
  }finally{globalThis.fetch=original;}
});

test('latest closed and future events are rejected before voice capture',async()=>{
  const original=globalThis.fetch;
  const backend=new Backend({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'private'});
  try{
    globalThis.fetch=async()=>Response.json([{id:'11111111-1111-4111-8111-111111111111',event_type:'siege',event_date:'2099-01-01',status:'upcoming'}]);
    await assert.rejects(backend.latestVoiceEvent(),/not usable today/);
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    globalThis.fetch=async()=>Response.json([{id:'11111111-1111-4111-8111-111111111111',event_type:'siege',event_date:today,status:'closed'}]);
    await assert.rejects(backend.latestVoiceEvent(),/not usable today/);
  }finally{globalThis.fetch=original;}
});

test('Discord event picker receives only the latest current event',async()=>{
  const original=globalThis.fetch;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'private'};
  try{
    globalThis.fetch=async()=>Response.json([{id:'11111111-1111-4111-8111-111111111111',event_type:'guild_league_tuesday',event_date:today,status:'upcoming'}]);
    assert.deepEqual(await voiceEventChoices(env),[{name:'Guild League (Tuesday) · '+today,value:'11111111-1111-4111-8111-111111111111'}]);
    globalThis.fetch=async()=>Response.json([{id:'11111111-1111-4111-8111-111111111111',event_type:'guild_league_tuesday',event_date:today,status:'closed'}]);
    assert.deepEqual(await voiceEventChoices(env),[]);
  }finally{globalThis.fetch=original;}
});
