import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

const schedule=trigger({type:'n8n-nodes-base.scheduleTrigger',version:1.3,config:{name:'Toutes les 15 minutes',parameters:{rule:{interval:[{field:'minutes',minutesInterval:15}]}}}});
const manual=trigger({type:'n8n-nodes-base.manualTrigger',version:1,config:{name:'Démarrer une collecte contrôlée'}});
const memberships=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les responsables actifs',parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'rGN4lPFNidKYXSDq'},returnAll:true}}});
const bindings=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les associations Gmail',executeOnce:true,alwaysOutputData:true,parameters:{"resource":"row","operation":"get","dataTableId":{"__rl":true,"mode":"id","value":"8aCc7MSHqBrdBtGH"},"matchType":"allConditions","filters":{"conditions":[{"keyName":"kind","keyValue":"mail_link"}]},"returnAll":true}}});
const connections=node({type:'n8n-nodes-base.httpRequest',version:4.2,config:{name:'Lister les connexions Nango',executeOnce:true,onError:'continueRegularOutput',parameters:{
 authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',url:'https://api.nango.dev/connections',sendQuery:true,
 queryParameters:{parameters:[{name:'tags[application]',value:'cognalys-mail'},{name:'limit',value:'100'}]},
 options:{timeout:15000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}},
 pagination:{pagination:{paginationMode:'updateAParameterInEachRequest',parameters:{parameters:[{name:'page',value:expr("{{ $pageCount }}")}]},paginationCompleteWhen:'other',completeExpression:expr("{{ ($response.body.connections || []).length < 100 }}"),limitPagesFetched:true,maxRequests:10}}}
}}});
const choose=node({type:'n8n-nodes-base.code',version:2,config:{name:'Une boîte par entreprise',parameters:{jsCode:`const links=new Map();
for(const row of $('Lire les associations Gmail').all().map(i=>i.json).filter(r=>r.kind==='mail_link'&&r.entity==='company').sort((a,b)=>a.id-b.id))links.set(row.scope,JSON.parse(row.payload).generation);

const pages=$input.all(),members=$('Lire les responsables actifs').all().map(i=>i.json);
const active=new Map();
for(const m of members){if(m.active===true&&(m.role||'manager')==='manager'&&/^[a-f0-9]{64}$/.test(m.scope||'')&&/^[A-Za-z0-9_-]{10,128}$/.test(m.uid||'')){
 const list=active.get(m.scope)||[];list.push(m.uid);active.set(m.scope,list);}}
const byScope=new Map();
for(const item of pages){const r=item.json;if(r.statusCode!==200||!Array.isArray(r.body?.connections))throw Error('Liste Nango indisponible.');
 for(const c of r.body.connections){const scope=c?.tags?.organization_id;
  if(c?.tags?.application!=='cognalys-mail'||c?.provider_config_key!=='google-mail'||!c?.connection_id||!/^[a-f0-9]{64}$/.test(scope||''))throw Error('Connexion Nango mal rattachée.');
  if(c.errors?.length||(c.tags.mail_generation||'')!==(links.get(scope)||''))continue;
  const list=byScope.get(scope)||[];list.push(c);byScope.set(scope,list);
 }}
if(pages.length>=10&&pages.at(-1).json.body?.connections?.length===100)throw Error('Pagination Nango incomplète.');
const out=[];
for(const [scope,list] of byScope){const managers=(active.get(scope)||[]).sort();if(!managers.length)continue;
 list.sort((a,b)=>Date.parse(b.created||0)-Date.parse(a.created||0)||String(b.connection_id).localeCompare(String(a.connection_id)));
 const selected=list[0];if(!Number.isFinite(Date.parse(selected.created||'')))throw Error('Date Nango absente.');
 out.push({json:{scope,ownerUid:managers[0],connectionId:selected.connection_id,created:selected.created,generation:links.get(scope)||''}});
}
return out;`}}});
const poll=node({type:'n8n-nodes-base.executeWorkflow',version:1.3,config:{name:'Collecter chaque boîte',parameters:{workflowId:{__rl:true,mode:'id',value:'KR3cjECnCO0C4Gcu'},workflowInputs:{mappingMode:'passthrough',value:{}},mode:'each',options:{waitForSubWorkflow:true}}}});

export default workflow('cognalys-nango-scheduler','COGNALYS V2 - Gmail Nango - Collecte entreprise')
 .add(schedule).to(memberships).to(bindings).to(connections).to(choose).to(poll)
 .add(manual).to(memberships);
