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
if(typeof module!=='undefined')module.exports={preferences,preferenceState,preferenceScope};
