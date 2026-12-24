const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/js/auction.js','utf8');
const unbidDeclaration=source.match(/^  const unbidValue=.*$/m)[0];
const template=unbidDeclaration+'\n'+source.slice(source.indexOf('  function optionTemplate('),source.indexOf('  function dropdowns('));
for(const prefix of ['auction','accessory','relic','ymir']){
  test(prefix+' player dropdown shows No Discord only for unlinked members',()=>{
    const member={id:'m1',name:'Player',cls:'Knight',discord_linked:false};
    const node=()=>({children:[],classList:{add(){}},setAttribute(){},appendChild(child){this.children.push(child);}});
    const context={document:{createElement:node},el:id=>({id:id.replace(/^auction/,prefix)}),members:[member],iconMap:{Knight:'knight.webp'},relic:prefix==='relic'};
    vm.createContext(context);vm.runInContext(template,context);
    const option={id:'m1',text:'Player',element:{parentElement:{id:prefix+'Player'}}};
    const unlinked=context.optionTemplate(option);
    for(const id of [prefix+'Player',prefix+'BanPlayer','']){
      const row=context.optionTemplate({...option,element:{parentElement:{id}}});
      assert.equal(row.className,'select2-player','Use the shared job-icon spacing in every player picker');
      assert.equal(row.children[0].src,'./images/job/knight.webp');
    }
    assert.ok(unlinked.children.some(child=>child.textContent==='No Discord'&&child.className.includes('bg-danger')));
    member.discord_linked=true;
    assert.equal(context.optionTemplate(option).children.some(child=>child.textContent==='No Discord'),false);
    const unbid=context.optionTemplate({id:'item-unbid',text:'ITEM UNBID'});
    assert.ok(unbid.children[0].className.includes('fa-ban'));
    assert.equal(unbid.children[1].textContent,'ITEM UNBID');
  });
}
