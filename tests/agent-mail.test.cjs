const {test}=require('node:test');
const assert=require('node:assert/strict');
const flow=require('../n8n/agent-mail.workflow.json');
const scope='a'.repeat(64), uid='manager-demo';
const account={authenticated:true,authorized:true,role:'manager',scope,uid};
const ok={statusCode:200,body:{connections:[]}};
function run(name,data,actor=account,action='connect'){
  const program=flow.nodes.find(n=>n.name===name).parameters.jsCode;
  const input=json=>({first:()=>({json})});
  const get=n=>input(n==='Agent Mail'?{body:{action,expectedScope:scope,scope:'b'.repeat(64),uid:'spoof',connectionId:'spoof'}}:{...actor,action});
  return new Function('$input','$',program)(input(data),get)[0].json;
}
for(const change of [{scope:'b'.repeat(64)},{role:'viewer'},{role:'member'},{role:null},{authenticated:false},{authorized:false},{uid:''},{scope:''}]){
  test('refuser '+JSON.stringify(change),()=>assert.equal(run('Autoriser le responsable',{...account,...change}).ok,false));
}
test('utiliser exclusivement le compte vérifié',()=>{
  assert.deepEqual(run('Autoriser le responsable',account),{allowed:true,action:'connect',scope,uid});
  assert.equal(run('Autoriser le responsable',account,account,'delete').ok,false);
  const x=run('Vérifier le rattachement',ok);
  assert.deepEqual(x.payload,{allowed_integrations:['google-mail'],tags:{end_user_id:uid,organization_id:scope,application:'cognalys-mail'}});
  assert.deepEqual(run('Vérifier le rattachement',ok,account,'status'),{ok:true,connected:false});
});
const c={connection_id:'nango-id',tags:{organization_id:scope,application:'cognalys-mail'},provider_config_key:'google-mail'};
const status=connections=>run('Vérifier le rattachement',{statusCode:200,body:{connections}});
test('bloquer les rattachements ambigus, révoqués et étrangers',()=>{
  for(const list of [[c,c],[{...c,tags:{...c.tags,organization_id:'b'.repeat(64)}}],[{...c,errors:[{type:'auth'}]}],[{...c,provider_config_key:'other'}]]) assert.equal(status(list).ok,false);
  assert.deepEqual(status([c]),{ok:true,connected:true});
  assert.equal(run('Vérifier le rattachement',{statusCode:401,body:{connections:[]}}).ok,false);
});
test('ne renvoyer que le lien temporaire et bloquer les redirections externes',()=>{
 const link=connect_link=>run('Retourner le lien temporaire',{statusCode:201,body:{data:{connect_link,token:'private'}}});
 const demo='https://connect.nango.dev/demo';
 assert.deepEqual(link(demo),{ok:true,connected:false,connectLink:demo});
 for(const value of ['javascript:alert(1)','https://connect.nango.dev.evil.invalid/a','https://connect.nango.dev@evil.invalid/a','http://connect.nango.dev/a',null]) assert.equal(link(value).ok,false);
});
test('vérifier le graphe et les secrets',()=>{
 assert.equal(flow.active,false);
 for(const n of flow.nodes){
  if(n.type.endsWith('.httpRequest')){
   assert.equal(new URL(n.parameters.url).origin,'https://api.nango.dev');
   assert.equal(n.parameters.genericAuthType,'httpHeaderAuth');
   assert.equal(n.parameters.options.redirect.redirect.followRedirects,false);
  }
  for(const edges of flow.connections[n.name]?.main||[]) for(const e of edges)assert.ok(flow.nodes.some(m=>m.name===e.node));
 }
 assert.doesNotMatch(JSON.stringify(flow),/Bearer |imapTrigger|imap.gmail.com/i);
});

function ui(role='manager') {
 const vm=require('node:vm'),fs=require('node:fs');
 const events={},message={},attrs={},button={dataset:{mailAction:'connect'},closest:()=>panel};
 const panel={isConnected:true,querySelector:k=>k.includes('status')?message:button,
   querySelectorAll:()=>[button],getAttribute:k=>attrs[k],setAttribute:(k,v)=>attrs[k]=v};
 const location={replace:url=>location.url=url,assign:url=>location.fallback=url};
 const popup={location,document:{body:{}},close(){this.closed=true}};
 const listen=(k,f)=>events[k]=f;
 const ctx={URL,queueMicrotask:fn=>events.mount=fn,document:{addEventListener:listen,querySelector:()=>panel},
   window:{addEventListener:listen,open:()=>popup,location},
   CognalysAuth:{state:{user:{uid},access:{...account,role}}},QuoteAPI:{}};
 vm.createContext(ctx);
 for(const name of ['icons','agent-mail','views'])vm.runInContext(fs.readFileSync(__dirname+'/../assets/'+name+'.js','utf8'),ctx);
 const html=vm.runInContext("Views.coming('mail')",ctx);
 async function click(result,action='connect'){
   ctx.QuoteAPI.request=async(route,body)=>{
     assert.equal(route,'mail/connect');assert.equal(body.action,action);
     return typeof result==='function'?result():result;
   };
   button.dataset.mailAction=action;
   events.click({target:{closest:()=>button}});
   await new Promise(resolve=>setImmediate(resolve));
 }
 return {ctx,events,html,button,message,popup,location,click};
}
const link={ok:true,connectLink:'https://connect.nango.dev/demo'};
test('bouton Responsable et fenêtre isolée',async()=>{
 const x=ui();assert.match(x.html,/Connecter ma boîte mail/);assert.doesNotMatch(x.html,/Prochainement/);
 assert.doesNotMatch(ui('viewer').html,/data-mail-action/);
 await x.click(link);assert.equal(x.location.url,link.connectLink);assert.equal(x.popup.opener,null);
 await x.click({ok:true,connected:false},'status');assert.match(x.message.textContent,/Aucune boîte/);
 await x.click({ok:true,connected:true},'status');assert.equal(x.button.hidden,true);
});
test('refuser un lien externe ou un changement de société',async()=>{
 const x=ui();await x.click({...link,connectLink:'https://connect.nango.dev.evil.invalid/'});
 assert.equal(x.location.url,undefined);assert.equal(x.popup.closed,true);
 const y=ui();await y.click(()=>{y.ctx.CognalysAuth.state.access.scope='b'.repeat(64);return link});
 assert.equal(y.location.url,undefined);assert.equal(y.popup.closed,true);
});
test('fenêtre bloquée ou fermée avant la réponse',async()=>{
 const x=ui();x.ctx.window.open=()=>null;await x.click(link);assert.equal(x.location.fallback,link.connectLink);
 const y=ui();y.popup.closed=true;await y.click(link);assert.match(y.message.textContent,/annulée/);
});
test('indisponibilité sans divulguer les erreurs du serveur',async()=>{
 const x=ui();await x.click(()=>{throw Error('détail confidentiel')});
 assert.equal(x.button.disabled,false);assert.equal(x.popup.closed,true);
 assert.match(x.message.textContent,/indisponible/);assert.doesNotMatch(x.message.textContent,/confidentiel/);
});

test('bloquer la connexion tant que le serveur ne répond pas',async()=>{
 const x=ui();x.ctx.QuoteAPI.request=async()=>{throw Error()};x.events.mount();
 await new Promise(resolve=>setImmediate(resolve));assert.equal(x.button.disabled,true);
 await x.click({ok:true,connected:false},'status');assert.equal(x.button.disabled,false);
});
