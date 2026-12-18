const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const publicDir = path.join(root, 'public');
const item = '11035024';
const members = ['Aster','Blaze','Coral','Dawn','Ember','Frost','Raven'].map(name => ({id:name,name,cls:'Knight',discord_linked:true}));
const race = '00000000-0000-4000-8000-000000000001';
let rows, receipts, actions, revision;
function reset(){
  rows = members.slice(1,6).filter(m=>!['Coral','Dawn'].includes(m.id)).map(m=>({id:m.id,member_id:m.id,member_name:m.name,ymir_id:item,created_at:new Date().toISOString(),ducks:1}));
  receipts = ['Aster','Coral','Dawn'].map(member_id=>({registration_id:member_id,member_id,ymir_id:item,status:'received',received_at:new Date().toISOString(),ducks:1}));
  actions=[]; revision=1;
}
reset();
function rpc(name,args){
  if(name==='get_public_auction_workflow')return {members,registrations:args.p_category==='ymir'?rows:[],revision};
  if(name==='ymir_auction_batch')return receipts.length===4?[]:[{id:race,item,copies:4,status:'completed',order:members.slice(0,6).map(m=>({id:m.id})),received:receipts.map(r=>r.registration_id)}];
  if(name==='get_member_ymir_history')return receipts.filter(r=>r.member_id===args.p_member_id);
  if(name==='get_auction_action_history')return actions;
  if(name==='undo_auction_action' && actions.length){reset();return true;}
  if(name==='record_ymir_outbid'||(name==='auction_admin_action'&&args.p_kind==='received')){
    const id=args.p_member||args.p_registration;
    if(receipts.length===4||receipts.some(r=>r.member_id===id))throw Error('This player or batch is already complete.');
    const reg=rows.find(r=>r.id===id);
    const now=new Date().toISOString();
    receipts.push({member_id:id,registration_id:id,ymir_id:item,status:'received',won_by_outbid:name==='record_ymir_outbid',batch_id:race,registered_at:reg?.created_at,received_at:now,ducks:reg?.ducks||0});
    rows=rows.filter(r=>r.id!==id);rows.forEach(r=>r.ducks++);revision++;
    actions=[{id:args.p_request,kind:'received',category:'ymir',item_id:item,member_name:id,created_at:now,admin_name:'Preview',can_undo:true}];
    return true;
  }
  if(name==='auction_duck_results'||/^get_member_.*_history$/.test(name))return [];
  throw Error('This preview covers Ymir receipts and undo.');
}
const mock=`window.TITANIA_CONFIG={supabaseUrl:'preview',supabasePublishableKey:'preview',auctionWorkflow:true};
window.supabase={createClient:()=>({auth:{getUser:async()=>({data:{user:{id:'demo'}}})},from(table){
const result={data:table==='profiles'?{approved:true,role:'admin'}:table==='planner_state'?{state:{roster:${JSON.stringify(members)}}}:[]};
const query={select(){return this},eq(){return this},single(){return result},order(){return result},maybeSingle(){return result}};return query},
rpc:async(name,args)=>(await fetch('/rpc',{method:'POST',body:JSON.stringify({name,args:args||{}})})).json()})};`;
const types={'.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.webp':'image/webp','.svg':'image/svg+xml','.png':'image/png'};
http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');
    res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/rpc'&&req.method==='POST'){
      let body='';for await(const part of req)body+=part;
      const {name,args}=JSON.parse(body);
      try{res.end(JSON.stringify({data:rpc(name,args)}));}catch(e){res.end(JSON.stringify({error:{message:e.message}}));}return;
    }
    if(['/','/auction','/member'].includes(url.pathname)){
      const profile=url.pathname==='/member';
      if(!profile)reset();
      let html=fs.readFileSync(path.join(root,'storage/app/pages',profile?'member':'auction','index.html'),'utf8');
      html=html.replace(/<base href="[^"]+"/,'<base href="/"').replaceAll('https://example.github.io/titaniaronw/','/');
      html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,tag=>{
        if(/src="[^"]*vendor\/supabase\//.test(tag))return '<script>'+mock+'</script>';
        if(/window\.TITANIA_CONFIG\s*=|src="[^"]*(?:\/config\.js|titania-layout\.js|user-activity\.js|member-attendance\.js|member-discord\.js)/.test(tag))return '';
        return tag;
      });
      const notice='<div class="alert alert-info">Dummy auction · Refresh the auction page to reset. Try <a href="/member?id=Raven#memberYmirHistory">Raven (unregistered)</a> or <a href="/member?id=Frost#memberYmirHistory">Frost (registered)</a>.</div>';
      html=html.replace(/(<main\b[^>]*>)/, '$1'+notice);
      if(!profile)html=html.replace('</body>',"<script>document.addEventListener('DOMContentLoaded',()=>{document.getElementById('auctionYmirTab').click();document.getElementById('ymirRegistrations').scrollIntoView()})</script></body>");
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy',"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
      res.end(html);return;
    }
    const file=path.resolve(publicDir,'.'+url.pathname);
    const type=types[path.extname(file)];
    if(!file.startsWith(publicDir+path.sep)||!type||!fs.existsSync(file)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',type);fs.createReadStream(file).pipe(res);
  }catch(e){res.writeHead(500).end('Preview failed.');}
}).listen(8016,'127.0.0.1');
