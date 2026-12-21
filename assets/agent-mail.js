'use strict';
const AgentMail = (() => {
  function identity() {
    const {user, access} = CognalysAuth.state;
    if (!user?.uid || !access?.authorized || access.role !== 'manager' || !access.scope) return null;
    return JSON.stringify([user.uid, access.scope]);
  }
  function controls() {
    if (!identity()) return '<p class="company-help">Seul un responsable de l’entreprise peut connecter une boîte mail.</p>';
    return `<div data-mail-panel>
      <div class="actions" style="justify-content:center;flex-wrap:wrap;margin:22px 0 12px">
        <button type="button" class="primary" data-mail-action="connect" hidden>Connecter ma boîte mail</button>
        <button type="button" class="secondary" data-mail-action="disconnect" style="color:var(--danger)" hidden>Déconnecter la boîte mail</button>
        <button type="button" class="secondary" data-mail-action="status">Vérifier la connexion</button>
      </div>
      <p class="company-help" role="status" aria-live="polite">Le classement est synchronisé en arrière-plan avec le libellé Gmail « Cognalys - Demandes de devis ».</p>
    </div>`;
  }
  function trustedLink(value) {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !['connect.nango.dev','app.nango.dev','api.nango.dev'].includes(u.hostname)) throw Error('Lien refusé');
    return u.href;
  }
  let waitingFor;
  async function run(panel, action) {
    const owner = identity();
    if (!owner || !panel?.isConnected || panel.getAttribute('aria-busy') === 'true') return;
    const message = panel.querySelector('[role=status]');
    const connect = panel.querySelector('[data-mail-action=connect]');
    const address=panel.closest('[data-am-connection]').querySelector('[data-am-address]');
    const refresh=()=>{
      const root=document.querySelector('[data-am-report]');
      if(!root)return;
      const list=root.querySelector('[data-am-list]');
      if(list)list.replaceChildren();
      root.querySelector('[data-am-refresh]')?.click();
    };
    const disconnect=panel.querySelector('[data-mail-action=disconnect]');
    if(action==='disconnect'&&(!panel.dataset.revision||!window.confirm('Déconnecter '+(address.textContent||'la boîte Gmail partagée de cette entreprise')+' et retirer ses associations Gmail dans Nango ? Les nouvelles collectes et les réponses en attente seront arrêtées. Vos messages, dossiers et devis seront conservés.')))return;
    const current = () => panel.isConnected && owner === identity();
    const busy = value => {
      panel.setAttribute('aria-busy', String(value));
      panel.querySelectorAll('button').forEach(button => button.disabled = value);
    };
    busy(true);
    disconnect.hidden=true;
    message.textContent = action === 'disconnect' ? 'Déconnexion en cours…' : action === 'connect' ? 'Préparation de la connexion…' : 'Vérification en cours…';
    let popup, unavailable = false;
    try {
      if (action === 'connect') {
        popup = window.open('about:blank', '_blank');
        if (popup) {
          popup.opener = null;
          popup.document.title = 'Connexion Gmail';
          popup.document.body.textContent = 'Ouverture de Nango…';
        }
      }
      const result = await QuoteAPI.request('mail/connect', {action, expectedScope: CognalysAuth.state.access.scope,...(action==='disconnect'?{confirm:true,revision:panel.dataset.revision}:{})});
      if (!current()) return;
      if (result?.ok !== true) throw Error();
      if(action==='disconnect'){
        if(!result.detached||result.connected!==false)throw Error();
        waitingFor=null;
        delete panel.dataset.revision;
        connect.hidden=false;
        connect.textContent='Connecter une autre boîte Gmail';
        message.textContent=result.removed?'Boîte déconnectée. Vous pouvez associer une autre boîte Gmail.':'Boîte déconnectée de Cognalys. Une autorisation peut subsister dans Nango. Vous pouvez connecter une autre boîte ou retirer l’ancien accès depuis votre compte Google.';
        address.textContent='';
        refresh();
      } else if (result.connected === true) {
        panel.dataset.revision=result.revision||'';
        disconnect.hidden=!result.revision;
        if(popup&&!popup.closed)popup.close();
        connect.hidden = true;
        message.textContent = result.needsReconnect?'Connexion Gmail à renouveler. Déconnectez la boîte pour la remplacer.':'Boîte Gmail associée à votre entreprise. Relève automatique toutes les 15 minutes.';
        const changed=!!waitingFor||address.textContent!==(result.email||'');
        address.textContent=result.email||'';
        if(result.email)message.textContent=result.labelReady?'Boîte associée. Le libellé « Cognalys - Demandes de devis » est prêt.':'Boîte associée. Le libellé Gmail sera vérifié à la prochaine relève.';
        else if(!result.needsReconnect)message.textContent='Boîte associée. Adresse indisponible pour le moment.';
        waitingFor = null;
        if(changed)refresh();
      } else if (action === 'connect') {
        const link = trustedLink(result.connectLink);
        if (!popup) { window.location.assign(link); return; }
        if (popup.closed) { message.textContent = 'Connexion annulée.'; return; }
        popup.location.replace(link);
        popup = null;
        waitingFor = owner;
        message.textContent = 'Terminez la connexion dans Google, puis revenez ici pour la vérifier.';
      } else if (result.connected === false) {
        address.textContent='';
        connect.hidden = false;
        message.textContent = 'Aucune boîte Gmail associée pour le moment.';
      } else throw Error();
    } catch {
      unavailable = true;
      if (current()) message.textContent = action==='disconnect'?'Déconnexion non confirmée. Vérifiez la connexion avant de réessayer.':'Connexion Gmail indisponible. Utilisez « Vérifier la connexion » pour réessayer.';
    } finally {
      if (popup && !popup.closed) popup.close();
      busy(false);
      if (unavailable && action === 'status') connect.disabled = true;
    }
  }
  document.addEventListener('toggle',event=>{
    if(event.target.matches?.('[data-am-connection]')&&event.target.open)run(event.target.querySelector('[data-mail-panel]'),'status');
  },true);
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-mail-action]');
    if (button) run(button.closest('[data-mail-panel]'), button.dataset.mailAction);
  });
  window.addEventListener('focus', () => {
    if (waitingFor && waitingFor === identity()) {
      waitingFor = null;
      run(document.querySelector('[data-mail-panel]'), 'status');
    }
  });
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const labels={quote_request:'Demande de devis',advertising:'Publicité',spam:'Indésirable',review:'À vérifier',other:'Autre'};
  const statuses={draft:'Devis prêt à envoyer',accepted:'Envoi accepté',earlier:'Version précédente envoyée',unknown:'Envoi à vérifier'};
  const questions={legacy:'Ancienne proposition sans confirmation Gmail. Aucun rattrapage automatique.',changed:'Fil ou brouillon modifié dans Gmail. Action annulée.',unverified:'Vérification Gmail impossible. Action suspendue.',delayed:'En attente depuis plus de 35 minutes. Vérifiez Gmail avant de répondre.',review:'Brouillon Gmail à approuver',automatic:'Envoi automatique en cours · confirmation Gmail attendue',approved:'Approuvé · envoi en cours',discarding:'Suppression du brouillon en cours',ignored:'Refusé · brouillon supprimé',expired:'Brouillon obsolète · aucun envoi',sent:'Envoi accepté par Gmail',planned:'Brouillon Gmail en préparation',unknown:'Résultat à vérifier dans Gmail',created:'Brouillon créé dans Gmail'};
  const info=t=>'<details class="am-info"><summary aria-label="Explication">i</summary><p>'+escape(t)+'</p></details>';
  function link(q){
    if(q?.source!=='email')return '';
    const label='Devis généré par l’agent Mail';
    return identity()&&q.activeMail!==false?'<a class="am-link" href="#agent-mail/'+encodeURIComponent(q.quoteId)+'">'+label+' ↗</a>':'<span class="am-link">'+label+'</span>';
  }
  function options(c){
    const row=(key,label,help)=>'<div class="am-row"><label><input type="checkbox" name="'+key+'" '+(c[key]?'checked':'')+'> '+label+'</label>'+info(help)+'</div>';
    return `<details class="am-box"><summary>Autorisations, mémoire et rédaction</summary>
      <form data-am-form>
      ${row('prepare','Préparer les devis en brouillon','Le devis est créé après réception des prestations, quantités, adresses et téléphone. Si vous décochez cette option, les demandes restent visibles dans le rapport.')}
      ${row('reply','Préparer un accusé de réception dans Gmail','L’agent rédige un accusé de réception pour une demande ou des précisions. Vous vérifiez le brouillon dans Gmail et décidez de l’envoyer.')}
      <div class="am-row"><strong>Questions pour compléter le devis</strong>${info('L’agent demande uniquement les informations manquantes, par exemple le téléphone, les adresses de facturation et d’intervention ou les quantités. Les réponses incertaines restent à valider.')}</div>
      <label>Que doit faire l’agent quand il manque une information ?
        <select name="questionMode">${Object.entries({review:'Créer un brouillon Gmail à approuver dans Agent Mail',auto:'Envoyer les questions sans mon approbation',off:'Ne pas préparer de questions'}).map(([v,t])=>'<option value="'+v+'" '+(v===(c.questionMode||'review')?'selected':'')+'>'+t+'</option>').join('')}</select>
      </label>
      <p>En mode automatique, l’agent poursuit l’échange tant que le client apporte des précisions. Il demande seulement ce qui manque et vous laisse la main si la réponse est ambiguë ou répétitive. Les réglages s’appliquent aux nouveaux messages et annulent les questions en attente.</p>
      <div class="am-row am-danger"><label><input type="checkbox" disabled> Autoriser l’agent à envoyer le devis à ma place · Déconseillé</label>${info('Un prix, un destinataire ou une quantité erronés peuvent engager votre entreprise. Prenez le temps de maîtriser l’outil et de relire chaque devis. L’envoi automatique est verrouillé.')}</div>
      <p>Les accusés de réception seuls restent en brouillon Gmail. Chaque devis nécessite votre confirmation.</p>
      <label>Mémoire de l’entreprise
        <textarea rows="5" maxlength="2000" name="memory" aria-describedby="am-memory-help" placeholder="Ex. Pour les vitrages, demander si les deux faces sont accessibles. Nous intervenons dans toute la métropole de Lyon.">${escape(c.memory)}</textarea>
      </label>
      <p id="am-memory-help">Indiquez les habitudes de l’équipe, les zones desservies et les précisions utiles pour vos devis. Cette mémoire est partagée avec l’IA pour les prochains mails de cette entreprise. Évitez les secrets et les données de vos clients. Seul le catalogue fixe les désignations et les prix. 2 000 caractères maximum.</p>
      <label>Style d’écriture<select name="style">${Object.entries({professional:'Professionnel',warm:'Chaleureux',brief:'Concis'}).map(([v,t])=>'<option value="'+v+'" '+(v===c.style?'selected':'')+'>'+t+'</option>').join('')}</select></label>
      <label>Informations à toujours inclure<textarea rows="3" maxlength="1000" name="details" placeholder="Délais, modalités de rendez-vous…">${escape(c.details)}</textarea></label>
      <label>Signature<textarea rows="3" maxlength="600" name="signature" placeholder="Nom, entreprise et coordonnées">${escape(c.signature)}</textarea></label>
      <div class="actions"><button class="primary">Enregistrer pour l’entreprise</button><span role="status"></span></div></form></details>`;
  }
  function page(s,revise){
    const owner=identity();
    if(!owner)return '<h1>Agent Mail</h1>'+controls();
    queueMicrotask(()=>loadReport(document.querySelector('[data-am-report]'),s,owner,revise));
    return '<div class="am-page"><h1>Agent Mail</h1><p class="lead">Demandes de devis · Relève toutes les 15 minutes</p><details class="am-box" data-am-connection><summary>Connexion Gmail <span class="reference" data-am-address></span></summary>'+controls()+'</details><div data-am-report>Chargement du rapport…</div></div>';
  }
  async function loadReport(root,s,owner,revise){
    if(!root)return;
    const requestId=Symbol();
    root.mailRequest=requestId;
    const current=()=>root.isConnected&&root.mailRequest===requestId&&owner===identity();
    if(!current())return;
    const expectedScope=CognalysAuth.state.access.scope;
    try{
      const {report:received,config,mailboxAddress,sync}=await QuoteAPI.call(s.sessionId,'mail.report',{expectedScope});
      const report=received.filter(g=>g.category==='quote_request');
      if(!current())return;
      const address=root.closest('.am-page').querySelector('[data-am-address]');
      if(address)address.textContent=mailboxAddress||'';
      const target=location.hash.split('/')[1];
      const pending=report.reduce((n,g)=>n+g.documents.filter(d=>d.status==='draft'||d.status==='earlier').length,0);
      const health=[];
      if(sync){
        health.push(sync.checkedAt?'Dernière relève réussie le '+new Date(sync.checkedAt).toLocaleString('fr-FR'):'Première relève non confirmée');
        if(sync.checkedAt&&Date.now()-sync.checkedAt>35*60000)health.push('Relève en retard. Vérifiez la connexion Gmail.');
        if(sync.partial)health.push('Relève incomplète. Les messages en échec seront repris.');
        if(sync.pendingAnalysis)health.push(sync.pendingAnalysis+' message(s) en attente d’analyse');
        if(sync.pendingLabels)health.push(sync.pendingLabels+' libellé(s) Gmail en attente');
      }
      const alerts=report.filter(g=>['unknown','changed','unverified','delayed','legacy'].includes(g.items.at(-1)?.draft)).length;
      if(alerts)health.push(alerts+' conversation(s) à vérifier dans Gmail');
      root.innerHTML=options(config)+(health.length?'<p role="status">'+escape(health.join(' · '))+'</p>':'')+`<div class="list-heading"><h2>Demandes de devis</h2><button class="secondary" data-am-refresh>Actualiser</button></div>
      <p>${report.length} demande(s) · ${pending} devis en attente</p>
      <div class="actions"><select aria-label="Filtrer les échanges" data-am-filter><option value="">Toutes les demandes</option><option value="reviewQuestions">Questions à approuver</option><option value="pending">Devis en attente</option></select></div>
      <div data-am-list></div>`;
      const list=root.querySelector('[data-am-list]');
      function draw(filter){
        const groups=report.filter(g=>!filter||filter==='reviewQuestions'&&g.items.some(i=>i.draft==='review')||(filter==='pending'?g.documents.some(d=>['draft','earlier'].includes(d.status)):g.items.some(i=>i.category===filter)));
        list.innerHTML=groups.map(g=>`<details class="am-box" ${g.ids.includes(target)?'open data-am-target':''}>
        <summary>${g.items.some(i=>i.draft==='review')?'<span class="tag amber">Question à approuver</span> ':''}<span class="tag blue">${escape(labels[g.category]||'Autre')}</span> ${escape(g.subject||'Sans objet')}<small>${escape(g.from)} · ${g.items.length} message(s) ${g.documents.map(d=>' · '+statuses[d.status]).join('')}</small></summary>
        ${g.summary?'<p><strong>Résumé du fil</strong> '+escape(g.summary)+'</p>':''}
        ${g.missing?.length?'<p><strong>À obtenir</strong> '+escape(g.missing.join(', '))+'</p>':''}
        ${g.items.map(i=>`<section><strong>${escape(labels[i.category])} · ${escape(new Date(i.at).toLocaleString('fr-FR'))}</strong><p>${escape(i.summary||'Aucun résumé disponible.')}</p>${i.notice?'<p>'+escape(i.notice)+'</p>':''}${i.body&&i.draft!=='ignored'?'<strong>'+(i.draftType==='reply'?'Réponse · ':'Question · ')+escape(questions[i.draft])+'</strong><p>'+escape(i.body)+'</p>'+(i.draft==='review'?'<div class="actions"><button class="primary" style="background:#ffcf47;color:#241900;border-color:#dea80c" data-am-vote="approve" data-key="'+escape(i.key)+'">Approuver le message</button><button class="secondary" style="background:#b91c32;color:#fff;border-color:#b91c32" data-am-vote="ignore" data-key="'+escape(i.key)+'">Refuser et supprimer le brouillon</button><span role="status"></span></div>':''):''}</section>`).join('')}
        ${g.documents.map(d=>`<section><strong>${escape(d.numero)} · ${escape(statuses[d.status])}</strong>
        ${d.sent?'<p>Message transmis avec le devis</p><p>'+escape(d.sent)+'</p>':''}
        ${d.missing.length?'<p>À compléter · '+escape(d.missing.join(', '))+'</p>':''}
        <div class="actions"><button class="secondary" data-am-doc="${escape(d.token)}" data-op="preview">Voir le PDF</button><button class="secondary" data-am-doc="${escape(d.token)}" data-op="revise">Corriger</button>
        ${['draft','earlier'].includes(d.status)?'<button class="primary" data-op="send" data-am-doc="'+escape(d.token)+'">Relire et envoyer</button>':''}</div></section>`).join('')}</details>`).join('')||'<p class="am-box">Aucun échange pour cette sélection.</p>';
      }
      draw('');
      if(target)list.querySelector('[data-am-target]')?.scrollIntoView({block:'start'});
      root.querySelector('[data-am-refresh]').onclick=()=>loadReport(root,s,owner,revise);
      root.querySelector('[data-am-filter]').onchange=e=>draw(e.target.value);
      list.onclick=async e=>{
        const vote=e.target.closest('[data-am-vote]');
        if(vote&&current()){
          const key=vote.dataset.key,action=vote.dataset.amVote;
          const g=report.find(g=>g.items.some(i=>i.key===key)),item=g?.items.find(i=>i.key===key);
          if(item?.draft!=='review')return;
          if(action==='ignore'&&!window.confirm('Supprimer ce brouillon de réponse dans Gmail ? Le message reçu sera conservé.'))return;
          if(action==='approve'&&!window.confirm('Envoyer maintenant à '+g.from+' le texte affiché ici ? Si le fil ou le brouillon a changé, Cognalys suspendra l’envoi.\n\n'+item.body))return;
          const zone=vote.parentElement;
          zone.querySelectorAll('button').forEach(b=>b.disabled=true);
          zone.querySelector('[role=status]').textContent=action==='approve'?'Envoi en cours…':'Suppression en cours…';
          try{
            await QuoteAPI.call(s.sessionId,'mail.decide',{expectedScope,key,action,revision:config.revision,confirm:action==='approve',body:item.body,to:g.from});
            if(current())await loadReport(root,s,owner,revise);
          }catch(error){zone.querySelector('[role=status]').textContent=error.message+' Actualisez le rapport.';}
          return;
        }
        const b=e.target.closest('[data-am-doc]');if(!b||!current())return;
        try{
          const {quote}=await QuoteAPI.call(s.sessionId,'quote.find',{token:b.dataset.amDoc});
          if(!current())return;
          if(b.dataset.op==='preview')return await QuotePDF.action(s.sessionId,quote,'preview');

          if(b.dataset.op==='send')return SendQuote.open({quote,sessionId:s.sessionId});
          revise(quote);
        }catch(error){if(current())b.textContent=error.message;}
      };
      const form=root.querySelector('form');
      form.onsubmit=async e=>{
        e.preventDefault();e.stopPropagation();if(!current())return;
        const f=new FormData(form),msg=form.querySelector('[role=status]'),button=form.querySelector('button');
        const questionMode=f.get('questionMode');
        if(questionMode==='auto'&&!window.confirm('Autoriser l’agent à poursuivre chaque échange et à envoyer les questions manquantes sans relecture humaine ? Les devis resteront à valider.'))return;
        button.disabled=true;
        try{const r=await QuoteAPI.call(s.sessionId,'mail.configure',{expectedScope,revision:config.revision,prepare:f.has('prepare'),reply:f.has('reply'),questionMode,ask:questionMode!=='off',confirmAutomaticQuestions:questionMode==='auto',autoSend:false,memory:f.get('memory'),style:f.get('style'),details:f.get('details'),signature:f.get('signature')});
          if(current()){await loadReport(root,s,owner,revise);const updated=root.querySelector('form');if(updated){updated.closest('details').open=true;updated.querySelector('[role=status]').textContent='Réglages enregistrés pour les prochains messages.';}}
        }catch(error){msg.textContent=error.message;}finally{button.disabled=false;}
      };
    }catch(error){if(current())root.textContent=error.message;}
  }
  return {controls,page,link};
})();
