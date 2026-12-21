import { workflow, node, trigger, expr, newCredential } from '@n8n/workflow-sdk';

const schedule=trigger({type:'n8n-nodes-base.scheduleTrigger',version:1.3,config:{name:'Vérifier les signaux Gmail',parameters:{"rule":{"interval":[{"field":"cronExpression","expression":"*/15 * * * * *"}]}}}});
const manual=trigger({type:'n8n-nodes-base.manualTrigger',version:1,config:{name:'Démarrer une collecte contrôlée'}});
const memberships=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les responsables actifs',parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'rGN4lPFNidKYXSDq'},returnAll:true}}});
const bindings=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les associations Gmail',executeOnce:true,alwaysOutputData:true,parameters:{"resource":"row","operation":"get","dataTableId":{"__rl":true,"mode":"id","value":"8aCc7MSHqBrdBtGH"},"matchType":"anyCondition","filters":{"conditions":[{"keyName":"kind","keyValue":"mail_link"},{"keyName":"kind","keyValue":"mail_signal"},{"keyName":"kind","keyValue":"mail_cursor"}]},"returnAll":true}}});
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
  if(c?.tags?.application!=='cognalys-mail'||c?.provider_config_key!=='google-mail'||!c?.connection_id||!/^[a-f0-9]{64}$/.test(scope||''))continue;
  if(c.errors?.length||(c.tags.mail_generation||'')!==(links.get(scope)||''))continue;
  const list=byScope.get(scope)||[];list.push(c);byScope.set(scope,list);
 }}
