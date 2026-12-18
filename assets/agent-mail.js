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
        message.textContent = 'Boîte Gmail associée à votre entreprise. La collecte des messages est gérée séparément.';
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
  return {controls};
})();
