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
return [{json:{expectedMailbox:x.expectedMailbox||'',scope:x.scope,ownerUid:x.ownerUid,connectionId:x.connectionId,created:x.created,generation:x.generation||''}}];` } } });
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
if(x.expectedMailbox&&address!==x.expectedMailbox)throw Error('La boîte a changé. Vérifiez la connexion Gmail.');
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
let saved={};
if(rows.length){try{saved=JSON.parse(rows[0].payload);}catch{throw Error('Curseur invalide.');}}
const same=saved.mailboxAddress===x.mailboxAddress&&(saved.generation||'')===(x.generation||'');
const previous=same?Number(saved.through)||0:0;
const processedIds=same?[...(saved.labelled||[]),...(saved.pending||[])]:[];
const created=Math.floor(Date.parse(x.created)/1000), now=Math.floor(Date.now()/1000), until=now;
if(!Number.isSafeInteger(created)||created<=0||previous<0||previous>now+60) throw Error('Horodatage invalide.');
const since=Math.max(created-120,(previous||created)-120);
return [{json:{...x,since,until,processedIds,query:'after:'+since+' before:'+until+' -in:sent -in:drafts -in:spam -in:trash'}}];`}}});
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
const x=$('Préparer la période').first().json,seen=new Set(x.processedIds||[]),out=[];
const pages=$input.all();
for(const item of pages){const r=item.json;if(r.statusCode!==200 || !r.body || (r.body.messages!==undefined&&!Array.isArray(r.body.messages))) throw Error('Liste Gmail indisponible.');
 for(const m of r.body.messages||[]){if(typeof m.id!=='string'||!/^[a-f0-9]{8,64}$/i.test(m.id)) throw Error('ID Gmail invalide.');if(!/^[a-f0-9]{8,64}$/i.test(m.threadId||''))throw Error('Fil Gmail invalide.');if(!seen.has(m.id)){seen.add(m.id);out.push({json:{gmailId:m.id,threadId:m.threadId,connectionId:x.connectionId}});}}
}
if(pages.length>=20&&pages.at(-1).json.body?.nextPageToken) throw Error('Trop de pages Gmail : curseur conservé.');
return out.length?out:[{json:{scanEmpty:true}}];`}}});
const hasMessage = ifElse({version:2.2,config:{name:'Message à lire ?',parameters:{conditions:{options:{caseSensitive:true,typeValidation:'strict',version:2},conditions:[{leftValue:expr("{{ $json.scanEmpty !== true }}"),operator:{type:'boolean',operation:'true',singleValue:true}}],combinator:'and'},options:{}}}});
const get = node({type:'n8n-nodes-base.httpRequest',version:4.2,
  config:{name:'Lire un message Gmail',onError:'continueRegularOutput',parameters:{
    authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
    url:expr("{{ 'https://api.nango.dev/proxy/gmail/v1/users/me/threads/' + encodeURIComponent($json.threadId) }}"),
    sendHeaders:true,headerParameters:{parameters:[{name:'Provider-Config-Key',value:'google-mail'},{name:'Connection-Id',value:expr("{{ $json.connectionId }}")}]},
    sendQuery:true,queryParameters:{parameters:[{name:'format',value:'full'}]},
    options:{timeout:20000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}}}
  }}});
const parse = node({type:'n8n-nodes-base.code',version:2,
  config:{name:'Transmettre le message normalisé',parameters:{jsCode:`const x=$('Préparer la période').first().json, metas=$('Préparer les identifiants').all();
