'use strict';
const QUICK_IDS=['formulaire','devis','conversation','devis-pdf','agent-telephonique','agent-mail','rapport','parametres'];
function preferenceScope(uid){
 if(typeof uid!=='string'||!uid||uid.length>128)throw Error('Compte requis.');
 return 'personal-shortcuts:'+uid;
}
function preferenceState(uid,rows){
 const scope=preferenceScope(uid);let revision=null,shortcuts=null;const accepted=[];
 for(const row of [...rows].filter(r=>r.scope===scope&&r.kind==='personal-shortcuts').sort((a,b)=>Number(a.id)-Number(b.id))){
  const p=JSON.parse(row.payload);
  if(p.parent===revision&&typeof p.revision==='string'&&Array.isArray(p.shortcuts)){
   revision=p.revision;shortcuts=p.shortcuts;accepted.push(row);
  }
 }
 return {shortcuts,revision,accepted};
}
function preferences(req,rows,token){
 const scope=preferenceScope(req.actor?.uid);
 if(req.scope!==scope)throw Error('Espace personnel invalide.');
 const current=preferenceState(req.actor.uid,rows);
 const out=data=>({result:{ok:true,...data},write:false,pdf:false});
 if(req.command==='preferences.get')return out({shortcuts:current.shortcuts,revision:current.revision});
 const p=req.params,ids=p.shortcuts;
 if(!Array.isArray(ids)||ids.length>QUICK_IDS.length||ids.some(id=>!QUICK_IDS.includes(id))||new Set(ids).size!==ids.length)throw Error('Sélection de raccourcis invalide.');
 if(!/^[a-f0-9-]{36}$/i.test(req.requestId||'')||!/^[a-f0-9-]{36}$/i.test(token||''))throw Error('Identifiant de sauvegarde invalide.');
 const existing=rows.find(r=>r.scope===scope&&r.requestId===req.requestId);
 if(existing){
  if(JSON.stringify(JSON.parse(existing.payload).shortcuts)!==JSON.stringify(ids))throw Error('Identifiant de sauvegarde déjà utilisé.');
  if(!current.accepted.some(r=>r.id===existing.id))throw Error('Les raccourcis ont changé sur un autre appareil. Rechargez-les.');
  return out({shortcuts:current.shortcuts,revision:current.revision});
 }
 if(p.revision!==current.revision)throw Error('Les raccourcis ont changé sur un autre appareil. Rechargez-les.');
 return {result:{ok:true,shortcuts:ids,revision:token},write:true,pdf:false,event:{scope,kind:'personal-shortcuts',entity:'home',requestId:req.requestId,payload:JSON.stringify({shortcuts:ids,revision:token,parent:current.revision})}};
}