if(pages.length>=10&&pages.at(-1).json.body?.connections?.length===100)throw Error('Pagination Nango incomplète.');
const due=$('Planifier la relève ciblée').first().json;
const out=[];
for(const [scope,list] of byScope){const managers=(active.get(scope)||[]).sort();if(!managers.length)continue;
 list.sort((a,b)=>Date.parse(b.created||0)-Date.parse(a.created||0)||String(b.connection_id).localeCompare(String(a.connection_id)));
 const selected=list[0];if(!Number.isFinite(Date.parse(selected.created||'')))continue;
 const key='id:'+selected.connection_id;
 if(!due.manual&&!due.wake.includes(key)&&(!due.minute||Date.now()-(due.checked[key]||0)<30000))continue;
 out.push({json:{scope,ownerUid:managers[0],connectionId:selected.connection_id,created:selected.created,generation:links.get(scope)||''}});
}
return out;`}}});
const poll=node({type:'n8n-nodes-base.executeWorkflow',version:1.3,config:{name:'Collecter chaque boîte',onError:'continueRegularOutput',parameters:{workflowId:{__rl:true,mode:'id',value:'KR3cjECnCO0C4Gcu'},workflowInputs:{mappingMode:'passthrough',value:{}},mode:'each',options:{waitForSubWorkflow:true}}}});

const incoming=trigger({type:'n8n-nodes-base.webhook',version:2.1,config:{name:"Notification Nango Gmail",parameters:{"httpMethod":"POST","path":"cognalys/v2/nango-gmail-sync","responseMode":"responseNode","options":{"rawBody":true}}}});
const mac=node({type:'n8n-nodes-base.crypto',version:2,config:{name:"Vérifier la signature Nango",parameters:{"action":"hmac","binaryData":true,"binaryPropertyName":"data","type":"SHA256","dataPropertyName":"computedMac","encoding":"hex"},credentials:{crypto:newCredential('Cognalys - Nango Webhook')}}});
const check=node({type:'n8n-nodes-base.code',version:2,config:{name:"Filtrer les nouveaux messages Nango",parameters:{"jsCode":"const j=$input.first().json;\nconst sig=j.headers?.['x-nango-hmac-sha256'],mac=j.computedMac;\nconst reject=[{json:{status:401}}],ignore=[{json:{status:200}}];\nif(typeof sig!=='string'||!/^[a-f0-9]{64}$/.test(sig)||typeof mac!=='string'||mac.length!==64)return reject;\nlet diff=0;\nfor(let i=0;i<64;i++)diff|=sig.charCodeAt(i)^mac.charCodeAt(i);\nif(diff!==0)return reject;\nconst b=j.body;\nif(b?.from!=='nango'||b.type!=='sync'||b.success!==true||b.providerConfigKey!=='google-mail'||b.syncName!=='messages'||b.syncType!=='INCREMENTAL')return ignore;\nconst t=Date.parse(b.modifiedAfter),now=Date.now();\nif(!Number.isFinite(t)||t<now-900000||t>now+60000||!Number.isSafeInteger(b.responseResults?.added)||b.responseResults.added<1||typeof b.connectionId!=='string'||!b.connectionId||b.connectionId.length>255)return ignore;\nreturn [{json:{status:200,entity:b.connectionId,payload:JSON.stringify({signalAt:t})}}];"}}});
const ack=node({type:'n8n-nodes-base.respondToWebhook',version:1.5,config:{name:"Accuser réception Nango",parameters:{"respondWith":"noData","options":{"responseCode":expr("{{ $json.status }}")}}}});
const gate=node({type:'n8n-nodes-base.code',version:2,config:{name:"Conserver les signaux utiles",parameters:{"jsCode":"return $input.all().filter(i=>i.json.status===200&&i.json.entity&&i.json.payload);"}}});
const signal=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:"Mémoriser le dernier signal",parameters:{"operation":"upsert","dataTableId":{"__rl":true,"mode":"id","value":"8aCc7MSHqBrdBtGH"},"matchType":"allConditions","filters":{"conditions":[{"keyName":"scope","keyValue":"nango-signals"},{"keyName":"kind","keyValue":"mail_signal"},{"keyName":"entity","keyValue":expr("{{ $json.entity }}")}]},"columns":{"mappingMode":"defineBelow","value":{"scope":"nango-signals","kind":"mail_signal","entity":expr("{{ $json.entity }}"),"requestId":"","payload":expr("{{ $json.payload }}")},"schema":[{"id":"scope","displayName":"scope","type":"string","display":true,"required":false},{"id":"kind","displayName":"kind","type":"string","display":true,"required":false},{"id":"entity","displayName":"entity","type":"string","display":true,"required":false},{"id":"requestId","displayName":"requestId","type":"string","display":true,"required":false},{"id":"payload","displayName":"payload","type":"string","display":true,"required":false}]},"options":{},"resource":"row"}}});
const due=node({type:'n8n-nodes-base.code',version:2,config:{name:"Planifier la relève ciblée",parameters:{"jsCode":"const manual=$('Démarrer une collecte contrôlée').isExecuted;\nconst tick=manual?0:Date.parse($('Vérifier les signaux Gmail').first().json.timestamp);\nconst minute=manual||!Number.isFinite(tick)||new Date(tick).getUTCSeconds()<15;\nconst signals={},checked={},now=Date.now();\nfor(const {json:r} of $input.all()){\n if(!r.entity||!['mail_cursor','mail_signal'].includes(r.kind))continue;\n const d=JSON.parse(r.payload),key='id:'+r.entity;\n if(r.kind==='mail_signal'&&r.scope==='nango-signals'&&Number.isFinite(d.signalAt)){\n   const received=Date.parse(r.updatedAt||r.createdAt);\n   signals[key]=Math.max(signals[key]||0,Number.isFinite(received)?received:d.signalAt);\n }\n if(r.kind==='mail_cursor'&&!d.partial)checked[key]=Math.max(checked[key]||0,Number(d.checkedAt)||0);\n}\nconst wake=Object.keys(signals).filter(k=>signals[k]>(checked[k]||0)&&now-signals[k]<15000);\nif(!minute&&!wake.length)return [];\nreturn [{json:{manual,minute,wake,checked}}];"}}});

export default workflow('cognalys-nango-scheduler','COGNALYS V2 - Gmail Nango - Collecte entreprise')
 .add(schedule).to(memberships).to(bindings).to(due).to(connections).to(choose).to(poll)
 .add(manual).to(memberships)
 .add(incoming).to(mac).to(check).to(ack).to(gate).to(signal);
