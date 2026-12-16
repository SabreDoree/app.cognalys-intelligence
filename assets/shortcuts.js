'use strict';
const Shortcuts=(()=>{
 const actions=[
 ['formulaire','Dossiers clients','Vos demandes et coordonnées','form','blue'],
 ['devis','Créer un devis','Préparer un nouveau document','pen','blue'],
 ['conversation','Assistant devis','Dicter ou écrire une demande','mic','violet'],
 ['devis-pdf','Devis PDF','Consulter et gérer vos documents','file','blue'],
 ['agent-telephonique','Agent Téléphonique','Prochainement','phone','green'],
 ['agent-mail','Agent Mail','Prochainement','mail','violet'],
 ['rapport','Rapport','Prochainement','chart','blue'],
 ['parametres','Paramètres','Catalogue et entreprise','form','green']
 ];
 const defaults=['formulaire','devis','conversation'];
 let epoch=0;
 let owner='',selected=defaults.slice(),revision=null,ready=false,error='',loading=false,dialog;
 const identity=()=>CognalysAuth.state.access?.authorized?CognalysAuth.state.user?.uid||'':'';
 const valid=ids=>Array.isArray(ids)&&ids.length<=actions.length&&ids.every(id=>actions.some(a=>a[0]===id))&&new Set(ids).size===ids.length;
 const available=()=>actions.filter(a=>a[0]!=='devis'||CognalysAuth.state.access?.role!=='viewer');
 const refresh=()=>document.dispatchEvent(new Event('shortcutschange'));
 async function read(){
  const uid=identity();if(!uid||loading)return;
  const ticket=++epoch;owner=uid;loading=true;ready=false;error='';refresh();
  try{const r=await QuoteAPI.call(crypto.randomUUID(),'preferences.get');
   if(identity()!==uid||owner!==uid||epoch!==ticket)return;
   if(r.shortcuts!==null&&!valid(r.shortcuts))throw Error('Préférences illisibles.');
   selected=r.shortcuts===null?defaults.slice():r.shortcuts;revision=r.revision??null;ready=true;
  }catch(e){if(identity()===uid&&owner===uid&&epoch===ticket)error='Vos raccourcis ne peuvent pas être chargés. Réessayez.';}
  finally{if(owner===uid&&epoch===ticket){loading=false;refresh();}}
 }
 function view(){
  const list=available().filter(a=>selected.includes(a[0]));
  return `<section class="quick-home"><div class="quick-heading"><div><span class="quick-eyebrow">VOTRE ESPACE</span><h1>Raccourcis rapides</h1><p>Vos actions préférées, à portée de main.</p></div><button class="secondary" data-shortcuts-edit ${ready?'':'disabled'}>${Icons.svg('pen',17)}Personnaliser</button></div>
   <p class="quick-status" role="status">${error||(!ready?'Chargement de vos raccourcis…':'Synchronisés avec votre compte.')}${error?'<button class="secondary" data-shortcuts-retry>Réessayer</button>':''}</p>
   <div class="quick-grid">${list.map(([id,label,desc,icon,tone])=>`<a class="quick-card" href="#${id}"><span class="quick-icon ${tone}">${Icons.svg(icon,25)}</span>${desc==='Prochainement'?'<span class="quick-soon">Prochainement</span>':''}<h2>${label}</h2><p>${desc==='Prochainement'?'Découvrir ce qui arrive':desc}</p><span class="quick-arrow">${Icons.svg('right',19)}</span></a>`).join('')}
   <button class="quick-add" data-shortcuts-edit ${ready?'':'disabled'}>${Icons.svg('plus',24)}<span>Ajouter un raccourci</span></button></div></section>`;
 }
 function open(){
  if(!ready||owner!==identity())return;
  if(!dialog){dialog=document.createElement('dialog');dialog.id='shortcuts-editor';dialog.setAttribute('aria-labelledby','shortcuts-title');document.body.append(dialog);}
  dialog.innerHTML=`<form><h2 id="shortcuts-title">Votre accueil, à votre façon</h2><p>Choisissez les actions à retrouver sur tous vos appareils.</p><div class="quick-choices">${available().map(([id,label,desc,icon,tone])=>`<label><span class="quick-icon ${tone}">${Icons.svg(icon,21)}</span><span>${label}<small>${desc}</small></span><input type="checkbox" name="shortcut" value="${id}" ${selected.includes(id)?'checked':''}></label>`).join('')}</div><p role="alert" class="error" hidden></p><div class="actions"><button type="button" class="secondary" data-shortcuts-cancel>Annuler</button><button class="primary">Enregistrer</button></div></form>`;
  dialog.querySelector('[data-shortcuts-cancel]').onclick=()=>{dialog.close();read();};
  dialog.querySelector('form').onsubmit=async e=>{
   e.preventDefault();const ticket=epoch,uid=identity(),form=e.currentTarget,ids=[...form.querySelectorAll('input:checked')].map(e=>e.value);
   form.querySelectorAll('button,input').forEach(e=>e.disabled=true);form.querySelector('.primary').textContent='Enregistrement…';
   try{const r=await QuoteAPI.call(crypto.randomUUID(),'preferences.save',{shortcuts:ids,revision});
    if(owner!==uid||identity()!==uid||epoch!==ticket)return;
    if(!valid(r.shortcuts))throw Error('Réponse invalide.');
    selected=r.shortcuts;revision=r.revision;ready=true;dialog.close();refresh();
   }catch(e){if(owner!==uid||identity()!==uid||epoch!==ticket)return;const msg=form.querySelector('[role=alert]');msg.hidden=false;msg.textContent='Enregistrement impossible. Vos choix restent ouverts. Réessayez ou annulez pour recharger.';}
   finally{form.querySelectorAll('button,input').forEach(e=>e.disabled=false);form.querySelector('.primary').textContent='Enregistrer';}
  };
  dialog.showModal();
 }
 document.addEventListener('click',e=>{if(e.target.closest('[data-shortcuts-edit]'))open();if(e.target.closest('[data-shortcuts-retry]'))read();});
 CognalysAuth.subscribe(()=>{const uid=identity();if(uid!==owner){epoch++;owner=uid;loading=false;ready=false;selected=defaults.slice();revision=null;error='';dialog?.close();if(uid)read();}});
 window.addEventListener('hashchange',()=>{if((location.hash==='#accueil'||!location.hash)&&identity()&&!dialog?.open)read();});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&(!location.hash||location.hash==='#accueil')&&!dialog?.open)read();});
 return {view,read};
})();
