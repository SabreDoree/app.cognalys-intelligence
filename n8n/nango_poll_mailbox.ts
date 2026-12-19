import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const start = trigger({ type: 'n8n-nodes-base.executeWorkflowTrigger', version: 1.1,
  config: { name: 'Recevoir une boîte Nango', parameters: { inputSource: 'passthrough' } } });
const validate = node({ type: 'n8n-nodes-base.code', version: 2,
  config: { name: 'Contrôler le rattachement', parameters: { jsCode: `
const x=$input.first().json;
if($input.all().length!==1 || !/^[a-f0-9]{64}$/.test(x.scope||'') ||
   !/^[A-Za-z0-9_-]{10,128}$/.test(x.ownerUid||'') ||
   typeof x.connectionId!=='string' || !x.connectionId || x.connectionId.length>200 ||
   !Number.isFinite(Date.parse(x.created||''))) throw Error('Boîte Nango invalide.');
return [{json:{scope:x.scope,ownerUid:x.ownerUid,connectionId:x.connectionId,created:x.created}}];` } } });
const profile = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2,
  config: { name: 'Profil Gmail', onError: 'continueRegularOutput', parameters: {
    authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
    url:'https://api.nango.dev/proxy/gmail/v1/users/me/profile',sendHeaders:true,
    headerParameters:{parameters:[{name:'Provider-Config-Key',value:'google-mail'},{name:'Connection-Id',value:expr("{{ $json.connectionId }}")}]},
    options:{timeout:15000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}}}
  } } });
const checkProfile = node({ type:'n8n-nodes-base.code',version:2,
  config:{name:'Vérifier le profil',parameters:{jsCode:`
const r=$input.first().json,x=$('Contrôler le rattachement').first().json;
const address=String(r.body?.emailAddress||'').trim().toLowerCase();
if(r.statusCode!==200 || !/^[^ @]+@[^ @]+[.][^ @]+$/.test(address)) throw Error('Profil Gmail indisponible.');
const mailboxId=address==='cognalysintelligence@gmail.com'?'gmail-cognalys-admin':address;
return [{json:{...x,mailboxAddress:address,mailboxId}}];`}}});
const cursor = node({ type:'n8n-nodes-base.dataTable',version:1,
  config:{name:'Lire le curseur',alwaysOutputData:true,parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'allConditions',filters:{conditions:[
    {keyName:'scope',keyValue:expr("{{ $json.scope }}")},
    {keyName:'kind',keyValue:'mail_cursor'},
    {keyName:'entity',keyValue:expr("{{ $json.connectionId }}")}
  ]},returnAll:true}}});
const scan = node({type:'n8n-nodes-base.code',version:2,
  config:{name:'Préparer la période',parameters:{jsCode:`
const x=$('Vérifier le profil').first().json, rows=$input.all().map(i=>i.json).filter(r=>r.kind==='mail_cursor'&&r.scope===x.scope&&r.entity===x.connectionId);
if(rows.length>1) throw Error('Curseur ambigu.');
let previous=0;
if(rows.length){try{previous=Number(JSON.parse(rows[0].payload).through)||0;}catch{throw Error('Curseur invalide.');}}
const created=Math.floor(Date.parse(x.created)/1000), now=Math.floor(Date.now()/1000), until=now-60;
if(!Number.isSafeInteger(created)||created<=0||previous<0||previous>now+60) throw Error('Horodatage invalide.');
const since=Math.max(created-120,(previous||created)-120);
return [{json:{...x,since,until,query:'after:'+since+' before:'+until+' -in:sent -in:drafts -in:spam -in:trash'}}];`}}});
const list = node({type:'n8n-nodes-base.httpRequest',version:4.2,
  config:{name:'Lister les nouveaux messages',onError:'continueRegularOutput',parameters:{
    authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
    url:'https://api.nango.dev/proxy/gmail/v1/users/me/messages',sendHeaders:true,
    headerParameters:{parameters:[{name:'Provider-Config-Key',value:'google-mail'},{name:'Connection-Id',value:expr("{{ $json.connectionId }}")}]},
    sendQuery:true,queryParameters:{parameters:[{name:'q',value:expr("{{ $json.query }}")},{name:'maxResults',value:'500'}]},
    options:{timeout:20000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}},
      pagination:{pagination:{paginationMode:'updateAParameterInEachRequest',parameters:{parameters:[{name:'pageToken',value:expr("{{ $response.body.nextPageToken || '' }}")}]},paginationCompleteWhen:'other',completeExpression:expr("{{ !$response.body.nextPageToken }}"),limitPagesFetched:true,maxRequests:20}}}
  }}});
