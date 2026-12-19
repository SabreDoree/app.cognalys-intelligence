'use strict';
const AgentMail = (() => {
  function identity() {
    const {user, access} = CognalysAuth.state;
    if (!user?.uid || !access?.authorized || access.role !== 'manager' || !access.scope) return null;
    return JSON.stringify([user.uid, access.scope]);
  }
  function controls() {
    if (!identity()) return '<p class="company-help">Seul un responsable de l’entreprise peut connecter une boîte mail.</p>';
    const owner = identity();
    queueMicrotask(() => {
      const panel = document.querySelector('[data-mail-panel]');
      if (panel && owner === identity()) run(panel, 'status');
    });
    return `<div data-mail-panel>
      <div class="actions" style="justify-content:center;flex-wrap:wrap;margin:22px 0 12px">
        <button type="button" class="primary" data-mail-action="connect" disabled>Connecter ma boîte mail</button>
        <button type="button" class="secondary" data-mail-action="status">Vérifier la connexion</button>
      </div>
      <p class="company-help" role="status" aria-live="polite">La connexion s’ouvre dans une nouvelle fenêtre. Aucun devis ne sera envoyé à cette étape.</p>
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
    const current = () => panel.isConnected && owner === identity();
    const busy = value => {
      panel.setAttribute('aria-busy', String(value));
      panel.querySelectorAll('button').forEach(button => button.disabled = value);
    };
    busy(true);
    message.textContent = action === 'connect' ? 'Préparation de la connexion…' : 'Vérification en cours…';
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
      const result = await QuoteAPI.request('mail/connect', {action, expectedScope: CognalysAuth.state.access.scope});
      if (!current()) return;
      if (result?.ok !== true) throw Error();
      if (result.connected === true) {
        connect.hidden = true;
        message.textContent = 'Boîte Gmail associée à votre entreprise. Relève automatique toutes les 15 minutes.';
        waitingFor = null;
      } else if (action === 'connect') {
        const link = trustedLink(result.connectLink);
        if (!popup) { window.location.assign(link); return; }
        if (popup.closed) { message.textContent = 'Connexion annulée.'; return; }
        popup.location.replace(link);
        popup = null;
        waitingFor = owner;
        message.textContent = 'Terminez la connexion dans Google, puis revenez ici pour la vérifier.';
      } else if (result.connected === false) {
        connect.hidden = false;
        message.textContent = 'Aucune boîte Gmail associée pour le moment.';
      } else throw Error();
    } catch {
      unavailable = true;
      if (current()) message.textContent = 'Connexion Gmail indisponible. Utilisez « Vérifier la connexion » pour réessayer.';
    } finally {
      if (popup && !popup.closed) popup.close();
      busy(false);
      if (unavailable && action === 'status') connect.disabled = true;
    }
  }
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
  const statuses={draft:'Brouillon · non envoyé',accepted:'Envoi accepté',earlier:'Version précédente envoyée',unknown:'Envoi à vérifier'};
  const questions={review:'Brouillon à approuver',automatic:'Envoi automatique prévu à la prochaine relève',approved:'Approuvé · envoi prévu à la prochaine relève',ignored:'Ignoré',expired:'Brouillon obsolète · aucun envoi',sent:'Envoi accepté par Gmail',planned:'Brouillon Gmail en préparation',unknown:'Résultat à vérifier dans Gmail',created:'Brouillon créé dans Gmail'};
  const info=t=>'<details class="am-info"><summary aria-label="Explication">i</summary><p>'+escape(t)+'</p></details>';
  function link(q){
    if(q?.source!=='email')return '';
    const label='Devis généré par l’agent Mail';
    return identity()?'<a class="am-link" href="#agent-mail/'+encodeURIComponent(q.quoteId)+'">'+label+' ↗</a>':'<span class="am-link">'+label+'</span>';
  }
  function options(c){
    const row=(key,label,help)=>'<div class="am-row"><label><input type="checkbox" name="'+key+'" '+(c[key]?'checked':'')+'> '+label+'</label>'+info(help)+'</div>';
    return `<details class="am-box"><summary>Autorisations et rédaction</summary>
      <form data-am-form>
      ${row('prepare','Préparer les devis en brouillon','Utilise votre catalogue et le moteur de devis. Si vous décochez cette option, les demandes restent visibles dans le rapport.')}
      ${row('reply','Préparer un accusé de réception dans Gmail','L’agent rédige un accusé de réception pour une demande ou des précisions. Vous vérifiez le brouillon dans Gmail et décidez de l’envoyer.')}
      <div class="am-row"><strong>Questions pour compléter le devis</strong>${info('L’agent demande uniquement les informations manquantes, par exemple le téléphone, les adresses de facturation et d’intervention ou les quantités. Les réponses incertaines restent à valider.')}</div>
      <label>Que doit faire l’agent quand il manque une information ?
        <select name="questionMode">${Object.entries({review:'Préparer un brouillon à approuver dans l’application',auto:'Envoyer les questions sans mon approbation',off:'Ne pas préparer de questions'}).map(([v,t])=>'<option value="'+v+'" '+(v===(c.questionMode||'review')?'selected':'')+'>'+t+'</option>').join('')}</select>
      </label>
      <p>En mode automatique, seule la première demande claire d’un fil peut déclencher un envoi direct. Les échanges suivants restent à approuver. Les réglages s’appliquent aux nouveaux messages et annulent les questions en attente.</p>
      <div class="am-row am-danger"><label><input type="checkbox" disabled> Autoriser l’agent à envoyer le devis à ma place · Déconseillé</label>${info('Un prix, un destinataire ou une quantité erronés peuvent engager votre entreprise. Prenez le temps de maîtriser l’outil et de relire chaque devis. L’envoi automatique est verrouillé.')}</div>
      <p>Les accusés de réception seuls restent en brouillon Gmail. Chaque devis nécessite votre confirmation.</p>
      <label>Style d’écriture<select name="style">${Object.entries({professional:'Professionnel',warm:'Chaleureux',brief:'Concis'}).map(([v,t])=>'<option value="'+v+'" '+(v===c.style?'selected':'')+'>'+t+'</option>').join('')}</select></label>
      <label>Informations à toujours inclure<textarea rows="3" maxlength="1000" name="details" placeholder="Délais, modalités de rendez-vous…">${escape(c.details)}</textarea></label>
      <label>Signature<textarea rows="3" maxlength="600" name="signature" placeholder="Nom, entreprise et coordonnées">${escape(c.signature)}</textarea></label>
      <div class="actions"><button class="primary">Enregistrer pour l’entreprise</button><span role="status"></span></div></form></details>`;
  }
  function page(s,revise){
    const owner=identity();
    if(!owner)return '<h1>Agent Mail</h1>'+controls();
    queueMicrotask(()=>loadReport(document.querySelector('[data-am-report]'),s,owner,revise));
    return '<div class="am-page"><h1>Agent Mail</h1><p class="lead">Une boîte partagée pour votre entreprise · Relève toutes les 15 minutes</p><details class="am-box" open><summary>Connexion Gmail</summary>'+controls()+'</details><div data-am-report>Chargement du rapport…</div></div>';
  }
  async function loadReport(root,s,owner,revise){
    const current=()=>root?.isConnected&&owner===identity();
    if(!current())return;
    const expectedScope=CognalysAuth.state.access.scope;
    try{
      const {report,config}=await QuoteAPI.call(s.sessionId,'mail.report',{expectedScope});
      if(!current())return;
      const target=location.hash.split('/')[1];
      const pending=report.reduce((n,g)=>n+g.documents.filter(d=>d.status==='draft'||d.status==='earlier').length,0);
      root.innerHTML=options(config)+`<div class="list-heading"><h2>Rapport des échanges</h2><button class="secondary" data-am-refresh>Actualiser</button></div>
      <p>${report.length} fil(s) · ${report.filter(g=>g.category==='quote_request').length} demande(s) · ${pending} devis en attente</p>
      <div class="actions"><select aria-label="Filtrer les échanges" data-am-filter><option value="">Tous les échanges</option><option value="reviewQuestions">Questions à approuver</option><option value="pending">Devis en attente</option>${Object.entries(labels).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select></div>
      <div data-am-list></div>`;
      const list=root.querySelector('[data-am-list]');
      function draw(filter){
        const groups=report.filter(g=>!filter||filter==='reviewQuestions'&&g.items.some(i=>i.draft==='review')||(filter==='pending'?g.documents.some(d=>['draft','earlier'].includes(d.status)):g.items.some(i=>i.category===filter)));
        list.innerHTML=groups.map(g=>`<details class="am-box" ${g.ids.includes(target)?'open data-am-target':''}>
        <summary>${g.items.some(i=>i.draft==='review')?'<span class="tag amber">Question à approuver</span> ':''}<span class="tag blue">${escape(labels[g.category]||'Autre')}</span> ${escape(g.subject||'Sans objet')}<small>${escape(g.from)} · ${g.items.length} message(s) ${g.documents.map(d=>' · '+statuses[d.status]).join('')}</small></summary>
        ${g.items.map(i=>`<section><strong>${escape(labels[i.category])} · ${escape(new Date(i.at).toLocaleString('fr-FR'))}</strong><p>${escape(i.summary||'Aucun résumé disponible.')}</p>${i.notice?'<p>'+escape(i.notice)+'</p>':''}${i.body?'<strong>'+(i.draftType==='reply'?'Réponse · ':'Question · ')+escape(questions[i.draft])+'</strong><p>'+escape(i.body)+'</p>'+(i.draft==='review'?'<div class="actions"><button class="primary" data-am-vote="approve" data-key="'+escape(i.key)+'">Approuver et envoyer</button><button class="secondary" data-am-vote="ignore" data-key="'+escape(i.key)+'">Ignorer</button><span role="status"></span></div>':''):''}</section>`).join('')}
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
          if(action==='approve'&&!window.confirm('Envoyer ces questions à '+g.from+' à la prochaine relève ?\n\n'+item.body))return;
          const zone=vote.parentElement;
          zone.querySelectorAll('button').forEach(b=>b.disabled=true);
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
        if(questionMode==='auto'&&!window.confirm('Autoriser les questions automatiques pour cette entreprise, sans relecture humaine ? Les devis resteront à valider.'))return;
        button.disabled=true;
        try{const r=await QuoteAPI.call(s.sessionId,'mail.configure',{expectedScope,revision:config.revision,prepare:f.has('prepare'),reply:f.has('reply'),questionMode,ask:questionMode!=='off',confirmAutomaticQuestions:questionMode==='auto',autoSend:false,style:f.get('style'),details:f.get('details'),signature:f.get('signature')});
          if(current()){await loadReport(root,s,owner,revise);const updated=root.querySelector('form');if(updated){updated.closest('details').open=true;updated.querySelector('[role=status]').textContent='Réglages enregistrés pour les prochains messages.';}}
        }catch(error){msg.textContent=error.message;}finally{button.disabled=false;}
      };
    }catch(error){if(current())root.textContent=error.message;}
  }
  return {controls,page,link};
})();
