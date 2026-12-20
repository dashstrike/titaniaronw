(function(){
  'use strict';
  const root=document.getElementById('duckRacePage');
  if(!root)return;
  const el=id=>document.getElementById(id);
  const status=el('duckStatus');
  const timer=el('duckTimer');
  const raceDuration=30000;
  function showTime(milliseconds){if(!timer)return;const tenths=Math.ceil(Math.max(0,milliseconds)/100);timer.textContent=String(Math.floor(tenths/600)).padStart(2,'0')+':'+String(Math.floor(tenths/10)%60).padStart(2,'0')+'.'+tenths%10;}
  const theme={background:'var(--bs-secondary-bg)',color:'var(--bs-body-color)',confirmButtonColor:'var(--bs-primary)'};
  let client,race,ymirBatch,itemBatch,busy=false,ducks=[],progress=0,jobIcons={};
  const duckColors=['#ff5c8a','#ff9f1c','#36c9c6','#8b5cf6','#22c55e','#ef4444','#3b82f6','#eab308','#ec4899','#14b8a6'];
  const duckAccessories=['cap','crown','party','glasses','bow','topHat','halo','headphones','flower','pirate','beanie','visor','helmet','antenna','monocle','wizard'];
  let motion=[];
  function randomizeMotion(){
    const winnerIndex=ducks.findIndex(duck=>duck.id===race.winner?.id&&duck.duck===Number(race.winner?.duck));
    const challengers=ducks.map((_,index)=>index).filter(index=>index!==winnerIndex);
    const challenger=challengers[Math.floor(Math.random()*challengers.length)];
    motion=ducks.map((_,index)=>{
      const winner=index===winnerIndex;
      const checkpoints=[0,0.18,0.36,0.54,0.72,0.84,0.91,winner?0.96:0.98+Math.random()*0.02];
      const lateDistance=winner?0.77:index===challenger?0.91:0.79+Math.random()*0.09;
      const finalApproach=winner?0.88:index===challenger?0.94:Math.max(lateDistance+0.03,0.89+Math.random()*0.04);
      const distances=[0];
      for(let point=1;point<=4;point++){
        const natural=checkpoints[point]+(Math.random()-0.5)*0.18;
        // Leave enough track for the duck to keep moving at the next checkpoint.
        const minimum=distances[point-1]+0.04;
        const maximum=lateDistance-(5-point)*0.04;
        distances.push(Math.min(maximum,Math.max(minimum,natural)));
      }
      distances.push(lateDistance,finalApproach,1);
      return {checkpoints,distances};
    });
  }
  function duckDistance(index){
    const movement=motion[index];
    if(!movement)return 0;
    const {checkpoints,distances}=movement;
    for(let point=1;point<checkpoints.length;point++){
      if(progress<=checkpoints[point]){
        const fraction=(progress-checkpoints[point-1])/(checkpoints[point]-checkpoints[point-1]);
        return distances[point-1]+(distances[point]-distances[point-1])*fraction;
      }
    }
    return 1;
  }
  let duckPath=null;
  let idleAnimation=false;
  fetch(new URL('vendor/iconify/mdi.json',document.baseURI)).then(response=>response.json()).then(data=>{const body=data.icons?.duck?.body||'';const match=body.match(/d="([^"]+)"/);if(match){duckPath=new Path2D(match[1]);draw();}}).catch(()=>{});
  function shuffleDucks(){for(let i=ducks.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ducks[i],ducks[j]]=[ducks[j],ducks[i]];}}
  function expand(entries){
    const styles=[];
    const total=entries.reduce((count,entry)=>count+entry.ducks,0);
    while(styles.length<total){
      const batch=[...duckAccessories];
      for(let i=batch.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[batch[i],batch[j]]=[batch[j],batch[i]];}
      styles.push(...batch);
    }
    let index=0;
    return entries.flatMap(entry=>Array.from({length:entry.ducks},(_,i)=>({...entry,duck:i+1,sprite:{color:duckColors[Math.floor(Math.random()*duckColors.length)],accessory:styles[index],accent:`hsl(${(index++*137.508)%360} 85% 58%)`}})));
  }
  function drawAccessory(ctx,sprite){
    const accessory=sprite.accessory;
    ctx.lineWidth=1.4;
    if(accessory==='cap'){
      ctx.fillStyle=sprite.accent;ctx.fillRect(6,1,9,3);ctx.fillRect(4,4,13,2);
    }else if(accessory==='crown'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.moveTo(5,4);ctx.lineTo(5,0);ctx.lineTo(8,2);ctx.lineTo(10,-2);ctx.lineTo(12,2);ctx.lineTo(15,0);ctx.lineTo(15,4);ctx.fill();
    }else if(accessory==='party'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.moveTo(6,4);ctx.lineTo(13,-4);ctx.lineTo(15,4);ctx.fill();ctx.fillStyle='#facc15';ctx.beginPath();ctx.arc(13,-4,1.5,0,Math.PI*2);ctx.fill();
    }else if(accessory==='glasses'){
      ctx.strokeStyle=sprite.accent;ctx.lineWidth=2;ctx.beginPath();ctx.arc(8.5,6.5,3,0,Math.PI*2);ctx.stroke();
    }else if(accessory==='bow'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.moveTo(11,12);ctx.lineTo(16,10);ctx.lineTo(16,15);ctx.lineTo(11,13);ctx.lineTo(7,15);ctx.lineTo(7,10);ctx.fill();ctx.beginPath();ctx.arc(11,12.5,1.5,0,Math.PI*2);ctx.fill();
    }else if(accessory==='topHat'){
      ctx.fillStyle=sprite.accent;ctx.fillRect(6,-3,9,7);ctx.fillRect(4,4,13,2);
    }else if(accessory==='halo'){
      ctx.strokeStyle=sprite.accent;ctx.lineWidth=2;ctx.beginPath();ctx.arc(10,-2,5,0,Math.PI*2);ctx.stroke();
    }else if(accessory==='headphones'){
      ctx.strokeStyle=sprite.accent;ctx.lineWidth=2;ctx.beginPath();ctx.arc(10,6,7,Math.PI,0);ctx.stroke();ctx.fillStyle=sprite.accent;ctx.fillRect(2,5,3,6);ctx.fillRect(16,5,3,6);
    }else if(accessory==='flower'){
      ctx.fillStyle=sprite.accent;for(let i=0;i<5;i++){const a=i*Math.PI*2/5;ctx.beginPath();ctx.arc(10+Math.cos(a)*3,0+Math.sin(a)*3,2,0,Math.PI*2);ctx.fill();}ctx.fillStyle='#facc15';ctx.beginPath();ctx.arc(10,0,1.5,0,Math.PI*2);ctx.fill();
    }else if(accessory==='pirate'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.moveTo(3,4);ctx.lineTo(7,-1);ctx.lineTo(13,-1);ctx.lineTo(18,4);ctx.fill();ctx.fillRect(3,4,15,2);
    }else if(accessory==='beanie'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.arc(10,4,5,Math.PI,0);ctx.fill();ctx.fillRect(5,4,10,2);ctx.beginPath();ctx.arc(10,-2,2,0,Math.PI*2);ctx.fill();
    }else if(accessory==='visor'){
      ctx.fillStyle=sprite.accent;ctx.fillRect(5,2,10,2);ctx.fillRect(3,4,15,2);
    }else if(accessory==='helmet'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.arc(10,4,6,Math.PI,0);ctx.fill();ctx.fillRect(4,4,12,3);ctx.fillStyle='#ffffff';ctx.fillRect(9,0,2,5);
    }else if(accessory==='antenna'){
      ctx.strokeStyle=sprite.accent;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(10,3);ctx.lineTo(10,-5);ctx.stroke();ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.arc(10,-5,2,0,Math.PI*2);ctx.fill();
    }else if(accessory==='monocle'){
      ctx.strokeStyle=sprite.accent;ctx.lineWidth=2;ctx.beginPath();ctx.arc(8.5,6.5,3,0,Math.PI*2);ctx.moveTo(11,9);ctx.lineTo(15,15);ctx.stroke();
    }else if(accessory==='wizard'){
      ctx.fillStyle=sprite.accent;ctx.beginPath();ctx.moveTo(4,4);ctx.lineTo(11,-7);ctx.lineTo(16,4);ctx.fill();ctx.fillRect(3,4,15,2);
    }
  }
  function placements(){
    const winnerIndex=ducks.findIndex(duck=>duck.id===race.winner.id&&duck.duck===Number(race.winner.duck));
    return ducks.map((duck,index)=>({duck,index,score:index===winnerIndex?0:motion[index]?.checkpoints.at(-1)??1})).sort((a,b)=>a.score-b.score||a.index-b.index);
  }
  function showPlacements(){
    const list=el('duckPlacementList');
    const batch=ymirBatch||itemBatch;
    let order=Array.isArray(race.placements)?race.placements:placements().map(({duck})=>duck);
    if(batch){
      const seen=new Set();
      order=order.filter(duck=>{
        if(seen.has(duck.id))return false;
        seen.add(duck.id);
        return true;
      });
    }
    list.replaceChildren(...order.map((duck,index)=>{
      const row=document.createElement('li');row.className='list-group-item d-flex align-items-center gap-2';
      if(batch){
        row.append(document.createTextNode(duck.member_name));
        const itemImage=el('duckItemImage');
        if(index<batch.copies&&itemImage.getAttribute('src')){
          const image=document.createElement('img');
          image.src=itemImage.src;
          image.alt=race.item_name;
          image.width=24;
          image.height=24;
          image.className='flex-shrink-0';
          row.append(image);
        }
      }else row.append(document.createTextNode(duck.member_name+' · Duck #'+duck.duck));
      if(index===0&&!batch){const icon=document.createElement('i');icon.className='fa-solid fa-trophy text-warning ms-2';icon.setAttribute('aria-hidden','true');row.append(icon);}
      return row;
    }));
    el('duckPlacements').hidden=false;
  }
  function placementKey(){return 'duck-race-placements:'+race.id;}
  function raceUrl(path){return new URL(path+'/?race='+encodeURIComponent(race.id),document.baseURI).href;}
  function resultCard(result,catalog){
    const item=catalog.find(entry=>entry.category===result.category&&entry.id===result.item_id);
    const outer=document.createElement('div');outer.className='col-12 col-md-6 col-xl-3';
    const card=document.createElement('div');card.className='card mb-0 h-100';outer.append(card);
    const header=document.createElement('div');header.className='card-header d-flex align-items-center gap-2 flex-wrap';card.append(header);
    if(item){const image=document.createElement('img');image.src=item.image;image.alt='';image.width=44;image.height=44;header.append(image);}
    const itemDetails=document.createElement('div');header.append(itemDetails);
    const title=document.createElement('strong');title.textContent=result.item_name;itemDetails.append(title);
    const time=document.createElement('small');time.className='d-block text-muted';
    time.textContent=new Date(result.completed_at).toLocaleString('en-GB',{timeZone:'Asia/Kuala_Lumpur',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:true})+' GMT+8';itemDetails.append(time);
    const body=document.createElement('div');body.className='card-body';card.append(body);
    const winnerDisplay=document.createElement('div');winnerDisplay.className='d-flex align-items-center gap-2';
    const trophy=document.createElement('i');trophy.className='fa-solid fa-trophy text-warning fs-3';trophy.setAttribute('aria-hidden','true');winnerDisplay.append(trophy);
    const winnerText=document.createElement('div');
    const label=document.createElement('small');label.className='d-block text-warning';label.textContent='WINNER';winnerText.append(label);
    const winner=document.createElement('div');winner.className='d-inline-flex align-items-center gap-2';
    const file=jobIcons[result.winner_class];
    if(file){const image=document.createElement('img');image.src=new URL('images/job/'+encodeURIComponent(file),document.baseURI).href;image.alt=result.winner_class;image.width=32;image.height=32;image.className='flex-shrink-0';winner.append(image);}
    const nameText=document.createElement('span');nameText.className='h3 mb-0';nameText.textContent=result.winner_name;winner.append(nameText);winnerText.append(winner);winnerDisplay.append(winnerText);body.append(winnerDisplay);
    let order=result.placements;
    if(result.batch_copies&&Array.isArray(order)){
      const seen=new Set();
      order=order.filter(entry=>{
        if(seen.has(entry.id))return false;
        seen.add(entry.id);
        return true;
      });
    }
    if(Array.isArray(order)&&order.length>1){
      const heading=document.createElement('div');heading.className='small text-muted mt-3 mb-2';heading.textContent='Other finishers';body.append(heading);
      const list=document.createElement('ol');list.className='list-group list-unstyled';
      order.slice(1).forEach((entry,index)=>{
        const row=document.createElement('li');row.className='list-group-item d-flex align-items-center gap-2';
        const number=document.createElement('span');number.textContent=(index+2)+'.';row.append(number);
        const file=jobIcons[entry.member_class];
        if(file){const image=document.createElement('img');image.src=new URL('images/job/'+encodeURIComponent(file),document.baseURI).href;image.alt=entry.member_class;image.width=24;image.height=24;image.className='flex-shrink-0';row.append(image);}
        const name=document.createElement('span');name.textContent=entry.member_name+' · Duck #'+entry.duck;row.append(name);
        list.append(row);
      });
      body.append(list);
    }
    return outer;
  }
  async function rpc(action){
    const {data,error}=await client.rpc('auction_duck_race',{p_action:action,p_id:race.id});
    if(error)throw error;
    return data;
  }
  function describe(){
    const catalog=JSON.parse(el('duckItemCatalog').textContent);
    const item=catalog.find(entry=>entry.category===race.category&&entry.id===race.item_id);
    if(item){el('duckItemImage').src=item.image;el('duckItemImage').alt=race.item_name;}
    el('duckItem').textContent=race.item_name;
    el('duckCounts').textContent=race.participants.length+' participants · '+ducks.length+' ducks';
    el('duckPanel').hidden=false;
  }
  function draw(){
    const canvas=el('duckCanvas'),ctx=canvas.getContext('2d');
    const visible=ducks;
    const width=Math.max(320,Math.floor(canvas.parentElement.clientWidth));
    if(canvas.width!==width)canvas.width=width;
    const finishX=width-48;
    const height=Math.max(160,visible.length*40+50);
    if(canvas.height!==height)canvas.height=height;
    const water=ctx.createLinearGradient(0,0,0,canvas.height);
    water.addColorStop(0,'#174a68');water.addColorStop(1,'#0b2f48');
    ctx.fillStyle=water;ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#153a50';ctx.fillRect(0,0,canvas.width,32);
    ctx.font='bold 12px sans-serif';ctx.fillStyle='#a9d7e8';
    ctx.fillText('START',22,21);ctx.fillText('FINISH',finishX-22,21);
    visible.forEach((_,i)=>{
      const top=32+i*40;
      ctx.fillStyle=i%2?'#17435d':'#1d5069';ctx.fillRect(0,top,canvas.width,40);
      ctx.strokeStyle='#6bb2cb55';ctx.beginPath();ctx.moveTo(0,top+39.5);ctx.lineTo(canvas.width,top+39.5);ctx.stroke();
      ctx.fillStyle='#c4ebf144';
      for(let wave=190;wave<finishX;wave+=120){
        ctx.beginPath();ctx.arc(wave+(i%2)*35,top+27,5,Math.PI,0);ctx.arc(wave+10+(i%2)*35,top+27,5,Math.PI,0);ctx.fill();
      }
    });
    ctx.strokeStyle='#d4ecf399';ctx.lineWidth=2;ctx.setLineDash([5,7]);
    for(const fraction of [0.25,0.5,0.75]){const marker=finishX*fraction;ctx.beginPath();ctx.moveTo(marker,32);ctx.lineTo(marker,canvas.height);ctx.stroke();}
    ctx.setLineDash([]);ctx.lineWidth=1;
    ctx.fillStyle='#e8f8ff';ctx.fillRect(finishX,32,12,canvas.height-32);
    for(let y=32;y<canvas.height;y+=20){ctx.fillStyle='#163246';ctx.fillRect(finishX+(Math.floor(y/20)%2)*6,y,6,20);}
    ctx.font='bold 14px sans-serif';
    const longestName=Math.max(0,...visible.map(duck=>ctx.measureText(duck.member_name+' #'+duck.duck).width));
    const startX=Math.min(Math.max(longestName+30,160),finishX-35);
    visible.forEach((duck,i)=>{
      const index=i;
      // Visual variation only. The database has already selected the winner.
      const distance=duckDistance(index);
      const y=52+i*40;
      ctx.font='bold 14px sans-serif';
      const label=duck.member_name+' #'+duck.duck;
      const labelWidth=ctx.measureText(label).width;
      const duckX=startX+distance*(finishX+16-startX);
      const sprite=duck.sprite||{color:duckColors[index%duckColors.length],accessory:'plain'};
      if(duckPath){
        ctx.save();ctx.translate(duckX+13,y);ctx.rotate(Math.sin(performance.now()/85+index)*0.16);ctx.scale(-1.3,1.3);ctx.translate(-12,-12);ctx.fillStyle=sprite.color;ctx.fill(duckPath);drawAccessory(ctx,sprite);ctx.restore();
      }else{ctx.font='24px sans-serif';ctx.fillStyle=sprite.color;ctx.fillText('🦆',duckX,y);}
      ctx.font='bold 14px sans-serif';ctx.fillStyle='#ffffff';
      ctx.fillText(label,duckX-labelWidth-10,y+5);
    });
  }
  function animateIdle(){
    if(idleAnimation||root.dataset.mode!=='race')return;
    idleAnimation=true;
    function frame(){if(!idleAnimation)return;if(!busy&&progress===0&&race)draw();requestAnimationFrame(frame);}
    requestAnimationFrame(frame);
  }
  async function finish(){
    status.textContent='Saving the race result…';
    const ordered=placements().map(({duck})=>({id:duck.id,member_name:duck.member_name,duck:duck.duck}));
    if(ymirBatch){
      const saved=await client.rpc('ymir_auction_batch',{p_action:'save_race',p_race:race.id,p_placements:ordered});
      if(saved.error)throw saved.error;
      race=saved.data;
    }else{
      race=await rpc('finish');
      if(!race.placements){
        const saved=await client.rpc('save_auction_duck_placements',{p_id:race.id,p_placements:ordered});
        if(saved.error)throw saved.error;
        race=await rpc('finish');
      }
    }
    sessionStorage.setItem(placementKey(),JSON.stringify(ducks.map(duck=>({id:duck.id,duck:duck.duck}))));
    status.textContent='Winner: '+race.winner.member_name;
    showPlacements();
    el('duckStart').hidden=true;el('duckRandomize').hidden=true;
  }
  async function run(){
    if(busy)return;
    busy=true;el('duckStart').hidden=true;
    try{
      if(progress>=1){await finish();return;}
      race=await rpc('start');
      randomizeMotion();
      el('duckRandomize').hidden=true;
      if(race.status==='completed'){
        progress=1;showTime(0);draw();await finish();return;
      }
      status.textContent='Race in progress…';
      await new Promise((resolve,reject)=>{
        const start=performance.now();
        function frame(now){
          try{
            progress=Math.min(1,(now-start)/raceDuration);
            showTime(raceDuration-(now-start));
            draw();
          }catch(error){reject(error);return;}
          if(progress<1)requestAnimationFrame(frame);else resolve();
        }
        requestAnimationFrame(frame);
      });
      status.textContent='Winner: '+race.winner.member_name;
      await finish();
    }catch(error){
      status.textContent=error.message||'Could not save the race. Try again to recover the same result.';
      el('duckStart').textContent=progress>=1?'Retry saving result':'Resume Race';
      el('duckStart').hidden=false;
    }finally{busy=false;}
  }
  async function boot(){
    try{
      const id=new URLSearchParams(location.search).get('race');
      if((root.dataset.mode==='race'||id)&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id||''))throw new Error('Enter a duck race from an auction item first.');
      const cfg=window.TITANIA_CONFIG||{};
      client=window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
      if(root.dataset.mode==='result'){
        jobIcons=await fetch(new URL('images/job/job-icons.json?v=sea-jobs-20261101',document.baseURI)).then(response=>response.ok?response.json():{}).catch(()=>({}));
        const response=await client.rpc('get_public_auction_duck_results',{p_id:id||null});
        if(response.error)throw response.error;
        const results=response.data||[];
        if(!id){
          const list=el('duckResultsList');
          const catalog=JSON.parse(el('duckItemCatalog').textContent);
          for(const result of results)list.append(resultCard(result,catalog));
          status.textContent=results.length?'':'No completed races yet.';
          list.hidden=false;
          return;
        }
        if(!results.length)throw new Error('Completed result not found.');
        const result=results[0];
        const catalog=JSON.parse(el('duckItemCatalog').textContent);
        el('duckPanel').append(resultCard(result,catalog));
        el('duckPanel').hidden=false;
        status.textContent='';
        return;
      }
      const user=await client.auth.getUser();
      if(user.error||!user.data.user)throw new Error('Sign in to Titania as an administrator first.');
      const profile=await client.from('profiles').select('role,approved').eq('id',user.data.user.id).single();
      if(profile.error||!profile.data?.approved||profile.data.role!=='admin')throw new Error('Approved administrator access is required.');
      if(root.dataset.mode==='result'&&!id){
        const results=await client.from('auction_duck_races').select('id,category,item_id,item_name,participants,winner,completed_at').eq('status','completed').order('completed_at',{ascending:false}).limit(100);
        if(results.error)throw results.error;
        const list=el('duckResultsList');
        const catalog=JSON.parse(el('duckItemCatalog').textContent);
        for(const result of results.data)list.append(resultCard(result,catalog));
        status.textContent=results.data.length?'Latest 100 completed races.':'No completed races yet.';
        list.hidden=false;
        return;
      }
      const result=await client.from('auction_duck_races').select('*').eq('id',id).single();
      if(result.error||!result.data)throw new Error('Race not found or access denied. Enter from the auction page.');
      race=result.data;
      if(race.category==='ymir'&&root.dataset.mode==='race'){
        const batches=await client.rpc('ymir_auction_batch',{p_action:'list'});
        if(batches.error)throw batches.error;
        ymirBatch=batches.data.find(batch=>batch.id===race.id);
      }else if(['card','accessory','relic'].includes(race.category)&&root.dataset.mode==='race'){
        const batches=await client.rpc('auction_item_batch',{p_action:'list',p_category:race.category,p_race:race.id});
        if(batches.error)throw batches.error;
        itemBatch=batches.data[0];
      }
      ducks=expand(race.participants);shuffleDucks();randomizeMotion();
      if(race.status==='cancelled')throw new Error('This race is outdated. Enter again from the auction page.');
      if(root.dataset.mode==='result'){
        if(race.status!=='completed')throw new Error('This race has not finished yet. Return to the race tab to complete it.');
        describe();
        el('duckWinner').textContent='🏆 '+race.winner.member_name+' · Duck #'+race.winner.duck;
        status.textContent='Completed '+new Date(race.completed_at).toLocaleString('en-GB',{timeZone:'Asia/Kuala_Lumpur'})+' GMT+8. Use the auction actions to receive or carry forward.';
        return;
      }
      if(race.status==='completed'){
        if(ymirBatch&&!race.placements)await finish();
        const saved=sessionStorage.getItem(placementKey());
        if(saved){try{const order=JSON.parse(saved);ducks.sort((a,b)=>order.findIndex(d=>d.id===a.id&&d.duck===a.duck)-order.findIndex(d=>d.id===b.id&&d.duck===b.duck));}catch(error){/* Keep the loaded order. */}}
        describe();progress=1;showTime(0);draw();el('duckRandomize').hidden=true;
        if(race.placements){
          showPlacements();status.textContent='Winner: '+race.winner.member_name;return;
        }
        status.textContent='Winner: '+race.winner.member_name+'. Retry saving to generate the missing finishing order.';
      }else{
        describe();showTime(raceDuration);draw();animateIdle();
        status.textContent=race.status==='running'?'An interrupted race is ready to resume with its saved outcome.':'Ready. Each duck has one chance to win.';
      }
      window.addEventListener('resize',draw);
      el('duckRandomize').addEventListener('click',()=>{if(busy||progress>0)return;shuffleDucks();randomizeMotion();draw();});
      el('duckStart').textContent=progress>=1?'Retry saving result':race.status==='running'?'Resume Race':'Start Race';
      el('duckStart').hidden=false;
      el('duckStart').addEventListener('click',async()=>{
        if(busy)return;
        if(!window.Swal){status.textContent='Confirmation could not load. Refresh and try again.';return;}
        const confirmation=await Swal.fire({...theme,title:progress>=1?'Save race result?':'Start Duck Race?',text:race.item_name+' · '+ducks.length+' ducks. Receive and carry-forward actions remain manual.',icon:'question',showCancelButton:true,confirmButtonText:progress>=1?'Save result':'Start Race',cancelButtonText:'Cancel',focusCancel:true});
        if(confirmation.isConfirmed)await run();
      });
    }catch(error){status.textContent=error.message||'Could not open the race.';}
  }
  boot();
})();