const ids = node({type:'n8n-nodes-base.code',version:2,
  config:{name:'Préparer les identifiants',parameters:{jsCode:`
const x=$('Préparer la période').first().json,seen=new Set(),out=[];
const pages=$input.all();
for(const item of pages){const r=item.json;if(r.statusCode!==200 || !r.body || (r.body.messages!==undefined&&!Array.isArray(r.body.messages))) throw Error('Liste Gmail indisponible.');
 for(const m of r.body.messages||[]){if(typeof m.id!=='string'||!/^[a-f0-9]{8,64}$/i.test(m.id)) throw Error('ID Gmail invalide.');if(!seen.has(m.id)){seen.add(m.id);out.push({json:{gmailId:m.id,connectionId:x.connectionId}});}}
}
if(pages.length>=20&&pages.at(-1).json.body?.nextPageToken) throw Error('Trop de pages Gmail : curseur conservé.');
return out.length?out:[{json:{scanEmpty:true}}];`}}});
const hasMessage = ifElse({version:2.2,config:{name:'Message à lire ?',parameters:{conditions:{options:{caseSensitive:true,typeValidation:'strict',version:2},conditions:[{leftValue:expr("{{ $json.scanEmpty !== true }}"),operator:{type:'boolean',operation:'true',singleValue:true}}],combinator:'and'},options:{}}}});
const get = node({type:'n8n-nodes-base.httpRequest',version:4.2,
  config:{name:'Lire un message Gmail',onError:'continueRegularOutput',parameters:{
    authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
    url:expr("{{ 'https://api.nango.dev/proxy/gmail/v1/users/me/messages/' + encodeURIComponent($json.gmailId) }}"),
    sendHeaders:true,headerParameters:{parameters:[{name:'Provider-Config-Key',value:'google-mail'},{name:'Connection-Id',value:expr("{{ $json.connectionId }}")}]},
    sendQuery:true,queryParameters:{parameters:[{name:'format',value:'full'}]},
    options:{timeout:20000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}}}
  }}});
const parse = node({type:'n8n-nodes-base.code',version:2,
  config:{name:'Transmettre le message normalisé',parameters:{jsCode:`
const x=$('Préparer la période').first().json, metas=$('Préparer les identifiants').all();
const input=$input.all();return input.map((item,i)=>{
 const r=item.json,m=r.body,meta=metas[i]?.json;
 if(r.statusCode!==200||!m||m.id!==meta?.gmailId||!m.payload||!Array.isArray(m.payload.headers)) throw Error('Message Gmail incomplet.');
 const headers={};for(const h of m.payload.headers){if(typeof h.name==='string'&&typeof h.value==='string')headers[h.name.toLowerCase()]=h.value;}
 const decode=s=>{try{return Buffer.from(String(s||'').replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8');}catch{return '';}};
 let plain='',html='',attachments=0;
 const visit=p=>{if(p.filename)attachments++;const data=p.body?.data;if(data){if(p.mimeType==='text/plain'&&!plain)plain=decode(data);if(p.mimeType==='text/html'&&!html)html=decode(data);}for(const part of p.parts||[])visit(part);};visit(m.payload);
 const message={messageId:headers['message-id']||'gmail:'+m.id,from:headers.from||'',subject:headers.subject||'',text:plain,html,date:headers.date||new Date(Number(m.internalDate)||Date.now()).toISOString(),attachmentCount:attachments,headers,gmailId:m.id,threadId:m.threadId||''};
 return {json:{ownerUid:x.ownerUid,expectedScope:x.scope,mailboxId:x.mailboxId,mailboxAddress:x.mailboxAddress,message},pairedItem:{item:i}};
}).sort((a,b)=>Number(input[a.pairedItem.item].json.body.internalDate)-Number(input[b.pairedItem.item].json.body.internalDate));`}}});
const process = node({type:'n8n-nodes-base.executeWorkflow',version:1.3,
  config:{name:'Traiter dans le moteur existant',parameters:{workflowId:{__rl:true,mode:'id',value:'MnHiX9jSaI6GOGuK'},workflowInputs:{mappingMode:'passthrough',value:{}},mode:'each',options:{waitForSubWorkflow:true}}}});
const finish = node({type:'n8n-nodes-base.code',version:2,
  config:{name:'Avancer après traitement complet',parameters:{jsCode:`
const x=$('Préparer la période').first().json,items=$input.all();
if(!items.length) throw Error('Fin de collecte absente.');
if(items[0].json.scanEmpty!==true){const expected=$('Préparer les identifiants').all().length;if(items.length!==expected||items.some(i=>i.json.ok!==true)) throw Error('Collecte incomplète : curseur conservé.');}
return [{json:{scope:x.scope,kind:'mail_cursor',entity:x.connectionId,requestId:'',payload:JSON.stringify({through:x.until,mailboxAddress:x.mailboxAddress})}}];`}}});
const save = node({type:'n8n-nodes-base.dataTable',version:1,
  config:{name:'Enregistrer le curseur',parameters:{operation:'upsert',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'allConditions',filters:{conditions:[
    {keyName:'scope',keyValue:expr("{{ $json.scope }}")},{keyName:'kind',keyValue:'mail_cursor'},{keyName:'entity',keyValue:expr("{{ $json.entity }}")}
  ]},columns:{mappingMode:'defineBelow',value:{scope:expr("{{ $json.scope }}"),kind:expr("{{ $json.kind }}"),entity:expr("{{ $json.entity }}"),requestId:expr("{{ $json.requestId }}"),payload:expr("{{ $json.payload }}")},schema:[
    {id:'scope',displayName:'scope',type:'string',display:true,required:false},{id:'kind',displayName:'kind',type:'string',display:true,required:false},{id:'entity',displayName:'entity',type:'string',display:true,required:false},{id:'requestId',displayName:'requestId',type:'string',display:true,required:false},{id:'payload',displayName:'payload',type:'string',display:true,required:false}
  ]},options:{}}}});

export default workflow('cognalys-nango-mailbox','COGNALYS V2 - Gmail Nango - Collecter une boîte')
 .add(start).to(validate).to(profile).to(checkProfile).to(cursor).to(scan).to(list).to(ids)
 .to(hasMessage.onTrue(get.to(parse).to(process).to(finish)).onFalse(finish))
 .add(finish).to(save);
