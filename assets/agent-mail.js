'use strict';
const AgentMail = (() => {
  const cadence = 'Relève Gmail (heure de Paris) · 8 h–18 h toutes les 10 min · 18 h–23 h toutes les 30 min · 23 h–8 h toutes les 1 h 30';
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
      <p class="company-help" role="status" aria-live="polite">Gmail classe les nouveaux messages sous « Cognalys - Demandes de devis », « Cognalys - Informations » ou « Cognalys - À vérifier ».</p>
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
        message.textContent = result.needsReconnect?'Connexion Gmail à renouveler. Déconnectez la boîte pour la remplacer.':'Boîte Gmail associée à votre entreprise. '+cadence;
        const changed=!!waitingFor||address.textContent!==(result.email||'');
        address.textContent=result.email||'';
        if(result.email)message.textContent=result.labelReady?'Boîte associée. Le libellé Devis est prêt. Les autres seront vérifiés à la prochaine relève.':'Boîte associée. Les libellés seront vérifiés à la prochaine relève.';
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
  const labels={information:'Informations',quote_request:'Demande de devis',advertising:'Publicité',spam:'Indésirable',review:'À vérifier',other:'Autre'};
  const statuses={draft:'Devis prêt à envoyer',accepted:'Envoi accepté',earlier:'Version précédente envoyée',unknown:'Envoi à vérifier'};
  const questions={legacy:'Ancienne proposition sans confirmation Gmail. Aucun rattrapage automatique.',changed:'Fil ou brouillon modifié dans Gmail. Action annulée.',unverified:'Vérification Gmail impossible. Action suspendue.',delayed:'En attente depuis plus de 35 minutes. Vérifiez Gmail avant de répondre.',review:'Brouillon Gmail à approuver',automatic:'Envoi automatique en cours · confirmation Gmail attendue',approved:'Approuvé · envoi en cours',discarding:'Suppression du brouillon en cours',ignored:'Refusé · brouillon supprimé',expired:'Brouillon obsolète · aucun envoi',sent:'Envoi accepté par Gmail',planned:'Brouillon Gmail en préparation',unknown:'Résultat à vérifier dans Gmail',created:'Brouillon créé dans Gmail'};
  function link(q){
    if(q?.source!=='email')return '';
    const label='Devis généré par l’agent Mail';
    return identity()&&q.activeMail!==false?'<a class="am-link" href="#agent-mail/'+encodeURIComponent(q.quoteId)+'">'+label+' ↗</a>':'<span class="am-link">'+label+'</span>';
  }
  const modes={off:'Désactivé',review:'À valider',auto:'Automatique'};
  function autoSummary(c){
    const labels=[];
    if(c.questionMode==='auto')labels.push('questions de devis');
    if(c.informationMode==='auto')labels.push('renseignements');
    return labels.length?'Envoi automatique · '+labels.join(' et '):'Aucun envoi automatique';
  }
  function options(c){
    const modeRow=(key,title,help)=>{
      const value=c[key]||'review';
      return `<div class="am-perm">
        <div><strong id="am-${key}">${title}</strong><p id="am-${key}-help">${help}</p></div>
        <div class="am-modes" role="radiogroup" aria-labelledby="am-${key}" aria-describedby="am-${key}-help">
          ${Object.entries(modes).map(([v,t])=>`<label class="am-choice am-${v}"><input type="radio" name="${key}" value="${v}" ${v===value?'checked':''}><span><b aria-hidden="true">${({off:'×',review:'◷',auto:'✓'})[v]}</b>${t}</span></label>`).join('')}
        </div></div>`;
    };
    const toggle=(key,title,help)=>`<label class="am-perm"><span><strong>${title}</strong><small>${help}</small></span><span class="am-switch"><input type="checkbox" role="switch" name="${key}" ${c[key]?'checked':''}><span aria-hidden="true"></span></span></label>`;
    const tabs={rules:'Autorisations',knowledge:'Connaissances',writing:'Rédaction'};
    return `<details class="am-box am-prefs"><summary>Autorisations de l’agent <span class="am-summary">${autoSummary(c)}</span></summary>
      <form data-am-form>
        <div class="am-tabs" role="group" aria-label="Réglages de l’agent">${Object.entries(tabs).map(([key,title])=>`<button type="button" class="secondary" data-am-tab="${key}" aria-pressed="${key==='rules'}" aria-controls="am-${key}">${title}</button>`).join('')}</div>
        <div id="am-rules" data-am-panel="rules">
          <h3>Réponses aux clients</h3>
          <div class="am-guide">
            <div><strong>Désactivé</strong>Le message est classé, sans proposer ce type de réponse.</div>
            <div><strong>À valider</strong>Vous pouvez modifier le brouillon, l’envoyer ou le refuser ici.</div>
            <div><strong>Automatique</strong>L’agent peut envoyer sans relecture. En cas de doute, il vous laisse la main.</div>
          </div>
          ${modeRow('questionMode','Compléter une demande de devis','Demander les précisions manquantes, par exemple la surface ou l’adresse du chantier. L’agent attend une information nouvelle avant de relancer.')}
          ${modeRow('informationMode','Répondre aux questions commerciales','Utiliser vos réponses publiques ou confirmer une prestation active. Les tarifs, remises et engagements nécessitent votre attention.')}
          <p class="am-hint" data-am-no-facts>Pour répondre sur vos horaires ou votre zone d’intervention, ajoutez des réponses publiques dans Connaissances.</p>
          <h3>Préparation des documents</h3>
          ${toggle('prepare','Préparer le devis PDF','Créer un brouillon dans Cognalys dès que le dossier est complet. Les tarifs proviennent du catalogue. Ce droit est indépendant des questions au client.')}
          ${toggle('reply','Préparer un accusé de réception','Remercier le client dans la réponse à sa demande de devis. Si le message contient seulement un accusé, il reste en brouillon dans Gmail.')}
          <div class="am-perm"><div><strong>Envoyer le devis au client</strong><p>Le responsable relit le PDF et confirme son envoi depuis Cognalys.</p></div><span class="am-locked">Validation obligatoire</span></div>
          <p class="am-hint">Tant que Gmail est connecté, la relève et le classement restent actifs. Vous pouvez suspendre l’agent sur un fil depuis Conversations.</p>
        </div>
        <div id="am-knowledge" data-am-panel="knowledge" hidden>
          <label>Réponses publiques de l’entreprise
            <textarea name="publicAnswers" maxlength="4000" rows="5" aria-describedby="am-public-help" placeholder="Nous intervenons à Lyon et Villeurbanne.&#10;Nous sommes ouverts le samedi de 9 h à 12 h.">${escape(c.publicAnswers)}</textarea>
          </label>
          <p id="am-public-help">L’agent peut reprendre ces phrases dans ses réponses aux clients. Une réponse complète par ligne, sans prix ni données confidentielles. Maximum 30 lignes de 350 caractères, dans la limite de 4 000 caractères.</p>
          <label>Mémoire interne de l’entreprise
            <textarea rows="4" maxlength="2000" name="memory" aria-describedby="am-memory-help" placeholder="Pour les vitrages, demander si les deux faces sont accessibles.">${escape(c.memory)}</textarea>
          </label>
          <p id="am-memory-help">Ces consignes sont transmises à l’IA pour préparer les devis. Évitez les secrets et les données de vos clients. 2 000 caractères maximum.</p>
        </div>
        <div id="am-writing" data-am-panel="writing" hidden>
          <label>Ton des réponses<select name="style">${Object.entries({professional:'Professionnel',warm:'Chaleureux',brief:'Concis'}).map(([v,t])=>'<option value="'+v+'" '+(v===c.style?'selected':'')+'>'+t+'</option>').join('')}</select></label>
          <label>Mentions à ajouter aux réponses<textarea rows="3" maxlength="1000" name="details" placeholder="Modalités de rendez-vous, délais habituels…">${escape(c.details)}</textarea></label>
          <label>Signature<textarea rows="3" maxlength="600" name="signature" placeholder="Nom, entreprise et coordonnées">${escape(c.signature)}</textarea></label>
          <p>Les mentions et la signature sont aussi visibles dans les réponses automatiques.</p>
        </div>
        <div class="am-save">
          <p>Les modifications concernent toute l’entreprise. Enregistrer invalide les propositions en attente dans Cognalys. Les brouillons restent dans Gmail.</p>
          <div class="actions"><button type="reset" class="secondary" disabled>Annuler</button><button type="submit" class="primary" disabled>Enregistrer les modifications</button></div>
          <span role="status" aria-live="polite"></span>
        </div>
      </form></details>`;
  }
  function nextPoll(ms){
    const paris=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    for(let i=1;i<=180;i++){
      const time=(Math.floor(ms/60000)+i)*60000;
      const [h,m]=paris.format(time).split(':').map(Number);
      if(h>=8&&h<18?m%10===0:h>=18&&h<23?m%30===0:((h+1)%24*60+m)%90===0)return time;
    }
  }
  function pollBar(sync,mailboxAddress,config){
    const fmt=(at,dateStyle)=>new Date(at).toLocaleString('fr-FR',{timeZone:'Europe/Paris',dateStyle,timeStyle:'short'});
    const checked=sync?.checkedAt;
    const hint=mailboxAddress?(checked?'Dernière relève réussie le '+fmt(checked,'short'):'Première relève non confirmée'):'Vérifiez ou connectez votre boîte dans Connexion Gmail.';
    return `<div class="am-poll">
      <div><strong>${escape(hint)}</strong>
        ${mailboxAddress?`<small>Prochaine relève à ${escape(fmt(nextPoll(Date.now())))} · Paris</small><small>${autoSummary(config)}</small>`:''}</div>
      <button type="button" class="primary" data-am-poll aria-describedby="am-poll-note" ${mailboxAddress?'':'disabled'}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-14-4M4 13a8 8 0 0 0 14 4"/></svg>
        <span>Actualiser maintenant</span>
      </button>
      <small id="am-poll-note">Relève les nouveaux mails de cette boîte et applique les autorisations enregistrées, y compris les envois automatiques.</small>
      <span data-am-poll-status role="status" aria-live="polite"></span>
    </div>`;
  }
  function page(s,revise){
    const owner=identity();
    if(!owner)return '<h1>Agent Mail</h1>'+controls();
    queueMicrotask(()=>loadReport(document.querySelector('[data-am-report]'),s,owner,revise));
    return '<div class="am-page"><h1>Agent Mail</h1><p class="lead">Devis et renseignements commerciaux<br>'+cadence+'</p><details class="am-box" data-am-connection><summary>Connexion Gmail <span class="reference" data-am-address></span></summary>'+controls()+'</details><div data-am-report>Chargement du rapport…</div></div>';
  }
  async function loadReport(root,s,owner,revise,notice=''){
    if(!root)return;
    const requestId=Symbol();
    root.mailRequest=requestId;
    const current=()=>root.isConnected&&root.mailRequest===requestId&&owner===identity();
    if(!current())return;
    const expectedScope=CognalysAuth.state.access.scope;
    try{
      const {report:received,config,mailboxAddress,sync}=await QuoteAPI.call(s.sessionId,'mail.report',{expectedScope});
      const report=received;
      if(!current())return;
      const address=root.closest('.am-page').querySelector('[data-am-address]');
      if(address)address.textContent=mailboxAddress||'';
      const target=location.hash.split('/')[1];
      const pending=report.reduce((n,g)=>n+g.documents.filter(d=>d.status==='draft'||d.status==='earlier').length,0);
      const health=[];
      if(sync){
        if(sync.checkedAt&&Date.now()>nextPoll(sync.checkedAt)+5*60000)health.push('Relève en retard. Vérifiez la connexion Gmail.');
        if(sync.partial)health.push('Relève incomplète. Les messages en échec seront repris.');
        if(sync.pendingAnalysis)health.push(sync.pendingAnalysis+' message(s) en attente d’analyse');
        if(sync.pendingLabels)health.push(sync.pendingLabels+' libellé(s) Gmail en attente');
      }

      if(sync&&!sync.labelsReady)health.push('Libellés Gmail en cours de synchronisation');
      const when=at=>at?new Date(at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'';
      const state=g=>{
        if(g.state==='paused'||g.state==='done')return g.state;
        const i=g.items.at(-1);
        if(i.draft==='review')return 'approve';
        if(g.needsHuman||['legacy','changed','unverified','unknown','delayed','expired'].includes(i.draft))return 'check';
        if(['approved','automatic','planned','discarding'].includes(i.draft))return 'processing';
        if(g.documents.some(d=>['draft','earlier'].includes(d.status)))return 'ready';
        if(g.documents.some(d=>d.status==='unknown'))return 'check';
        if(i.draft==='sent')return i.draftType==='question'?'waiting':'answered';
        if(i.draft==='created')return 'gmail';
        if(i.draft==='ignored')return 'ignored';
        if(g.documents.some(d=>d.status==='accepted'))return 'quoted';
        return i.category==='other'?'received':'check';
      };
      const stages={approve:'À approuver',check:'À vérifier',paused:'En pause',done:'Traité',processing:'En préparation',ready:'Devis à valider',waiting:'Attente du client',answered:'Répondu',gmail:'Brouillon Gmail',ignored:'Refusé',quoted:'Devis envoyé',received:'Nouvelle réponse'};
      const needs=g=>['approve','check','ready'].includes(state(g));
      const filters={'':'Toutes les conversations',action:'À traiter',approve:'À approuver',check:'À vérifier',information:'Informations',quote_request:'Devis',pending:'Devis à valider',waiting:'Attente du client',answered:'Répondu',paused:'En pause',done:'Traité'};
      const matches=(g,f)=>!f||f==='action'&&needs(g)||f==='pending'&&g.documents.some(d=>['draft','earlier'].includes(d.status))||f===state(g)||f===g.category||f==='information'&&g.items.some(i=>i.category==='information');
      const count=f=>report.filter(g=>matches(g,f)).length;
      const selection=root.querySelector('[data-am-filter]')?.value||'';
      const term=root.querySelector('[data-am-search]')?.value||'';
      const opened=new Set([...root.querySelectorAll('details[data-am-key][open]')].map(e=>e.dataset.amKey));
      const settingsOpen=!!root.querySelector('.am-prefs')?.open;
      const panelName=root.querySelector('[data-am-tab][aria-pressed=true]')?.dataset.amTab||'rules';
      root.innerHTML=pollBar(sync,mailboxAddress,config)+options(config)+(health.length?'<p role="status">'+escape(health.join(' · '))+'</p>':'')+`<div class="list-heading"><h2>Conversations</h2><button class="secondary" type="button" data-am-refresh title="Recharge le rapport sans interroger Gmail">Relire le rapport</button></div>
        <div class="am-counts">${[['','Conversations',report.length],['approve','À approuver',count('approve')],['check','À vérifier',count('check')],['pending','Devis à valider',pending]].map(([f,title,n])=>`<button type="button" class="secondary" data-am-show="${f}"><strong>${n}</strong>${title}</button>`).join('')}</div>
        <div class="am-filters"><input type="search" data-am-search placeholder="Client, objet ou résumé" aria-label="Rechercher une conversation">
        <select aria-label="Filtrer les conversations" data-am-filter>${Object.entries(filters).map(([v,title])=>`<option value="${v}">${title}</option>`).join('')}</select></div>
        <div data-am-list></div>`;
      const list=root.querySelector('[data-am-list]'),filter=root.querySelector('[data-am-filter]'),search=root.querySelector('[data-am-search]');
      filter.value=selection;search.value=term;
      const actions=g=>{
        if(!g.threadId)return '';
        const url='https://mail.google.com/mail/u/?authuser='+encodeURIComponent(mailboxAddress||'')+'#all/'+encodeURIComponent(g.threadId);
        return `<div class="actions am-track">
          <button type="button" class="secondary" data-am-thread>Lire le fil Gmail</button><a class="am-link" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Ouvrir Gmail ↗</a>
          <button class="secondary" data-am-state="${g.state==='paused'?'active':'paused'}">${g.state==='paused'?'Réactiver l’agent':'Mettre en pause'}</button>
          ${g.state==='paused'?'':`<button class="secondary" data-am-state="${g.state==='done'?'active':'done'}">${g.state==='done'?'Rouvrir':'Marquer comme traité'}</button>`}
          <span role="status"></span></div><div data-am-messages></div>`;
      };
      const itemView=i=>`<section class="am-item">
          <strong>${escape(labels[i.category]||'Message reçu')}</strong> <small>${escape(when(i.at))}</small>
          <p>${escape(i.summary||'Aucun résumé disponible.')}</p>
          ${i.notice?'<p>'+escape(i.notice)+'</p>':''}
          ${i.body&&i.draft!=='ignored'?`<strong>${i.draftType==='question'?'Question':'Réponse'} · ${escape(questions[i.draft])}</strong>
          ${i.draft==='review'?`<textarea aria-label="Réponse à envoyer" data-am-edit rows="7" maxlength="5000">${escape(i.body)}</textarea>
          <div class="actions"><button class="primary" data-am-vote="approve" data-key="${escape(i.key)}">Valider et envoyer</button><button class="secondary am-refuse" data-am-vote="ignore" data-key="${escape(i.key)}">Refuser et supprimer le brouillon</button><span role="status"></span></div>`:'<p>'+escape(i.body)+'</p>'}`:''}
        </section>`;
      const folded=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
      function draw(){
        const q=folded(search.value.trim());
        const groups=report.filter(g=>matches(g,filter.value)&&(!q||folded([g.from,g.subject,g.summary,...g.items.map(i=>i.summary)].join(' ')).includes(q)));
        list.innerHTML=groups.map(g=>`<details class="am-box" data-am-key="${escape(g.key)}" ${g.ids.includes(target)?'open data-am-target':opened.has(g.key)?'open':''}>
        <summary><span class="tag ${needs(g)?'amber':'blue'}">${escape(stages[state(g)])}</span> ${escape(g.subject||'Sans objet')}<small>${escape(g.from)} · ${escape(labels[g.category]||'Échange')} · ${escape(when(g.updated))}</small></summary>
        ${g.summary?'<p><strong>Résumé du fil</strong> '+escape(g.summary)+'</p>':''}
        ${g.missing?.length?'<p><strong>À obtenir</strong> '+escape(g.missing.join(', '))+'</p>':''}
        ${actions(g)}
        ${g.items.map(itemView).join('')}
        ${g.documents.map(d=>`<section><strong>${escape(d.numero)} · ${escape(statuses[d.status])}</strong>
        ${d.sent?'<p>Message transmis avec le devis</p><p>'+escape(d.sent)+'</p>':''}
        ${d.missing.length?'<p>À compléter · '+escape(d.missing.join(', '))+'</p>':''}
        <div class="actions"><button class="secondary" data-am-doc="${escape(d.token)}" data-op="preview">Voir le PDF</button><button class="secondary" data-am-doc="${escape(d.token)}" data-op="revise">Corriger</button>
        ${['draft','earlier'].includes(d.status)?'<button class="primary" data-op="send" data-am-doc="'+escape(d.token)+'">Relire et envoyer</button>':''}</div></section>`).join('')}</details>`).join('')||'<p class="am-box">Aucun échange pour cette sélection.</p>';
      }
      draw();
      root.querySelectorAll('[data-am-show]').forEach(b=>b.onclick=()=>{filter.value=b.dataset.amShow;search.value='';draw();});
      search.oninput=draw;filter.onchange=draw;
      if(target)list.querySelector('[data-am-target]')?.scrollIntoView({block:'start'});
      root.querySelector('[data-am-poll-status]').textContent=notice;

      list.onclick=async e=>{
        const button=e.target.closest('[data-am-thread],[data-am-state]');
        if(button&&current()){
          const box=button.closest('[data-am-key]'),g=report.find(x=>x.key===box.dataset.amKey);
          if(!g)return;
          const state=button.dataset.amState,zone=box.querySelector('.am-track [role=status]'),messages=box.querySelector('[data-am-messages]');
          if(!state&&messages.childElementCount){messages.replaceChildren();button.textContent='Lire le fil Gmail';return;}
          if(state&&!window.confirm(state==='paused'?'Suspendre les réponses de l’agent sur ce fil ? Les propositions en attente seront annulées dans Cognalys. Les brouillons Gmail seront conservés.':state==='done'?'Marquer cet échange comme traité et annuler les propositions en attente ? Un nouveau message rouvrira le suivi.':'Réactiver le traitement pour les prochains messages de ce fil ?'))return;
          button.disabled=true;zone.textContent=state?'Enregistrement…':'Lecture Gmail…';
          try{
            if(state){
              await QuoteAPI.call(s.sessionId,'mail.track',{expectedScope,key:g.key,state,version:g.trackVersion});
              if(current())await loadReport(root,s,owner,revise);
            }else{
              const data=await QuoteAPI.call(s.sessionId,'mail.thread',{expectedScope,key:g.key});
              if(!current()||!box.isConnected)return;
              messages.innerHTML=`<div class="am-history"><strong>Messages dans Gmail</strong>${data.partial?'<p>Affichage partiel. Ouvrez Gmail pour lire le fil complet.</p>':''}${data.conversation.map(m=>`<article class="${m.direction==='received'?'am-in':'am-out'}"><strong>${escape(({draft:'Brouillon',sent:'Envoyé',received:'Reçu'})[m.direction])}</strong> · ${escape(when(m.at))}<small>${escape(m.from)}</small><p>${escape(m.body||'Message sans texte')}</p>${m.attachments?'<small>'+Number(m.attachments)+' pièce(s) jointe(s) dans Gmail</small>':''}</article>`).join('')}</div>`;
              button.textContent='Masquer le fil Gmail';zone.textContent='';
            }
          }catch(error){if(current())zone.textContent=error.message;}finally{button.disabled=false;}
          return;
        }

        const vote=e.target.closest('[data-am-vote]');
        if(vote&&current()){
          const key=vote.dataset.key,action=vote.dataset.amVote;
          const g=report.find(g=>g.items.some(i=>i.key===key)),item=g?.items.find(i=>i.key===key);
          if(item?.draft!=='review')return;
          const edited=vote.closest('section').querySelector('[data-am-edit]').value.trim();
          if(action==='approve'&&!edited){window.alert('Rédigez une réponse avant de valider.');return;}
          if(action==='ignore'&&!window.confirm('Supprimer ce brouillon de réponse dans Gmail ? Le message reçu sera conservé.'))return;
          if(action==='approve'&&!window.confirm('Envoyer maintenant à '+g.from+' le texte ci-dessous ? Si le fil ou le brouillon a changé, Cognalys suspendra l’envoi.\n\n'+edited))return;
          const zone=vote.parentElement;
          zone.querySelectorAll('button').forEach(b=>b.disabled=true);
          zone.querySelector('[role=status]').textContent=action==='approve'?'Envoi en cours…':'Suppression en cours…';
          try{
            await QuoteAPI.call(s.sessionId,'mail.decide',{expectedScope,key,action,revision:config.revision,confirm:action==='approve',body:item.body,edited:action==='approve'?edited:undefined,to:g.from});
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
      const form=root.querySelector('[data-am-form]'),prefs=form.closest('details');
      const save=form.querySelector('[type=submit]'),reset=form.querySelector('[type=reset]'),msg=form.querySelector('[role=status]');
      const tabs=[...form.querySelectorAll('[data-am-tab]')];
      const selectPanel=name=>{
        tabs.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.amTab===name)));
        form.querySelectorAll('[data-am-panel]').forEach(p=>p.hidden=p.dataset.amPanel!==name);
      };
      tabs.forEach(b=>b.onclick=()=>selectPanel(b.dataset.amTab));
      prefs.open=settingsOpen;
      selectPanel(panelName);
      const values=()=>JSON.stringify([...new FormData(form)]);
      const initial=values();
      let saving=false;
      const update=()=>{
        const dirty=values()!==initial;
        reset.disabled=save.disabled=saving||!dirty;
        form.querySelector('[data-am-no-facts]').hidden=!!form.elements.publicAnswers.value.trim()||form.elements.informationMode.value==='off';
        msg.textContent=dirty?'Modifications non enregistrées.':'';
      };
      form.oninput=update;
      form.onreset=()=>queueMicrotask(update);
      update();
      const canRefresh=()=>{
        if(saving||root.polling)return false;
        if(values()!==initial){prefs.open=true;msg.textContent='Enregistrez ou annulez les modifications avant d’actualiser.';msg.scrollIntoView({block:'nearest'});return false;}
        if([...list.querySelectorAll('[data-am-edit]')].some(t=>t.value!==t.defaultValue)){
          return window.confirm('Actualiser effacera le texte modifié dans la réponse en cours. Continuer ?');
        }
        return true;
      };
      root.querySelector('[data-am-refresh]').onclick=()=>{if(current()&&canRefresh())loadReport(root,s,owner,revise);};
      const poll=root.querySelector('[data-am-poll]'),feedback=root.querySelector('[data-am-poll-status]');
      poll.onclick=async()=>{
        if(!current()||!mailboxAddress||poll.disabled||!canRefresh())return;
        root.polling=true;poll.disabled=true;
        const others=[...root.children].filter(el=>!el.contains(poll));
        others.forEach(el=>el.inert=true);
        const caption=poll.querySelector('span');
        caption.textContent='Relève en cours…';
        poll.setAttribute('aria-busy','true');
        feedback.textContent='Vérification de Gmail et traitement des nouveaux messages…';
        try{
          const r=await QuoteAPI.request('mail/connect',{action:'refresh',expectedScope,expectedMailbox:mailboxAddress});
          if(!current())return;
          if(r.ok!==true||(!r.busy&&!Number.isSafeInteger(r.processed)))throw Error('Relève non confirmée. Relisez le rapport avant de réessayer.');
          const status=r.busy?'Une relève est déjà en cours. Relisez le rapport dans un instant.':r.partial?'Relève partielle. Vérifiez les messages en attente.':r.processed===0?'Relève terminée. Aucun nouveau message.':r.processed===1?'Relève terminée. Un nouveau message traité.':'Relève terminée. '+r.processed+' nouveaux messages traités.';
          await loadReport(root,s,owner,revise,status);
        }catch(error){if(current())feedback.textContent=error.message||'Relève non confirmée.';}
        finally{
          root.polling=false;
          others.forEach(el=>el.inert=false);
          if(poll.isConnected){caption.textContent='Actualiser maintenant';poll.disabled=false;poll.removeAttribute('aria-busy');}
        }
      };
      form.onsubmit=async e=>{
        e.preventDefault();e.stopPropagation();if(!current()||saving||save.disabled)return;
        const f=new FormData(form);
        const questionMode=f.get('questionMode'),informationMode=f.get('informationMode');
        const publicAnswers=f.get('publicAnswers');
        const facts=publicAnswers.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
        if(facts.length>30||facts.some(x=>x.length>350||/[<>\u0000-\u001f\u007f]/.test(x))){
          selectPanel('knowledge');form.elements.publicAnswers.focus();
          msg.textContent='Utilisez au maximum 30 lignes de 350 caractères, sans balises ni tabulations.';return;
        }
        const automatic=[];
        if(questionMode==='auto')automatic.push('les questions pour compléter un devis');
        if(informationMode==='auto')automatic.push('les réponses commerciales issues de vos phrases publiques ou du catalogue');
        if(automatic.length&&!window.confirm('Autoriser l’agent à envoyer sans relecture '+automatic.join(' et ')+' ? Les devis restent soumis à votre validation.'))return;
        saving=true;save.disabled=reset.disabled=true;form.inert=true;
        msg.textContent='Enregistrement…';
        try{
          await QuoteAPI.call(s.sessionId,'mail.configure',{expectedScope,revision:config.revision,prepare:f.has('prepare'),reply:f.has('reply'),informationMode,publicAnswers,confirmAutomaticInformation:informationMode==='auto',questionMode,ask:questionMode!=='off',confirmAutomaticQuestions:questionMode==='auto',autoSend:false,memory:f.get('memory'),style:f.get('style'),details:f.get('details'),signature:f.get('signature')});
          if(current()){
            await loadReport(root,s,owner,revise);
            const updated=root.querySelector('[data-am-form]');
            if(updated&&identity()===owner)updated.querySelector('[role=status]').textContent='Réglages enregistrés pour les prochains messages.';
          }
        }catch(error){if(current())msg.textContent=error.message;}
        finally{saving=false;form.inert=false;if(form.isConnected)save.disabled=reset.disabled=false;}
      };
    }catch(error){if(current())root.textContent=error.message;}
  }
  return {controls,page,link};
})();
