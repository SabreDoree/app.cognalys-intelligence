'use strict';
// API privée, branche mail.thread après contrôle du responsable et de la boîte.
// À la sortie de Service métier, si threadRead est présent, lire via Nango
// GET /gmail/v1/users/me/threads/{threadRead.threadId}?format=full en utilisant
// exclusivement threadRead.connectionId résolu côté serveur. Exécuter presentThread
// sur le résultat HTTP complet et transmettre uniquement sa sortie à Répondre résultat.
// Les autres commandes gardent le parcours Envoi demandé ? puis PDF et écritures.
function presentThread(target,r){
const read=m=>{
 const headers={};
 for(const h of m.payload?.headers||[])if(typeof h.name==='string'&&typeof h.value==='string')headers[h.name.toLowerCase()]=h.value;
 const decode=s=>{try{return Buffer.from(s,'base64url').toString('utf8');}catch{return '';}};
 let plain='',html='',attachments=0;
 const visit=p=>{
  const disposition=(p.headers||[]).find(h=>h.name?.toLowerCase()==='content-disposition')?.value||'';
  if(p.filename||/^attachment/i.test(disposition)){
   if(!(/^inline/i.test(disposition)&&/^image\//i.test(p.mimeType)&&p.headers?.some(h=>h.name?.toLowerCase()==='content-id')))attachments++;
   return;
  }
  if(p.body?.data){if(p.mimeType==='text/plain'&&!plain)plain=decode(p.body.data);if(p.mimeType==='text/html'&&!html)html=decode(p.body.data);}
  for(const part of p.parts||[])visit(part);
 };
 if(m.payload)visit(m.payload);
 const text=plain||html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<br\s*\/?>|<\/p>/gi,'\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&');
 return {headers,text,attachments};
};

 const error=()=>({ok:false,error:'Fil Gmail indisponible ou modifié. Actualisez le suivi ou ouvrez Gmail.'});
 const source=r.body;
 if(r.statusCode!==200||!source||source.id!==target.threadId||!Array.isArray(source.messages))return error();
 const messages=source.messages.filter(m=>m.threadId===target.threadId&&!m.labelIds?.some(l=>l==='TRASH'||l==='SPAM'));
 if(!messages.some(m=>(target.gmailId?m.id===target.gmailId:true)&&(read(m).headers['message-id']||'gmail:'+m.id).trim()===target.messageId))return error();
 let left=200000,partial=false;
 const conversation=[];
 for(const m of messages.sort((a,b)=>Number(b.internalDate)-Number(a.internalDate))){
  if(left<=0){partial=true;break;}
  const {headers,text,attachments}=read(m);
  const body=text.slice(0,Math.min(20000,left));
  if(body.length<text.length)partial=true;
  left-=body.length;
  const time=Number(m.internalDate);
  conversation.push({at:Number.isFinite(time)?new Date(time).toISOString():null,from:(headers.from||'').slice(0,240),
    direction:m.labelIds?.includes('DRAFT')?'draft':m.labelIds?.includes('SENT')?'sent':'received',body,attachments});
 }
 return {ok:true,conversation:conversation.reverse(),partial};
}
module.exports={presentThread};