'use strict';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function normalize(raw) {
  const p=raw.body ?? raw;
  if(typeof p.idToken!=='string'||!p.idToken) throw Error('Connexion requise.');
  if(!UUID.test(p.sessionId||'')) throw Error('sessionId doit être un UUID de conversation, jamais un dossierId.');
  let params=p.params??{};
  if(typeof params==='string') {try{params=JSON.parse(params);}catch{throw Error('Paramètres JSON invalides.');}}
  if(!params||Array.isArray(params)||typeof params!=='object') throw Error('Paramètres invalides.');
  if(JSON.stringify(params).length>(p.command==='settings.save'?500000:40000)) throw Error('Demande trop volumineuse.');
  return {idToken:p.idToken,sessionId:p.sessionId,command:String(p.command||''),params,requestId:String(p.requestId||'')};
}
function legalWarnings(p,client={}){
 const missing=[];for(const [k,label] of Object.entries({companyName:'raison sociale',legalForm:'forme juridique',street:'adresse de l’entreprise',postalCode:'code postal',city:'ville',siren:'SIREN',paymentTerms:'modalités de paiement',executionTerms:'date ou délai d’exécution'}))if(!p[k])missing.push(label);
 if(p.vatMode!=='franchise'&&!p.vatNumber)missing.push('numéro de TVA');
 if(!client.adresse_facturation)missing.push('adresse du client');
 return missing;
}
function service(req, rows, token, now=new Date().toISOString()) {
  const p=req.params, command=req.command;
  if(['preferences.get','preferences.save'].includes(command))return preferences(req,rows,token);
  const role=req.actor?.role||'manager';
  if(role==='viewer'&&!['settings.get','catalog.list','dossier.list','dossier.search','quote.list','quote.find','audit.list'].includes(command))throw Error('Votre accès est en lecture seule.');
  if(role!=='manager'&&['settings.save','catalog.save','catalog.delete'].includes(command))throw Error('Action réservée au responsable de l’entreprise.');
  const clean=(v,max=1000)=>{if(typeof v!=='string'||v.length>max)throw Error('Texte invalide ou trop long.');return v.trim();};
  const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
  const num=(v,min,max,dec=2)=>{if((typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''||!/^\d+(\.\d+)?$/.test(String(v)))throw Error('Nombre requis.');const n=Number(v);if(!Number.isFinite(n)||n<min||n>max||Math.abs(n*10**dec-Math.round(n*10**dec))>1e-6)throw Error('Nombre hors limites.');return n;};
  const importedMessages = new Set();
  const events=rows.filter(r=>r.scope===req.scope&&r.payload).sort((a,b)=>Number(a.id)-Number(b.id)).flatMap(row => {
    if (row.kind !== 'mail_ingest') return [row];
    if (importedMessages.has(row.entity)) return [];
    importedMessages.add(row.entity);
    const bundle = JSON.parse(row.payload);
    if (!bundle.dossier || !bundle.quote) return [];
    if (bundle.quote.dossierId !== bundle.dossier.dossierId || bundle.quote.source !== 'email') return [];
    return [
      {...row, kind: 'dossier', entity: bundle.dossier.dossierId, payload: JSON.stringify(bundle.dossier)},
      {...row, kind: 'quote', entity: bundle.quote.quoteId, payload: JSON.stringify(bundle.quote)},
    ];
  }).map(r=>{const data=JSON.parse(r.payload);const request=data._request;delete data._request;return {...r,request,data};});
  const latest=kind=>{const m=new Map();for(const e of events.filter(e=>e.kind===kind))m.set(e.entity,e.data);return [...m.values()];};
  const defaults={revision:0,companyName:'',companyDetails:'',street:'',addressExtra:'',postalCode:'',city:'',country:'France',legalForm:'',siren:'',siret:'',rcsCity:'',capital:'',vatMode:'standard',vatNumber:'',companyEmail:'',companyPhone:'',validityDays:30,paymentTerms:'',executionTerms:'',insuranceInfo:'',sapNumber:'',mediator:'',depositPercent:0,primaryColor:'#3E7CE0',accentColor:'#E9F0FA',logo:'',intro:'',comments:'',footer:''};
  const settings=latest('settings')[0]||defaults;
  const catalog=latest('catalog'), dossiers=latest('dossier'), quotes=events.filter(e=>e.kind==='quote').map(e=>e.data);
  const headQuotes=()=>quotes.filter(q=>!quotes.some(r=>r.parentToken===q.token));
  const current=q=>headQuotes().filter(r=>r.quoteId===q.quoteId);
  const quoteLines=q=>q.lines.map((line,index)=>({...line,lineId:line.lineId||q.token+'-'+index}));
  const clientEmail=q=>{
    const dossier=dossiers.find(d=>d.dossierId===q.dossierId);
    for(const value of [q.client?.email_client,dossier?.email_client])if(typeof value==='string'&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value.trim()))return value.trim();
    if(q.source!=='formulaire-clair-soin')return '';
    const found=[...new Set([q.client?.notes,dossier?.notes].flatMap(notes=>[...String(notes||'').matchAll(/^E-mail\s*:\s*([^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+)\s*$/gim)].map(m=>m[1].trim())))];
    return found.length===1?found[0]:'';
  };
  const generation=latest('mail_link')[0]?.generation||'';
  const profiles=events.filter(e=>['mail_profile','mail_cursor'].includes(e.kind)&&e.data.generation===generation&&e.data.created&&e.data.checkedAt).map(e=>e.data);
  const mailbox=profiles.sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)||b.checkedAt-a.checkedAt)[0];
  const visible=b=>!!mailbox?.mailboxId&&(b.generation||'')===generation&&b.mailboxId===mailbox.mailboxId;
  const activeQuotes=new Set();
  for(const row of rows)if(row.scope===req.scope&&row.kind==='mail_ingest'&&row.payload){
    const b=JSON.parse(row.payload);if(visible(b)&&b.quote?.quoteId)activeQuotes.add(b.quote.quoteId);
  }
  const decorate=q=>({...q,...(q.source==='email'?{activeMail:activeQuotes.has(q.quoteId)}:{}),client:{...q.client,email_client:clientEmail(q)},lines:quoteLines(q),current:current(q).some(x=>x.token===q.token),conflict:current(q).length>1,stale:dossiers.find(d=>d.dossierId===q.dossierId)?.revision!==q.client.revision});
  const out=result=>({result:{ok:true,...result},write:false,pdf:false});
  const write=(kind,entity,data,result,pdf=false)=>({result:{ok:true,...result},write:true,pdf,event:{scope:req.scope,kind,entity,requestId:req.requestId,payload:JSON.stringify({...data,_audit:{action:command,actorUid:req.actor?.uid||null,actorEmail:req.actor?.email||'',source:req.source||'app',createdAt:now,entity,version:data.version||data.revision||null},_request:JSON.stringify({command,params:p})})}});

  if(command==='mail.compose'){
    if(req.source!=='app'||req.scope!==p.expectedScope||!['manager','member'].includes(req.actor?.role))throw Error('Envoi non autorisé dans cet espace.');
    const c=latest('mail_config')[0]||{};
    return out({style:c.style||'professional',signature:c.signature||'',details:c.details||''});
  }
  if(['mail.decide','mail.report','mail.configure','mail.thread','mail.track'].includes(command)){
    if(req.source!=='app'||req.actor?.role!=='manager'||p.expectedScope!==req.scope)throw Error('Accès réservé au responsable de cette entreprise.');
    const saved=latest('mail_config')[0]||{};
    const config={revision:saved.revision||0,prepare:saved.prepare!==false,reply:saved.reply===true,ask:saved.ask!==false,questionMode:saved.ask===false?'off':saved.questionMode==='auto'?'auto':'review',style:saved.style||'professional',signature:saved.signature||'',details:saved.details||'',memory:saved.memory||'',informationMode:saved.informationMode||'review',publicAnswers:saved.publicAnswers||'',autoSend:false};
    if(command==='mail.configure'){
      if(p.revision!==config.revision)throw Error('Réglages modifiés. Actualisez la page.');
      if(p.autoSend!==false||typeof p.prepare!=='boolean'||typeof p.ask!=='boolean'||(p.reply!==undefined&&typeof p.reply!=='boolean')||!['professional','warm','brief'].includes(p.style))throw Error('Autorisation ou style invalide.');
      const questionMode=p.questionMode??(p.ask?'review':'off');
      if(!['auto','review','off'].includes(questionMode)||p.ask!==(questionMode!=='off')||(questionMode==='auto'&&p.confirmAutomaticQuestions!==true))throw Error('Confirmez le mode de traitement des questions.');
      const informationMode=p.informationMode??config.informationMode;
      if(!['review','auto','off'].includes(informationMode)||(informationMode==='auto'&&p.confirmAutomaticInformation!==true))throw Error('Confirmez le mode des réponses commerciales.');
      const publicAnswers=clean(p.publicAnswers??config.publicAnswers,4000).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
      if(publicAnswers.length>30||publicAnswers.some(x=>x.length>350||/[\u0000-\u001f\u007f<>]/.test(x)))throw Error('Utilisez au maximum 30 réponses de 350 caractères, sans balises.');
      const next={revision:config.revision+1,informationMode,publicAnswers:publicAnswers.join('\n'),prepare:p.prepare,ask:p.ask,questionMode,reply:p.reply??config.reply,autoSend:false,style:p.style,signature:clean(p.signature,600),details:clean(p.details,1000),memory:p.memory===undefined?config.memory:clean(p.memory,2000)};
      return write('mail_config','company',next,{config:next});
    }
    const related=new Map();
    for(const e of events)if(['mail_result','mail_claim','mail_draft_result','mail_draft_claim','mail_question_decision'].includes(e.kind)&&!related.has(e.kind+':'+e.entity))related.set(e.kind+':'+e.entity,e.data);
    const mailRows=rows.filter(r=>r.scope===req.scope&&r.kind==='mail_ingest'&&r.payload&&visible(JSON.parse(r.payload))).sort((a,b)=>a.id-b.id);
    const thread=b=>JSON.stringify([b.mailboxId,b.threadId||b.messageKey,b.from]);
    const newest=new Map();
    for(const row of mailRows)newest.set(thread(JSON.parse(row.payload)),row.entity);
    const trackId=b=>JSON.stringify([b.generation||'',b.mailboxId,b.threadId]);
    const controls=new Map(events.filter(e=>e.kind==='mail_tracking').map(e=>[e.data.trackId,e]));
    const relevant=b=>!!b.quoteFlag||!!b.quote||b.category==='quote_request'||b.category==='information'||!!b.labelKind||b.followed===true;
    const cursorEvent=events.filter(e=>e.kind==='mail_cursor'&&visible(e.data)&&e.data.created===mailbox.created)
      .sort((a,b)=>b.data.checkedAt-a.data.checkedAt)[0];
    if(command==='mail.thread'||command==='mail.track'){
      const row=mailRows.find(r=>r.entity===p.key);
      const b=row&&JSON.parse(row.payload);
      if(!b||!relevant(b)||!/^[a-f0-9]{8,64}$/i.test(b.threadId||''))throw Error('Conversation indisponible pour cette boîte.');
      if(command==='mail.thread'){
        if(!cursorEvent?.entity||!b.messageId)throw Error('Attendez la première relève Gmail de cette boîte.');
        return {write:false,pdf:false,threadRead:{connectionId:cursorEvent.entity,threadId:b.threadId,gmailId:b.gmailId||'',messageId:b.messageId}};
      }
      const id=trackId(b),control=controls.get(id);
      if(!UUID.test(req.requestId)||!['active','paused','done'].includes(p.state)||(control?.id||0)!==p.version||newest.get(thread(b))!==p.key)throw Error('Conversation modifiée. Actualisez le suivi.');
      return write('mail_tracking',row.entity,{trackId:id,state:p.state},{state:p.state});
    }
    const stateOf=(row,b)=>{
      const plan=b.draftPlan,key=row.entity;
      if(!plan)return '';
      const result=related.get('mail_draft_result:'+key);
      const decisionResult=related.get('mail_draft_result:'+key+':decision');
      if(decisionResult)return ['sent','ignored','changed','unverified'].includes(decisionResult.status)?decisionResult.status:'unknown';
      if(related.has('mail_draft_claim:'+key+':decision'))return 'unknown';
      const reviewDraft=result?.status==='created'&&plan.delivery==='review'&&result.draftId;
      if(result&&!reviewDraft)return ['sent','created','changed','unverified'].includes(result.status)?result.status:'unknown';
      if(!reviewDraft&&related.has('mail_draft_claim:'+key))return 'unknown';
      const control=controls.get(trackId(b));
      if(control?.data.state==='paused'||(control?.id||0)!==(b.trackVersion||0))return 'expired';
      if(!plan.gmailId||plan.gmailId!==b.gmailId)return 'legacy';
      if((b.generation||'')!==generation||plan.revision!==config.revision||newest.get(thread(b))!==key)return 'expired';
      if(!result&&Date.now()-Date.parse(b.createdAt)>35*60000)return 'delayed';
      const info=plan.type==='information';
      if((!info&&plan.type!=='question')||!['review','auto'].includes(plan.delivery))return 'planned';
      if((info?config.informationMode==='off':!config.ask)||plan.to!==b.from||plan.threadId!==b.threadId||key!==b.messageKey)return 'expired';
      if(plan.delivery==='auto')return (info?config.informationMode:config.questionMode)==='auto'?'automatic':'expired';
      const decision=related.get('mail_question_decision:'+key);
      return decision?(decision.action==='approve'?'approved':'discarding'):(reviewDraft?'review':'planned');
    };
    if(command==='mail.decide'){
      const row=mailRows.find(r=>r.entity===p.key);
      if(!row||!UUID.test(req.requestId)||!['approve','ignore'].includes(p.action))throw Error('Décision invalide.');
      const b=JSON.parse(row.payload);
      if(stateOf(row,b)!=='review'||p.revision!==config.revision)throw Error('Cette question a changé. Actualisez le rapport.');
      if(p.action==='approve'&&(p.confirm!==true||p.body!==b.draftPlan.body||p.to!==b.from))throw Error('Vérifiez le message et le destinataire.');
      const edited=p.action==='approve'?clean(p.edited??p.body,5000):'';
      if(p.action==='approve'&&(!edited||edited.includes('\u0000')))throw Error('La réponse doit contenir du texte.');
      return write('mail_question_decision',row.entity,{action:p.action,revision:config.revision,edited},{decision:p.action});
    }
    const groups=new Map(),seen=new Set();
    for(const row of mailRows){
      if(seen.has(row.entity))continue;
      seen.add(row.entity);
      const b=JSON.parse(row.payload);
      if(!relevant(b))continue;
      const key=JSON.stringify([b.mailboxId,b.threadId||row.entity,b.from]);
      const g=groups.get(key)||{from:b.from,subject:b.subject,items:[],ids:[],category:b.category};
      if(b.quote?.quoteId&&b.quote.dossierId===b.dossier?.dossierId&&!g.ids.includes(b.quote.quoteId))g.ids.push(b.quote.quoteId);
      if(b.category==='quote_request'||b.quoteFlag===true||b.quote?.source==='email')g.category='quote_request';
      else if(b.category==='information'&&g.category!=='quote_request')g.category='information';
      const control=controls.get(trackId(b));
      g.trackVersion=control?.id||0;
      g.key=row.entity;
      g.state=control?.data.state==='paused'?'paused':control?.data.state==='done'&&control.entity===row.entity?'done':'active';
      g.threadId=/^[a-f0-9]{8,64}$/i.test(b.threadId||'')?b.threadId:'';
      g.labelKind=b.labelKind||'';
      g.needsHuman=g.labelKind==='check';
      g.updated=b.receivedAt||b.createdAt;
      if(b.threadSummary)g.summary=b.threadSummary;
      if(b.fields||b.quote)g.missing=b.quote?[]:b.fields;
      g.items.push({category:b.category,at:b.receivedAt||b.createdAt,summary:b.summary||b.reason,draftType:b.draftPlan?.type||'question',body:related.get('mail_question_decision:'+row.entity)?.edited||b.draftPlan?.body||'',key:row.entity,draft:stateOf(row,b),notice:b.notice||''});
      groups.delete(key);groups.set(key,g);
    }
    const report=[...groups.values()].reverse().map(g=>({...g,documents:g.ids.map(id=>{
      const result=related.get('mail_result:'+id),claim=related.get('mail_claim:'+id);
      const q=quotes.findLast(q=>q.quoteId===id);
      return {id,numero:q?.numero,token:q?.token,missing:q?.missingInformation||[],status:result?.status==='accepted'?(claim?.token===q?.token?'accepted':'earlier'):claim?'unknown':'draft',sent:result?.status==='accepted'?claim?.message:''};
    })}));
    const cursor=cursorEvent?.data;
    const sync=mailbox?{
      checkedAt:cursor?.checkedAt||null,partial:cursor?.partial===true,
      pendingLabels:cursor?.pending?.length||0,labelsReady:cursor?.labelVersion===2&&cursor?.labelReady===true,
      pendingAnalysis:events.filter(e=>e.kind==='mail_queue'&&visible(e.data)).length
    }:null;
    return out({config,report,sync,mailboxAddress:mailbox?.mailboxAddress||''});
  }
  if(command==='audit.list')return out({events:events.filter(e=>!p.entity||e.entity===p.entity).filter(e=>e.data._audit).map(e=>({...e.data._audit,eventId:e.id})).reverse().slice(0,200)});
  const lookup=(list,ref,fields)=>list.filter(r=>fields.some(f=>norm(r[f])&&norm(r[f])===norm(ref)));
  const one=(list,label)=>{if(list.length!==1)throw Error(list.length?'Plusieurs '+label+' correspondent : précisez l’identifiant.':label+' introuvable dans cet espace.');return list[0];};
  const getDossier=id=>one(dossiers.filter(d=>d.dossierId===id),'Dossier');
  const getQuote=()=>{if(p.token)return one(quotes.filter(q=>q.token===p.token),'Devis');let found=lookup(quotes,p.ref||p.quoteId||p.dossierId,['quoteId','numero','dossierId','clientName']);if(!found.length&&p.ref){const ds=dossiers.filter(d=>[d.nom_client,d.prenom_client,d.clientName,d.dossierId].some(v=>norm(v)===norm(p.ref)));found=quotes.filter(q=>ds.some(d=>d.dossierId===q.dossierId));}if(p.version)found=found.filter(q=>q.version===Number(p.version));else if(!quotes.some(q=>norm(q.numero)===norm(p.ref)))found=found.filter(q=>headQuotes().some(h=>h.token===q.token));return one(found,'Devis');};
  if(command==='quote.send'){
    if(req.source!=='app'||p.confirm!==true||(p.expectedScope!==undefined&&p.expectedScope!==req.scope))throw Error('Confirmez l’envoi depuis la fenêtre de l’application.');
    if(!UUID.test(req.requestId))throw Error('Identifiant d’envoi requis.');
    const quote=getQuote();if(!UUID.test(quote.token))throw Error('Jeton PDF invalide.');
    if (quote.source === 'email' && (quote.ttcCents === null || quote.needsReview)) throw Error('Complétez et vérifiez ce brouillon reçu par e-mail avant son envoi.');
    const to=clean(p.to||clientEmail(quote),254),subject=clean(p.subject,200),message=clean(p.message,8000);
    const confirmationTo=String(req.actor?.email||'').trim();
    if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(confirmationTo))throw Error('Adresse de confirmation de votre compte indisponible. Reconnectez-vous.');
    if(!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(to)||/[\r\n]/.test(subject)||!subject||!message)throw Error('Destinataire, objet ou message invalide.');
    const signature=JSON.stringify({token:quote.token,to,subject,message});
    const prior=events.filter(e=>e.requestId===req.requestId);
    if(prior.length){if(prior.some(e=>e.data.signature!==signature))throw Error('Identifiant d’envoi déjà utilisé pour une autre opération.');const result=prior.findLast(e=>e.kind==='mail_result'),confirmation=prior.findLast(e=>e.kind==='mail_confirmation');return out({delivery:result?result.data.status:'unknown',confirmation:confirmation?confirmation.data.status:'unknown',replayed:true});}
    const audit={action:'quote.send_requested',actorUid:req.actor?.uid,actorEmail:req.actor?.email,source:'app',createdAt:now,entity:quote.quoteId,version:quote.version};
    const originalSubject=String(quote.mailSubject||'').replace(/^re:[ ]*/i,'').trim().toLowerCase();const replySubject=subject.replace(/^re:[ ]*/i,'').trim().toLowerCase();const sameThread=activeQuotes.has(quote.quoteId)&&(quote.mailGeneration||'')===generation&&to.toLowerCase()===String(quote.mailFrom||'').toLowerCase()&&quote.source==='email'&&originalSubject&&originalSubject===replySubject&&/^[a-f0-9]{8,64}$/i.test(quote.mailThreadId||'')&&/^<[^<>\r\n]+>$/.test(quote.mailMessageId||'');
    const payload={generation,signature,to,subject,message,confirmationTo,token:quote.token,numero:quote.numero,threadId:sameThread?quote.mailThreadId:'',inReplyTo:sameThread?quote.mailMessageId:'',references:sameThread?String(quote.mailReferences||'').replace(/[\r\n]/g,' ').slice(0,500):'',_audit:audit};
    return {write:false,pdf:false,mail:true,result:{ok:true},mailPlan:payload,claimEvent:{scope:req.scope,kind:'mail_claim',entity:quote.quoteId,requestId:req.requestId,payload:JSON.stringify(payload)}};
  }
  const isWrite=['settings.save','catalog.save','catalog.delete','dossier.save','quote.create','quote.revise'].includes(command);
  if(isWrite){if(!UUID.test(req.requestId))throw Error('requestId UUID obligatoire.');const prior=events.find(e=>e.requestId===req.requestId);if(prior){if(prior.request!==JSON.stringify({command,params:p}))throw Error('requestId déjà utilisé pour une autre opération.');if(prior.kind!==command.split('.')[0])throw Error('requestId déjà utilisé.');return out({replayed:true,[prior.kind==='quote'?'quote':prior.kind==='settings'?'settings':prior.kind==='dossier'?'dossier':'item']:prior.kind==='quote'?decorate(prior.data):prior.data});}}
  if(command==='settings.get')return out({settings});
  if(command==='settings.save'){
    if(p.revision!==settings.revision)throw Error('Paramètres modifiés entre-temps. Actualisez avant de réessayer.');
    const next={revision:settings.revision+1};
    for(const k of ['companyName','companyDetails','intro','comments','footer'])next[k]=clean(p[k]??'',k==='companyName'?160:3000);
    for(const k of ['primaryColor','accentColor']){if(!/^#[0-9a-f]{6}$/i.test(p[k]||''))throw Error('Couleur hexadécimale invalide.');next[k]=p[k];}
    const logo=p.logo??'';if(typeof logo!=='string'||logo.length>350000)throw Error('Logo trop volumineux (250 Ko maximum).');
    if(logo){const m=logo.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);if(!m)throw Error('Logo PNG ou JPEG requis.');const b=Buffer.from(m[2],'base64');if(b.length>256000||!(m[1]==='png'?b.subarray(0,8).toString('hex')==='89504e470d0a1a0a':b[0]===255&&b[1]===216&&b[2]===255))throw Error('Fichier logo invalide.');}
    const textFields=['street','addressExtra','postalCode','city','legalForm','siren','siret','rcsCity','vatNumber','companyEmail','companyPhone','paymentTerms','executionTerms','insuranceInfo','sapNumber','mediator'];
    for(const k of textFields)next[k]=clean(p[k]??'',k.endsWith('Terms')||k==='insuranceInfo'||k==='mediator'?1500:160);
    next.country='France';next.companyDetails='';
    if(!next.companyName||!next.street||!next.city||!/^\d{5}$/.test(next.postalCode))throw Error('Nom, adresse, code postal français à cinq chiffres et ville requis.');
    if(!['EI','SAS','SASU','SARL','EURL','SA','SNC','Association','Autre'].includes(next.legalForm))throw Error('Forme juridique requise.');
    const luhn=s=>[...s].reverse().reduce((a,c,i)=>{let v=Number(c)*(i%2?2:1);return a+(v>9?v-9:v)},0)%10===0;
    if(!/^\d{9}$/.test(next.siren)||/^0{9}$/.test(next.siren)||!luhn(next.siren))throw Error('SIREN invalide : neuf chiffres et clé de contrôle requis.');
    if(next.siret&&(!/^\d{14}$/.test(next.siret)||!next.siret.startsWith(next.siren)||!luhn(next.siret)))throw Error('SIRET invalide ou différent du SIREN.');
    const company=['SAS','SASU','SARL','EURL','SA','SNC'].includes(next.legalForm);
    next.capital=company?num(p.capital,0,100000000000):'';
    if(company&&!next.rcsCity)throw Error('Ville du RCS requise pour une société commerciale.');
    if(!['standard','franchise'].includes(p.vatMode))throw Error('Choisissez le régime de TVA.');next.vatMode=p.vatMode;
    if(next.vatMode==='standard'&&(!/^FR[A-Z0-9]{2}\d{9}$/.test(next.vatNumber)||!next.vatNumber.endsWith(next.siren)))throw Error('Numéro de TVA français requis et cohérent avec le SIREN.');
    if(next.vatMode==='standard'&&/^FR[0-9]{2}/.test(next.vatNumber)&&Number(next.vatNumber.slice(2,4))!==((12+3*(Number(next.siren)%97))%97))throw Error('Clé de contrôle du numéro de TVA incohérente.');
    if(next.companyEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.companyEmail))throw Error('E-mail de l’entreprise invalide.');
    next.validityDays=num(p.validityDays,1,365,0);next.depositPercent=num(p.depositPercent??0,0,100);
    if(!next.paymentTerms||!next.executionTerms)throw Error('Modalités de paiement et date ou délai d’exécution requis.');
    next.logo=logo;return write('settings','company',next,{settings:next});
  }
  if(command==='catalog.list')return out({items:catalog.filter(x=>!x.deleted)});
  if(command==='catalog.save'||command==='catalog.delete'){
    const old=p.id?one(catalog.filter(c=>c.id===p.id&&!c.deleted),'Désignation'):null;
    if(old&&p.revision!==old.revision)throw Error('Catalogue modifié entre-temps. Rechargez avant d’enregistrer.');
    if(command==='catalog.delete'){
      if(quotes.some(q=>q.lines.some(l=>l.catalogId===old.id)))throw Error('Désignation utilisée : désactivez-la pour conserver son historique.');
      const item={...old,deleted:true,active:false,revision:old.revision+1};return write('catalog',item.id,item,{item});
    }
    const label=clean(p.label,160),description=clean(p.description??'',1000),unit=clean(p.unit,30);
    if(!label||!unit)throw Error('Libellé et unité requis.');
    const item={id:old?.id||'CAT-'+token,label,description,unit,price:num(p.price,0,1000000),vat:num(p.vat,0,100),active:p.active!==false,revision:(old?.revision||0)+1,deleted:false};
    return write('catalog',item.id,item,{item});
  }
  if(command==='dossier.list')return out({dossiers});
  if(command==='dossier.search'){
    const result=lookup(dossiers,clean(p.ref||'',160),['dossierId','nom_client','prenom_client','clientName']);
    return out({status:result.length===1?'trouve':result.length?'ambigu':'introuvable',dossiers:result});
  }
  if(command==='dossier.save'){
    const old=p.dossierId?getDossier(p.dossierId):null;
    if(old&&p.revision!==old.revision)throw Error('Dossier modifié entre-temps. Recherchez-le à nouveau.');
    const fields=['nom_client','prenom_client','email_client','telephone_client','prestation','surface','adresse_chantier','adresse_facturation','frequence','notes'];
    const dossier={...(old||{}),dossierId:old?.dossierId||'DOS-'+token,sessionId:old?.sessionId||req.sessionId,revision:(old?.revision||0)+1,updatedAt:now};
    const changes=p.fields;if(!changes||typeof changes!=='object'||Array.isArray(changes))throw Error('Champs de dossier requis.');
    for(const key of Object.keys(changes))if(!fields.includes(key))throw Error('Champ de dossier inconnu : '+key);
    for(const key of fields)dossier[key]=Object.hasOwn(changes,key)?clean(changes[key],key==='notes'?2000:1000):String(old?.[key]||'');
    dossier.clientName=[dossier.prenom_client,dossier.nom_client].filter(Boolean).join(' ');
    if(dossier.email_client&&!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(dossier.email_client))throw Error('E-mail client invalide.');
    if(!dossier.clientName||!dossier.prestation)throw Error('Client identifiable et prestation requis ; les autres champs sont facultatifs.');
    if(!old&&dossiers.some(d=>norm(d.clientName)===norm(dossier.clientName)&&norm(d.prestation)===norm(dossier.prestation))&&!p.confirmNew)throw Error('Demande similaire existante. Recherchez le dossier ou confirmez une nouvelle demande distincte.');
    return write('dossier',dossier.dossierId,dossier,{dossier});
  }
  if(command==='quote.list')return out({quotes:(p.history?quotes:headQuotes()).map(decorate).reverse()});
  if(command==='quote.find') {const quote=decorate(getQuote());return out({quote});}
  if(command==='quote.create'||command==='quote.revise'){
    const old=command==='quote.revise'?getQuote():null;
    if(old&&(!decorate(old).current||decorate(old).conflict)){const heads=current(old);return {result:{ok:false,error:'Version ancienne ou ambiguë. Relire quote.find avec le quoteId sans suffixe de version avant correction.',quoteId:old.quoteId,currentQuote:heads.length===1?decorate(heads[0]):null},write:false,pdf:false};}
    const dossier=getDossier(old?.dossierId||p.dossierId);
    const presentation=old?.documentType==='estimate'?{...old.presentation}:settings;
    const client={...(old&&old.client.revision===dossier.revision?old.client:dossier)};
    if(p.clientFields!==undefined){
      if(!old||!p.clientFields||Array.isArray(p.clientFields)||typeof p.clientFields!=='object')throw Error('Corrections client invalides.');
      const allowed=['nom_client','prenom_client','email_client','telephone_client','prestation','surface','adresse_chantier','adresse_facturation','frequence','notes'];
      for(const key of Object.keys(p.clientFields)){if(!allowed.includes(key))throw Error('Champ client inconnu : '+key);client[key]=clean(p.clientFields[key],key==='notes'?2000:1000);}
      if(!client.nom_client||!client.prestation)throw Error('Nom et prestation requis.');
      if(client.email_client&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email_client))throw Error('E-mail client invalide.');
      client.clientName=[client.prenom_client,client.nom_client].filter(Boolean).join(' ');
    }
    if(old&&(old.presentation?.vatMode||'standard')!==(presentation.vatMode||'standard'))throw Error('Le régime de TVA a changé : créez un nouveau devis pour recalculer toutes ses lignes.');
    let lines;
    const makeLine=(l,index)=>{
      const c=one(catalog.filter(c=>c.id===l.catalogId&&!c.deleted&&c.active),'Désignation active');
      const quantity=num(l.quantity,0.001,1000000,3),price=c.price,vat=presentation.vatMode==='franchise'?0:c.vat;
      const ht=Math.round(Math.round(quantity*1000)*Math.round(price*100)/1000),tax=Math.round(ht*Math.round(vat*100)/10000);
      if(ht>100000000000)throw Error('Montant de ligne trop élevé.');
      return {lineId:token+'-'+index,catalogId:c.id,catalogRevision:c.revision,label:c.label,description:c.description,unit:c.unit,quantity,price,vat,htCents:ht,vatCents:tax};
    };
    if(old){
      lines=quoteLines(old);
      if(p.quantities){for(const change of p.quantities){const l=one(lines.filter(l=>l.lineId===change.lineId),'Ligne');l.quantity=num(change.quantity,0.001,1000000,3);l.htCents=Math.round(Math.round(l.quantity*1000)*Math.round(l.price*100)/1000);l.vatCents=Math.round(l.htCents*Math.round(l.vat*100)/10000);}}
      if(p.removeLineIds){if(!Array.isArray(p.removeLineIds))throw Error('Liste de lignes invalide.');for(const id of p.removeLineIds)one(lines.filter(l=>l.lineId===id),'Ligne');lines=lines.filter(l=>!p.removeLineIds.includes(l.lineId));}
      if(p.lineChanges){
        if(!Array.isArray(p.lineChanges))throw Error('Corrections de lignes invalides.');
        for(const change of p.lineChanges){
          const l=one(lines.filter(l=>l.lineId===change.lineId),'Ligne');
          for(const [key,max] of [['label',160],['description',1000],['unit',30]])if(Object.hasOwn(change,key))l[key]=clean(change[key],max);
          if(!l.label||!l.unit)throw Error('Désignation et unité requises.');
          if(Object.hasOwn(change,'price'))l.price=num(change.price,0,1000000);
          if(Object.hasOwn(change,'vat'))l.vat=num(change.vat,0,100);
          if(presentation.vatMode==='franchise'&&l.vat!==0)throw Error('La franchise de TVA impose un taux nul.');
          l.htCents=Math.round(Math.round(l.quantity*1000)*Math.round(l.price*100)/1000);
          if(l.htCents>100000000000)throw Error('Montant de ligne trop élevé.');
          l.vatCents=Math.round(l.htCents*Math.round(l.vat*100)/10000);
        }
      }
      if(p.addLines){if(!Array.isArray(p.addLines))throw Error('Lignes invalides.');lines.push(...p.addLines.map(makeLine));}
    }else{if(!Array.isArray(p.lines))throw Error('Sélectionnez les désignations et quantités.');lines=p.lines.map(makeLine);}
    if(!lines.length||lines.length>50)throw Error('Le devis doit comporter entre 1 et 50 lignes chiffrées.');
    for(const line of lines){num(line.quantity,0.001,1000000,3);if(!Number.isFinite(line.htCents)||!Number.isFinite(line.vatCents))throw Error('Complétez les quantités et les montants avant de créer une nouvelle version.');}
    const htCents=lines.reduce((s,l)=>s+l.htCents,0),vatCents=lines.reduce((s,l)=>s+l.vatCents,0);
    const quoteId=old?.quoteId||'DEV-'+now.slice(0,10).replace(/-/g,'')+'-'+token.replace(/-/g,'').slice(0,12).toUpperCase();
    const version=(old?.version||0)+1;
    const quote={...(old?.source==='email'?{documentType:'mail-draft',title:old.title,mailGeneration:old.mailGeneration,mailSubject:old.mailSubject,mailFrom:old.mailFrom,mailThreadId:old.mailThreadId,mailMessageId:old.mailMessageId,mailReferences:old.mailReferences,source:'email',needsReview:false}:old?.documentType==='estimate'?{documentType:'estimate',title:old.title,source:old.source||'formulaire-clair-soin'}:{}),missingInformation:legalWarnings(presentation,client),validUntil:new Date(new Date(now).getTime()+(presentation.validityDays||30)*86400000).toISOString(),presentation:JSON.parse(JSON.stringify(presentation)),quoteId,numero:quoteId+'-V'+version,token,version,parentToken:old?.token||null,dossierId:client.dossierId,clientName:client.clientName,client:{...client},sessionId:req.sessionId,createdAt:now,lines,htCents,vatCents,ttcCents:htCents+vatCents,status:'brouillon',reason:clean(p.reason||'Création',500)};
    return write('quote',quoteId,quote,{quote:{...quote,current:true,conflict:false,stale:false}},true);
  }
  throw Error('Commande inconnue.');
}
module.exports={normalize,service,legalWarnings};