const read=m=>{
 const headers={};
 for(const h of m.payload?.headers||[])if(typeof h.name==='string'&&typeof h.value==='string')headers[h.name.toLowerCase()]=h.value;
 const decode=s=>{try{return Buffer.from(s,'base64url').toString('utf8');}catch{return '';}};
 let plain='',html='',attachments=0;
 const visit=p=>{
  const disposition=(p.headers||[]).find(h=>h.name?.toLowerCase()==='content-disposition')?.value||'';
  if(p.filename||/^attachment/i.test(disposition)){
   if(!(/^inline/i.test(disposition)&&/^image\\//i.test(p.mimeType)&&p.headers?.some(h=>h.name?.toLowerCase()==='content-id')))attachments++;
   return;
  }
  if(p.body?.data){if(p.mimeType==='text/plain'&&!plain)plain=decode(p.body.data);if(p.mimeType==='text/html'&&!html)html=decode(p.body.data);}
  for(const part of p.parts||[])visit(part);
 };
 if(m.payload)visit(m.payload);
 const text=plain||html.replace(/<(script|style)\\b[^>]*>[\\s\\S]*?<\\/\\1>/gi,' ').replace(/<br\\s*\\/?>|<\\/p>/gi,'\\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&');
 return {headers,text,attachments};
};
const sender=s=>String(s||'').match(/[^\\s<>;,]+@[^\\s<>;,]+\\.[^\\s<>;,]+/)?.[0]?.toLowerCase();
const input=$input.all();
if(input.length!==metas.length)throw Error('Réponse Gmail incomplète.');
return input.map(({json:r},i)=>{
 const meta=metas[i].json,thread=r.body;
 if(r.statusCode!==200||thread?.id!==meta.threadId||!Array.isArray(thread.messages))throw Error('Fil Gmail indisponible.');
 const messages=thread.messages.filter(m=>m.threadId===meta.threadId&&!m.labelIds?.includes('DRAFT')).sort((a,b)=>Number(a.internalDate)-Number(b.internalDate));
 const index=messages.findIndex(m=>m.id===meta.gmailId),m=messages[index];
 if(!m?.payload?.headers)throw Error('Message Gmail incomplet.');
 const {headers,text,attachments}=read(m),from=sender(headers.from);
 const timeline=[];let size=0,partial=false;
 for(const earlier of messages.slice(0,index)){
  if(earlier.labelIds?.some(l=>l==='SPAM'||l==='TRASH')){partial=true;continue;}
  const old=read(earlier),sent=earlier.labelIds?.includes('SENT')===true;
  if(!sent&&sender(old.headers.from)!==from){partial=true;continue;}
  const body=old.text.split(/\\n(?:On .{1,300} wrote:|Le .{1,300} a écrit\\s*:|>{1,3}\\s|[- ]{3,}(?:Original Message|Message d'origine))/i)[0].trim();
  if(!body||size+body.length>24000||timeline.length>=60){partial=true;continue;}
  timeline.push({sent,text:body});size+=body.length;
 }
 const message={messageId:headers['message-id']||'gmail:'+m.id,from:headers.from||'',subject:headers.subject||'',text,date:headers.date||new Date(Number(m.internalDate)||Date.now()).toISOString(),attachmentCount:attachments,headers,gmailId:m.id,threadId:m.threadId,timeline,partial,superseded:index!==messages.length-1,receivedMs:Number(m.internalDate)};
 return {json:{generation:x.generation,ownerUid:x.ownerUid,expectedScope:x.scope,mailboxId:x.mailboxId,mailboxAddress:x.mailboxAddress,message},pairedItem:{item:i}};
}).sort((a,b)=>a.json.message.receivedMs-b.json.message.receivedMs);`}}});
const process = node({type:'n8n-nodes-base.executeWorkflow',version:1.3,
  config:{name:'Traiter dans le moteur existant',alwaysOutputData:true,onError:'continueRegularOutput',parameters:{workflowId:{__rl:true,mode:'id',value:'MnHiX9jSaI6GOGuK'},workflowInputs:{mappingMode:'passthrough',value:{}},mode:'each',options:{waitForSubWorkflow:true}}}});
const finish = node({type:'n8n-nodes-base.code',version:2,
  config:{name:'Avancer après traitement complet',parameters:{jsCode:`
const x=$('Préparer la période').first().json,items=$input.all();
if(!items.length) throw Error('Fin de collecte absente.');
const empty=items[0].json.scanEmpty===true;
const expected=empty?0:$('Préparer les identifiants').all().length;
const processed=items.filter(i=>i.json.ok===true);
const partial=processed.length!==expected;
const old=$('Lire le curseur').all().map(i=>i.json).find(r=>r.scope===x.scope&&r.entity===x.connectionId&&r.kind==='mail_cursor');
const saved=old?JSON.parse(old.payload):{};
const same=saved.mailboxAddress===x.mailboxAddress&&(saved.generation||'')===(x.generation||'');
const done=new Set(same?saved.labelled||[]:[]);
const pending=new Set(same?saved.pending||[]:[]);
const kinds=same?{...saved.pendingKinds}:{};
for(const i of processed){
 const {gmailId,quoteFlag,labelKind}=i.json;
 const kind=labelKind||(quoteFlag?'quote':'');
 if(!['quote','info','check','advertising','spam','other'].includes(kind)||!/^[a-f0-9]{8,64}$/i.test(gmailId)||done.has(gmailId))continue;
 pending.add(gmailId);kinds[gmailId]=kind;
}
return [{json:{scope:x.scope,kind:'mail_cursor',entity:x.connectionId,requestId:'',payload:JSON.stringify({through:partial?(same?saved.through:0):x.until,partial,attemptAt:Date.now(),created:x.created,generation:x.generation||'',mailboxId:x.mailboxId,checkedAt:partial?(same?saved.checkedAt:0):Date.now(),labelVersion:3,pendingKinds:kinds,labelReady:same&&saved.labelVersion===3&&saved.labelReady===true,mailboxAddress:x.mailboxAddress,pending:[...pending],labelled:[...done].slice(-300)})}}];`}}});
const save = node({type:'n8n-nodes-base.dataTable',version:1,
  config:{name:'Enregistrer le curseur',parameters:{operation:'upsert',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'allConditions',filters:{conditions:[
    {keyName:'scope',keyValue:expr("{{ $json.scope }}")},{keyName:'kind',keyValue:'mail_cursor'},{keyName:'entity',keyValue:expr("{{ $json.entity }}")}
  ]},columns:{mappingMode:'defineBelow',value:{scope:expr("{{ $json.scope }}"),kind:expr("{{ $json.kind }}"),entity:expr("{{ $json.entity }}"),requestId:expr("{{ $json.requestId }}"),payload:expr("{{ $json.payload }}")},schema:[
    {id:'scope',displayName:'scope',type:'string',display:true,required:false},{id:'kind',displayName:'kind',type:'string',display:true,required:false},{id:'entity',displayName:'entity',type:'string',display:true,required:false},{id:'requestId',displayName:'requestId',type:'string',display:true,required:false},{id:'payload',displayName:'payload',type:'string',display:true,required:false}
  ]},options:{}}}});

const hasLabels = ifElse({version:2.2,config:{name:"Demandes à marquer ?",parameters:{conditions:{options:{caseSensitive:true,typeValidation:"strict",version:2},conditions:[{leftValue:expr("{{ !JSON.parse($json.payload).labelReady || JSON.parse($json.payload).pending.length > 0 }}"),operator:{type:"boolean",operation:"true",singleValue:true}}],combinator:"and"},options:{}}}});
const listLabels = node({type:"n8n-nodes-base.httpRequest",version:4.2,config:{name:"Lire les libellés Gmail",onError:'continueRegularOutput',retryOnFail:false,parameters:{authentication:"genericCredentialType",genericAuthType:"httpHeaderAuth",url:"https://api.nango.dev/proxy/gmail/v1/users/me/labels",sendHeaders:true,headerParameters:{parameters:[{name:"Provider-Config-Key",value:"google-mail"},{name:"Connection-Id",value:expr("{{ $('Préparer la période').first().json.connectionId }}")}]},options:{timeout:15000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:"json"}}}}}});
const locate = node({type:"n8n-nodes-base.code",version:2,config:{name:"Identifier le libellé",parameters:{jsCode:`const r=$input.first().json;
const valid=r.statusCode===200&&Array.isArray(r.body?.labels);
const labels={quote:'Cognalys - Demandes de devis',info:'Cognalys - Informations',check:'Cognalys - À vérifier',advertising:'Cognalys - Publicités',spam:'Cognalys - Indésirables',other:'Cognalys - Autres'};
const missing=Object.entries(labels).filter(([,name])=>valid&&!r.body.labels.some(l=>l.type==='user'&&l.name===name));
return missing.length?missing.map(([,name])=>({json:{create:true,name,labels}})):[{json:{create:false,labels}}];`}}});
const needsCreate = ifElse({version:2.2,config:{name:"Créer le libellé ?",parameters:{conditions:{options:{caseSensitive:true,typeValidation:"strict",version:2},conditions:[{leftValue:expr("{{ $json.create === true }}"),operator:{type:"boolean",operation:"true",singleValue:true}}],combinator:"and"},options:{}}}});
const createLabel = node({type:"n8n-nodes-base.httpRequest",version:4.2,config:{name:"Ajouter le libellé Gmail",onError:'continueRegularOutput',retryOnFail:false,parameters:{authentication:"genericCredentialType",genericAuthType:"httpHeaderAuth",url:"https://api.nango.dev/proxy/gmail/v1/users/me/labels",sendHeaders:true,headerParameters:{parameters:[{name:"Provider-Config-Key",value:"google-mail"},{name:"Connection-Id",value:expr("{{ $('Préparer la période').first().json.connectionId }}")}]},options:{timeout:15000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:"json"}}},method:"POST",sendBody:true,specifyBody:"json",jsonBody:expr("{{ {name:$json.name,labelListVisibility:'labelShow',messageListVisibility:'show'} }}")}}});
const labelBatch = node({type:"n8n-nodes-base.code",version:2,config:{name:"Préparer le marquage Gmail",parameters:{jsCode:`const list=$('Lire les libellés Gmail').first().json;
const labels=$('Identifier le libellé').first().json.labels;
const created=$input.all().map(i=>i.json).filter(r=>[200,201].includes(r.statusCode)&&r.body?.id).map(r=>r.body);
const all=[...(Array.isArray(list.body?.labels)?list.body.labels.filter(l=>l.type==='user'):[]),...created];
const data=JSON.parse($('Avancer après traitement complet').first().json.payload);
const jobs=[];
let complete=true;
for(const [kind,name] of Object.entries(labels)){
 const id=all.find(l=>l.name===name)?.id;
 if(!id){complete=false;continue;}
 const ids=data.pending.filter(key=>/^[a-f0-9]{8,64}$/i.test(key)&&(data.pendingKinds?.[key]||'quote')===kind).slice(0,1000);
 if(ids.length)jobs.push({kind,body:{ids,addLabelIds:[id]}});
}
return jobs.length?jobs.map(job=>({json:{...job,ready:true,complete}})):[{json:{ready:false,complete}}];`}}});
const canApply = ifElse({version:2.2,config:{name:"Libellé disponible ?",parameters:{conditions:{options:{caseSensitive:true,typeValidation:"strict",version:2},conditions:[{leftValue:expr("{{ $json.ready === true }}"),operator:{type:"boolean",operation:"true",singleValue:true}}],combinator:"and"},options:{}}}});
const applyLabel = node({type:"n8n-nodes-base.httpRequest",version:4.2,config:{name:"Marquer les demandes dans Gmail",onError:'continueRegularOutput',retryOnFail:false,parameters:{authentication:"genericCredentialType",genericAuthType:"httpHeaderAuth",url:"https://api.nango.dev/proxy/gmail/v1/users/me/messages/batchModify",sendHeaders:true,headerParameters:{parameters:[{name:"Provider-Config-Key",value:"google-mail"},{name:"Connection-Id",value:expr("{{ $('Préparer la période').first().json.connectionId }}")}]},options:{timeout:15000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:"text"}}},method:"POST",sendBody:true,specifyBody:"json",jsonBody:expr("{{ $json.body }}")}}});
const confirmLabel = node({type:"n8n-nodes-base.code",version:2,config:{name:"Conserver les marquages en attente",parameters:{jsCode:`const row=$('Avancer après traitement complet').first().json,data=JSON.parse(row.payload);
const batches=$('Préparer le marquage Gmail').all(),results=$input.all();
const accepted=new Set();
data.labelReady=batches[0]?.json.complete===true&&batches.length===results.length;
if(batches.length===results.length)for(const [i,b] of batches.entries()){
 if(!b.json.ready)continue;
 const res=results[i],index=res.pairedItem?.item;
 if((index!==undefined&&index!==i)||![200,204].includes(res.json.statusCode)){data.labelReady=false;continue;}
 for(const id of b.json.body.ids){accepted.add(id);delete data.pendingKinds[id];}
}
data.pending=data.pending.filter(id=>!accepted.has(id));
data.labelled=[...new Set([...data.labelled,...accepted])].slice(-300);
return [{json:{...row,payload:JSON.stringify(data)}}];`}}});

const reserve = node({type:"n8n-nodes-base.dataTable",version:1.1,config:{name:"Réserver la relève",parameters:{"resource":"row","dataTableId":{"__rl":true,"mode":"id","value":"8aCc7MSHqBrdBtGH"},"operation":"insert","columns":{"mappingMode":"defineBelow","value":{"scope":expr("{{ $json.scope }}"),"kind":"mail_poll_lock","entity":expr("{{ $json.connectionId }}"),"requestId":expr("{{ String($execution.id) }}"),"payload":expr("{{ JSON.stringify({started:Date.now()}) }}")},"schema":[{"id":"scope","displayName":"scope","type":"string","display":true,"required":false},{"id":"kind","displayName":"kind","type":"string","display":true,"required":false},{"id":"entity","displayName":"entity","type":"string","display":true,"required":false},{"id":"requestId","displayName":"requestId","type":"string","display":true,"required":false},{"id":"payload","displayName":"payload","type":"string","display":true,"required":false}]},"options":{}}}});
const leases = node({type:"n8n-nodes-base.dataTable",version:1.1,config:{name:"Lire les réservations de la boîte",parameters:{"resource":"row","dataTableId":{"__rl":true,"mode":"id","value":"8aCc7MSHqBrdBtGH"},"operation":"get","matchType":"allConditions","filters":{"conditions":[{"keyName":"scope","keyValue":expr("{{ $json.scope }}")},{"keyName":"kind","keyValue":"mail_poll_lock"},{"keyName":"entity","keyValue":expr("{{ $json.entity }}")}]},"returnAll":true}}});
const winner = node({type:"n8n-nodes-base.code",version:2,config:{name:"Éviter deux relèves simultanées",parameters:{jsCode:`const box=$('Vérifier le profil').first().json, mine=$('Réserver la relève').first().json;
const active=$input.all().map(i=>i.json).filter(r=>r.kind==='mail_poll_lock'&&r.scope===box.scope&&r.entity===box.connectionId&&Date.now()-JSON.parse(r.payload).started<300000).sort((a,b)=>a.id-b.id);
if(!mine.id||!active.some(r=>r.id===mine.id))throw Error('Réservation de relève non confirmée.');
return [{json:{...box,busy:active[0].id!==mine.id}}];`}}});
const busy = ifElse({version:2.2,config:{name:"Relève déjà en cours ?",parameters:{"conditions":{"options":{"caseSensitive":true,"typeValidation":"strict","version":2},"conditions":[{"leftValue":expr("{{ $json.busy === true }}"),"operator":{"type":"boolean","operation":"true","singleValue":true}}],"combinator":"and"},"options":{}}}});
const release = node({type:"n8n-nodes-base.dataTable",version:1.1,config:{name:"Libérer la relève",alwaysOutputData:true,parameters:{"resource":"row","dataTableId":{"__rl":true,"mode":"id","value":"8aCc7MSHqBrdBtGH"},"operation":"deleteRows","matchType":"allConditions","filters":{"conditions":[{"keyName":"kind","keyValue":"mail_poll_lock"},{"keyName":"scope","keyValue":expr("{{ $('Réserver la relève').first().json.scope }}")},{"keyName":"entity","keyValue":expr("{{ $('Réserver la relève').first().json.entity }}")},{"keyName":"requestId","keyValue":expr("{{ $('Réserver la relève').first().json.requestId }}")}]},"options":{}}}});
const report = node({type:"n8n-nodes-base.code",version:2,config:{name:"Confirmer la relève Gmail",parameters:{jsCode:`if($('Éviter deux relèves simultanées').first().json.busy)return [{json:{pollStatus:'busy'}}];
const row=$('Enregistrer le curseur').first().json;
const box=$('Vérifier le profil').first().json;
if(row.kind!=='mail_cursor'||row.scope!==box.scope||row.entity!==box.connectionId)throw Error('Relevé absent.');
const data=JSON.parse(row.payload);
if(data.mailboxId!==box.mailboxId||data.generation!==box.generation||!data.attemptAt)throw Error('Boîte modifiée.');
const processed=$('Traiter dans le moteur existant').isExecuted?$('Traiter dans le moteur existant').all().filter(i=>i.json.ok===true&&!i.json.replayed).length:0;
return [{json:{pollStatus:data.partial?'partial':'complete',processed,checkedAt:data.checkedAt||null,pendingLabels:data.pending?.length||0}}];`}}});

// Restreindre les workflows appelants à la collecte planifiée et à la connexion Gmail privée.
export default workflow('cognalys-nango-mailbox','COGNALYS V2 - Gmail Nango - Collecter une boîte', {callerPolicy:'workflowsFromAList',callerIds:'PwqKWqty3RBrMsX3,jbvsLNvOfpuhVGK7'})
 .add(start).to(validate).to(profile).to(checkProfile).to(reserve).to(leases).to(winner)
 .to(busy.onTrue(release).onFalse(cursor))
 .add(cursor).to(scan).to(list).to(ids)
 .to(hasMessage.onTrue(get.to(parse).to(process).to(finish)).onFalse(finish))
 .add(finish).to(hasLabels.onTrue(listLabels.to(locate).to(needsCreate.onTrue(createLabel.to(labelBatch)).onFalse(labelBatch))).onFalse(save))
 .add(labelBatch).to(canApply.onTrue(applyLabel.to(confirmLabel)).onFalse(confirmLabel))
 .add(confirmLabel).to(save)
 .add(save).to(release).to(report);
