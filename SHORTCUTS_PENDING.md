# Raccourcis personnels en préparation

Interface prête, non déployée. La branche dépend de deux commandes serveur à implémenter après lecture du workflow actif via MCP.

- `preferences.get` renvoie `{ok:true, shortcuts:null|[identifiants], revision:null|string}`.
- `preferences.save` reçoit `{shortcuts:[identifiants], revision:null|string}` et renvoie la liste et sa nouvelle révision après persistance.
- Identifier le propriétaire avec le UID Firebase vérifié côté serveur. Ne pas accepter de UID fourni par le navigateur. Les préférences sont personnelles, indépendantes du rôle et de l’entreprise. Lecture et écriture autorisées aux comptes actifs, y compris lecture seule pour cette préférence uniquement.
- Autoriser uniquement les huit routes de `assets/shortcuts.js`, sans doublons. Conserver une liste vide. Rejeter une révision obsolète pour éviter d’écraser des choix plus récents.
- Tester deux UID distincts et deux appareils, les erreurs, les changements de compte et les mises à jour concurrentes avant publication.

Tests locaux Chrome avec service simulé réussis pour sélection, restauration après rechargement, isolation de deux comptes, erreur serveur et quatre largeurs. Aucun workflow modifié. Le MCP configuré échoue lors de sa requête initialize malgré une réautorisation OAuth réussie. Ne pas annoncer la synchronisation opérationnelle avant vérification réelle.
