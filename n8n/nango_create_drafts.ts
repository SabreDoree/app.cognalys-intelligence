import { workflow, node, trigger, expr, ifElse } from '@n8n/workflow-sdk';

const schedule=trigger({type:'n8n-nodes-base.scheduleTrigger',version:1.3,config:{name:'Vérifier les brouillons toutes les 15 minutes',parameters:{rule:{interval:[{field:'minutes',minutesInterval:15}]}}}});
const manual=trigger({type:'n8n-nodes-base.manualTrigger',version:1,config:{name:'Créer les brouillons en attente'}});
const memberships=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les responsables actifs',parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'rGN4lPFNidKYXSDq'},returnAll:true}}});
const ingests=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les demandes e-mail',executeOnce:true,parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'allConditions',filters:{conditions:[{keyName:'kind',keyValue:'mail_ingest'}]},returnAll:true}}});
const claims=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Lire les brouillons réservés',executeOnce:true,alwaysOutputData:true,parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'anyCondition',filters:{conditions:[{keyName:'kind',keyValue:'mail_draft_claim'},{keyName:'kind',keyValue:'mail_config'},{keyName:'kind',keyValue:'mail_question_decision'},{keyName:'kind',keyValue:'mail_link'},{keyName:'kind',keyValue:'mail_draft_result'},{keyName:'kind',keyValue:'mail_tracking'}]},returnAll:true}}});
const tasks=node({type:'n8n-nodes-base.code',version:2,config:{name:'Préparer les questions manquantes',parameters:{jsCode:`
const rows=$('Lire les demandes e-mail').all().map(i=>i.json),claims=$input.all().map(i=>i.json);
const active=new Set($('Lire les responsables actifs').all().map(i=>i.json).filter(m=>m.active===true&&(m.role||'manager')==='manager'&&/^[A-Za-z0-9_-]{10,128}$/.test(m.uid||'')).map(m=>m.scope));
const links=new Map();
for(const row of claims.filter(r=>r.kind==='mail_link'&&r.entity==='company').sort((a,b)=>a.id-b.id))links.set(row.scope,JSON.parse(row.payload).generation);
const controls=new Map();
for(const row of claims.filter(r=>r.kind==='mail_tracking').sort((a,b)=>a.id-b.id)){
 const data=JSON.parse(row.payload);
 controls.set(row.scope+'|'+data.trackId,{id:row.id,state:data.state});
}
const prefs=new Map();
for(const r of claims.filter(r=>r.kind==='mail_config').sort((a,b)=>a.id-b.id))prefs.set(r.scope,JSON.parse(r.payload));
const latest=new Map();
for(const row of rows.sort((a,b)=>a.id-b.id)){if(row.payload){const b=JSON.parse(row.payload);latest.set(JSON.stringify([row.scope,b.mailboxId,b.threadId,b.from]),row.entity);}}
const decisions=new Map();
for(const r of claims.filter(r=>r.kind==='mail_question_decision').sort((a,b)=>a.id-b.id)){
 const key=r.scope+'|'+r.entity;if(!decisions.has(key))decisions.set(key,JSON.parse(r.payload));
}
const reserved=new Set(claims.filter(r=>r.kind==='mail_draft_claim').map(r=>r.scope+'|'+r.entity));
const results=new Map(claims.filter(r=>r.kind==='mail_draft_result').map(r=>[r.scope+'|'+r.entity,JSON.parse(r.payload)]));
const target=$('Traiter une réponse maintenant').isExecuted?$('Traiter une réponse maintenant').first().json:null;
const out=[];
for(const row of rows.sort((a,b)=>Number(a.id)-Number(b.id))){if(row.kind!=='mail_ingest'||!row.payload||(target&&(row.scope!==target.scope||row.entity!==target.entity)))continue;
 let bundle;try{bundle=JSON.parse(row.payload);}catch{continue;}
 const plan=bundle.draftPlan;
 const cfg=prefs.get(row.scope);
 const info=plan?.type==='information';
 if(!['information','reply','question'].includes(plan?.type))continue;
 if(plan.type==='question'&&cfg?.questionMode==='off')continue;
 if(plan.type==='reply'&&plan.delivery!=='gmail')continue;
 if(plan.type!=='reply'&&!['auto','review'].includes(plan.delivery))continue;
 const trackId=JSON.stringify([bundle.generation||'',bundle.mailboxId,bundle.threadId]);
 const control=controls.get(row.scope+'|'+trackId);
 if(control?.state==='paused'||(control?.id||0)!==(bundle.trackVersion||0))continue;
 if(info&&(bundle.category!=='information'||bundle.labelKind!=='info'||cfg?.informationMode==='off'))continue;
 // Ne pas reprendre les anciennes réponses sans référence Gmail vérifiable.
 if(!plan||!plan.gmailId||!/^[a-f0-9]{8,64}$/i.test(plan.gmailId)||plan.gmailId!==bundle.gmailId)continue;
 if((bundle.generation||'')!==(links.get(row.scope)||'')||!active.has(row.scope)||!plan||(plan.type==='reply'?cfg?.reply!==true:!info&&cfg?.ask===false)||plan.revision!==(cfg?.revision||0)||latest.get(JSON.stringify([row.scope,bundle.mailboxId,bundle.threadId,bundle.from]))!==row.entity||bundle.messageKey!==row.entity||!/^[a-f0-9]{64}$/.test(row.scope||'')||!/^<[^<>]+>$/.test(plan.inReplyTo||'')||typeof plan.mailboxAddress!=='string')continue;
 const key=row.scope+'|'+row.entity;
 if(plan.to!==bundle.from||plan.inReplyTo!==bundle.messageId||plan.threadId!==bundle.threadId||!plan.body||!/^[-a-zA-Z0-9._%+]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$/.test(plan.to)||/[\\r\\n]/.test(plan.subject)||!/^<[^<>\\r\\n]+>$/.test(plan.inReplyTo)||!/^[a-f0-9]{8,64}$/i.test(plan.threadId)||plan.to===plan.mailboxAddress)continue;
 const review=(info||plan.type==='question')&&plan.delivery==='review';
 const vote=decisions.get(key),draft=results.get(key);
 const decision=review&&vote?.revision===plan.revision&&['approve','ignore'].includes(vote?.action)&&draft?.status==='created'&&/^[a-zA-Z0-9_-]+$/.test(draft.draftId||'');
 const entity=row.entity+(decision?':decision':'');
 if(reserved.has(row.scope+'|'+entity)||results.has(row.scope+'|'+entity))continue;
 const discard=decision&&vote.action==='ignore';
 const send=(info||plan.type==='question')&&(plan.delivery==='auto'||(decision&&vote.action==='approve'));
 if(send){
   if(!info&&(cfg?.questionMode==='off'||!['quote_request','review'].includes(bundle.category)))continue;
   if(plan.delivery==='auto'){
     if(info){if(cfg?.informationMode!=='auto'||!(bundle.confidence>=0.9))continue;}
     else if((plan.mixed&&cfg?.informationMode!=='auto')||cfg?.questionMode!=='auto'||cfg.ask!==true||!((bundle.category==='quote_request'&&bundle.confidence>=0.9)||(bundle.quoteFlag===true&&plan.followUp===true)))continue;
   }else{
     const vote=decisions.get(key);
     if(vote?.action!=='approve'||vote.revision!==plan.revision)continue;
   }
 }
 if(send&&decision&&typeof vote.edited==='string'&&vote.edited.trim()&&vote.edited.length<=5000)plan.body=vote.edited.trim();
 reserved.add(row.scope+"|"+entity);
 out.push({json:{scope:row.scope,messageKey:entity,trackId,trackVersion:bundle.trackVersion||0,draftId:decision?draft.draftId:'',draftMessageId:decision?draft.messageId:'',discard:!!discard,generation:bundle.generation||'',plan,send}});
 if(out.length>=20)break;
}
return out;`}}});
const connections=node({type:'n8n-nodes-base.httpRequest',version:4.2,config:{name:'Lister les boîtes Nango pour brouillons',executeOnce:true,onError:'continueRegularOutput',parameters:{authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',url:'https://api.nango.dev/connections',sendQuery:true,queryParameters:{parameters:[{name:'tags[application]',value:'cognalys-mail'},{name:'limit',value:'100'}]},options:{timeout:12000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}},pagination:{pagination:{paginationMode:'updateAParameterInEachRequest',parameters:{parameters:[{name:'page',value:expr("{{ $pageCount }}")}]},paginationCompleteWhen:'other',completeExpression:expr("{{ ($response.body.connections || []).length < 100 }}"),limitPagesFetched:true,maxRequests:10}}}}}});
const match=node({type:'n8n-nodes-base.code',version:2,config:{name:'Rattacher la boîte au brouillon',parameters:{jsCode:`
const links=new Map();
for(const row of $('Lire les brouillons réservés').all().map(i=>i.json).filter(r=>r.kind==='mail_link'&&r.entity==='company').sort((a,b)=>a.id-b.id))links.set(row.scope,JSON.parse(row.payload).generation);
const tasks=$('Préparer les questions manquantes').all().map(i=>i.json),pages=$input.all(),byScope=new Map();
for(const item of pages){const r=item.json;if(r.statusCode!==200||!Array.isArray(r.body?.connections))throw Error('Liste Nango indisponible.');
 for(const c of r.body.connections){const scope=c?.tags?.organization_id;if((c?.tags?.mail_generation||'')!==(links.get(scope)||''))continue;if(!/^[a-f0-9]{64}$/.test(scope||'')||c?.tags?.application!=='cognalys-mail'||c?.provider_config_key!=='google-mail'||!c?.connection_id||c?.errors?.length||!Number.isFinite(Date.parse(c.created||'')))continue;
  const list=byScope.get(scope)||[];list.push(c);byScope.set(scope,list);}}
if(pages.length>=10&&pages.at(-1).json.body?.connections?.length===100)throw Error('Pagination Nango incomplète.');
return tasks.flatMap(t=>{const list=(byScope.get(t.scope)||[]).sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)||String(b.connection_id).localeCompare(String(a.connection_id)));if(!list.length)return [];return {json:{...t,connectionId:list[0].connection_id}};});`}}});
const profile=node({type:'n8n-nodes-base.httpRequest',version:4.2,config:{name:'Vérifier la boîte du brouillon',onError:'continueRegularOutput',parameters:{authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',url:'https://api.nango.dev/proxy/gmail/v1/users/me/profile',sendHeaders:true,headerParameters:{parameters:[{name:'Provider-Config-Key',value:'google-mail'},{name:'Connection-Id',value:expr("{{ $json.connectionId }}")}]},options:{timeout:15000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}}}}}});
const verify=node({type:'n8n-nodes-base.code',version:2,config:{name:'Confirmer identité de boîte',parameters:{jsCode:`
const tasks=$('Rattacher la boîte au brouillon').all();return $input.all().flatMap((item,i)=>{const r=item.json,t=tasks[i]?.json;if(!t||r.statusCode!==200||String(r.body?.emailAddress||'').trim().toLowerCase()!==t.plan.mailboxAddress.toLowerCase())return [];return {json:t,pairedItem:{item:i}};});`}}});
const claim=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Réserver le brouillon',parameters:{operation:'insert',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'allConditions',filters:{conditions:[{keyName:'scope',keyValue:expr("{{ $json.scope }}")},{keyName:'kind',keyValue:'mail_draft_claim'},{keyName:'entity',keyValue:expr("{{ $json.messageKey }}")}]},columns:{mappingMode:'defineBelow',value:{scope:expr("{{ $json.scope }}"),kind:'mail_draft_claim',entity:expr("{{ $json.messageKey }}"),requestId:'',payload:expr("{{ JSON.stringify({status:'pending',createdAt:new Date().toISOString()}) }}")},schema:[{id:'scope',displayName:'scope',type:'string',display:true,required:false},{id:'kind',displayName:'kind',type:'string',display:true,required:false},{id:'entity',displayName:'entity',type:'string',display:true,required:false},{id:'requestId',displayName:'requestId',type:'string',display:true,required:false},{id:'payload',displayName:'payload',type:'string',display:true,required:false}]},options:{}}}});
const fresh=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Vérifier la réservation et les droits',executeOnce:true,parameters:{operation:'get',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'anyCondition',filters:{conditions:[{keyName:'kind',keyValue:'mail_draft_claim'},{keyName:'kind',keyValue:'mail_config'},{keyName:'kind',keyValue:'mail_question_decision'},{keyName:'kind',keyValue:'mail_link'},{keyName:'kind',keyValue:'mail_tracking'}]},returnAll:true}}});
const mime=node({type:'n8n-nodes-base.code',version:2,config:{name:'Composer le brouillon Gmail',parameters:{jsCode:`
const tasks=new Map($('Confirmer identité de boîte').all().map(i=>[i.json.scope+'|'+i.json.messageKey,i.json]));
const fresh=$input.all().map(i=>i.json).sort((a,b)=>a.id-b.id);
const controls=new Map();
for(const row of fresh.filter(r=>r.kind==='mail_tracking').sort((a,b)=>a.id-b.id)){
 const data=JSON.parse(row.payload);
 controls.set(row.scope+'|'+data.trackId,{id:row.id,state:data.state});
}
const links=new Map();
for(const row of fresh.filter(r=>r.kind==='mail_link'&&r.entity==='company').sort((a,b)=>a.id-b.id))links.set(row.scope,JSON.parse(row.payload).generation);
const mine=$('Réserver le brouillon').all();
const winners=new Map(),settings=new Map();
for(const r of fresh){
 const k=r.scope+'|'+r.entity;
 if(r.kind==='mail_draft_claim'&&!winners.has(k))winners.set(k,r.id);
 if(r.kind==='mail_config')settings.set(r.scope,JSON.parse(r.payload));
}
return mine.filter(item=>{
 const r=item.json,k=r.scope+'|'+r.entity,t=tasks.get(k),cfg=settings.get(r.scope);
 if(!t||(t.generation||'')!==(links.get(r.scope)||'')||!r.id||winners.get(k)!==r.id||(cfg?.revision||0)!==t.plan.revision)return false;
 const c=controls.get(r.scope+'|'+t.trackId);
 if(c?.state==='paused'||(c?.id||0)!==(t.trackVersion||0))return false;
 if(t.plan.type==='information')return cfg?.informationMode!=='off'&&(!t.send||t.plan.delivery==='review'||cfg?.informationMode==='auto');
 if(t.plan.type==='reply')return cfg?.reply===true&&!t.send&&t.plan.delivery==='gmail';
 if(t.plan.type!=='question'||cfg?.ask===false||cfg?.questionMode==='off')return false;
 if(t.plan.mixed&&t.send&&t.plan.delivery==='auto'&&cfg?.informationMode!=='auto')return false;
 return !t.send||(t.plan.type==='question'&&cfg?.ask!==false&&(t.plan.delivery==='review'||(cfg?.questionMode==='auto'&&cfg.ask===true)));
}).map((item,i)=>{const row=item.json,t=tasks.get(row.scope+'|'+row.entity),p=t?.plan;
 if(row.kind!=='mail_draft_claim'||!p||!t.connectionId||!/^<[^<>\\r\\n]+>$/.test(p.inReplyTo)||!/^[^\\s@,;<>]+@[^\\s@,;<>]+[.][^\\s@,;<>]+$/.test(p.to)||/[\\r\\n]/.test(p.subject)||!/^[a-f0-9]{8,64}$/i.test(p.threadId))throw Error('Plan de brouillon invalide.');
 const wrap=s=>(String(s).match(/.{1,76}/g)||[]).join('\\r\\n');
 const refs=String(p.references||'').replace(/[\\r\\n]/g,' ').slice(0,500);
 const headers=['To: '+p.to,'Subject: =?UTF-8?B?'+Buffer.from(p.subject,'utf8').toString('base64')+'?=','In-Reply-To: '+p.inReplyTo,'References: '+[refs,p.inReplyTo].filter(Boolean).join(' '),'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64'];
 if(t.send)headers.push('Auto-Submitted: auto-replied','X-Auto-Response-Suppress: All');
 const raw=Buffer.from(headers.join('\\r\\n')+'\\r\\n\\r\\n'+wrap(Buffer.from(p.body,'utf8').toString('base64'))+'\\r\\n','utf8').toString('base64url');
 return {json:{scope:t.scope,messageKey:t.messageKey,connectionId:t.connectionId,gmailId:p.gmailId,threadId:p.threadId,draftMessageId:t.draftMessageId,send:t.send,discard:t.discard,draftId:t.draftId,gmailPayload:t.draftId?{id:t.draftId,message:{raw,threadId:p.threadId}}:t.send?{raw,threadId:p.threadId}:{message:{raw,threadId:p.threadId}}},pairedItem:{item:$input.all().findIndex(x=>x.json.id===row.id)}};});`}}});
const beforeAction=node({type:"n8n-nodes-base.httpRequest",version:4.2,config:{name:"Vérifier le fil avant action",onError:"continueRegularOutput",parameters:{"authentication":"genericCredentialType","genericAuthType":"httpHeaderAuth","url":expr("{{ 'https://api.nango.dev/proxy/gmail/v1/users/me/threads/' + encodeURIComponent($json.threadId) }}"),"sendHeaders":true,"headerParameters":{"parameters":[{"name":"Provider-Config-Key","value":"google-mail"},{"name":"Connection-Id","value":expr("{{ $json.connectionId }}")}]},"options":{"timeout":15000,"redirect":{"redirect":{"followRedirects":false}},"response":{"response":{"fullResponse":true,"neverError":true,"responseFormat":"json"}}},"sendQuery":true,"queryParameters":{"parameters":[{"name":"format","value":"minimal"}]}}}});
const guard=node({type:"n8n-nodes-base.code",version:2,config:{name:"Contrôler le dernier message et le brouillon",parameters:{jsCode:`const plans=$('Composer le brouillon Gmail').all();
return $input.all().map(({json:r},i)=>{
 const t=plans[i]?.json;
 if(!t)throw Error('Action Gmail absente.');
 const messages=r.body?.messages;
 const valid=r.statusCode===200&&r.body?.id===t.threadId&&Array.isArray(messages)&&messages.length>0&&messages.every(m=>m.id&&m.threadId===t.threadId&&Array.isArray(m.labelIds));
 if(valid){
  const drafts=messages.filter(m=>m.labelIds.includes('DRAFT'));
  const last=messages.filter(m=>!m.labelIds.includes('DRAFT')).at(-1);
  const current=last?.id===t.gmailId&&!last.labelIds.some(x=>['SENT','TRASH','SPAM'].includes(x));
  const unchanged=t.draftId?!!t.draftMessageId&&drafts.length===1&&drafts[0].id===t.draftMessageId:!drafts.length;
  if(current&&unchanged)return {json:{...t,allowed:true},pairedItem:{item:i}};
 }
 const status=valid?'changed':'unverified';
 return {json:{allowed:false,scope:t.scope,kind:'mail_draft_result',entity:t.messageKey,requestId:'',payload:JSON.stringify({status,createdAt:new Date().toISOString()})},pairedItem:{item:i}};
});`}}});
const route=ifElse({version:2.2,config:{name:"Action toujours valable ?",parameters:{"conditions":{"options":{"caseSensitive":true,"typeValidation":"strict","version":2},"conditions":[{"leftValue":expr("{{ $json.allowed === true }}"),"operator":{"type":"boolean","operation":"true","singleValue":true}}],"combinator":"and"},"options":{}}}});
const refused=ifElse({version:2.2,config:{name:"Refus confirmé ?",parameters:{"conditions":{"options":{"caseSensitive":true,"typeValidation":"strict","version":2},"conditions":[{"leftValue":expr("{{ $json.discard === true }}"),"operator":{"type":"boolean","operation":"true","singleValue":true}}],"combinator":"and"},"options":{}}}});
const removeDraft=node({type:"n8n-nodes-base.httpRequest",version:4.2,config:{name:"Supprimer le brouillon refusé",onError:"continueRegularOutput",parameters:{"authentication":"genericCredentialType","genericAuthType":"httpHeaderAuth","method":"DELETE","url":expr("{{ 'https://api.nango.dev/proxy/gmail/v1/users/me/drafts/' + encodeURIComponent($json.draftId) }}"),"sendHeaders":true,"headerParameters":{"parameters":[{"name":"Provider-Config-Key","value":"google-mail"},{"name":"Connection-Id","value":expr("{{ $json.connectionId }}")}]},"sendBody":false,"options":{"timeout":20000,"redirect":{"redirect":{"followRedirects":false}},"response":{"response":{"fullResponse":true,"neverError":true,"responseFormat":"text"}}}}}});
const removed=node({type:"n8n-nodes-base.code",version:2,config:{name:"Contrôler la suppression",parameters:{"jsCode":"const plans=$('Refus confirmé ?').all(0);\nreturn $input.all().map(({json:r},i)=>{\n const t=plans[i]?.json;\n if(!t?.discard||!t.draftId||t.send)throw Error('Refus invalide.');\n const status=[200,204].includes(r.statusCode)?'ignored':'unknown';\n return {json:{scope:t.scope,kind:'mail_draft_result',entity:t.messageKey,requestId:'',payload:JSON.stringify({status,httpStatus:r.statusCode||null,createdAt:new Date().toISOString()})},pairedItem:{item:i}};\n});"}}});
const create=node({type:"n8n-nodes-base.httpRequest",version:4.2,config:{name:"Créer le brouillon dans Gmail",onError:"continueRegularOutput",parameters:{"authentication":"genericCredentialType","genericAuthType":"httpHeaderAuth","method":"POST","url":expr("{{ 'https://api.nango.dev/proxy/gmail/v1/users/me/'+($json.draftId?'drafts/send':$json.send?'messages/send':'drafts') }}"),"sendHeaders":true,"headerParameters":{"parameters":[{"name":"Provider-Config-Key","value":"google-mail"},{"name":"Connection-Id","value":expr("{{ $json.connectionId }}")}]},"sendBody":true,"specifyBody":"json","jsonBody":expr("{{ $json.gmailPayload }}"),"options":{"timeout":20000,"redirect":{"redirect":{"followRedirects":false}},"response":{"response":{"fullResponse":true,"neverError":true,"responseFormat":"text"}}}}}});
const result=node({type:'n8n-nodes-base.code',version:2,config:{name:'Confirmer le brouillon créé',parameters:{jsCode:`const plans=$('Refus confirmé ?').all(1);
return $input.all().map((item,i)=>{
 const r=item.json,p=plans[i]?.json;
 if(!p)throw Error('Message absent.');
 let body=r.body??r.data;try{if(typeof body==='string')body=JSON.parse(body)}catch{}
 const ok=[200,201].includes(r.statusCode)&&typeof body?.id==='string'&&!!body.id;
 const status=ok?(p.send?'sent':'created'):'unknown';
 return {json:{scope:p.scope,kind:'mail_draft_result',entity:p.messageKey,requestId:'',payload:JSON.stringify({status,draftId:status==='created'?body.id:undefined,messageId:status==='created'?body?.message?.id:status==='sent'?body.id:undefined,httpStatus:Number.isInteger(r.statusCode)?r.statusCode:null,createdAt:new Date().toISOString()})},pairedItem:{item:i}};
});`}}});
const save=node({type:'n8n-nodes-base.dataTable',version:1.1,config:{name:'Archiver le brouillon Gmail',parameters:{operation:'upsert',dataTableId:{__rl:true,mode:'id',value:'8aCc7MSHqBrdBtGH'},matchType:'allConditions',filters:{conditions:[{keyName:'scope',keyValue:expr("{{ $json.scope }}")},{keyName:'kind',keyValue:'mail_draft_result'},{keyName:'entity',keyValue:expr("{{ $json.entity }}")}]},columns:{mappingMode:'defineBelow',value:{scope:expr("{{ $json.scope }}"),kind:expr("{{ $json.kind }}"),entity:expr("{{ $json.entity }}"),requestId:expr("{{ $json.requestId }}"),payload:expr("{{ $json.payload }}")},schema:[{id:'scope',displayName:'scope',type:'string',display:true,required:false},{id:'kind',displayName:'kind',type:'string',display:true,required:false},{id:'entity',displayName:'entity',type:'string',display:true,required:false},{id:'requestId',displayName:'requestId',type:'string',display:true,required:false},{id:'payload',displayName:'payload',type:'string',display:true,required:false}]},options:{}}}});

const immediate=trigger({type:'n8n-nodes-base.executeWorkflowTrigger',version:1.1,config:{name:'Traiter une réponse maintenant',parameters:{inputSource:'passthrough'}}});
export default workflow('cognalys-nango-drafts','COGNALYS V2 - Gmail Nango - Questions en brouillon')
 .add(schedule).to(memberships).to(ingests).to(claims).to(tasks).to(connections).to(match).to(profile).to(verify).to(claim).to(fresh).to(mime).to(beforeAction).to(guard)
 .to(route.onTrue(refused.onTrue(removeDraft.to(removed).to(save)).onFalse(create.to(result).to(save))).onFalse(save))
 .add(manual).to(memberships)
 .add(immediate).to(memberships);
