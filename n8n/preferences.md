# Raccourcis personnels

L’accueil lit les raccourcis avec `preferences.get` et les enregistre avec `preferences.save` via l’API privée existante.

La portée `personal-shortcuts:<uid>` est dérivée uniquement du compte vérifié par le workflow d’authentification. Les préférences sont personnelles et indépendantes de l’entreprise et du rôle. Le rôle lecture seule peut enregistrer ses propres préférences, sans acquérir de droit métier.

Les huit identifiants autorisés sont listés dans `preferences.cjs`. Une liste vide signifie aucun raccourci. `null` signifie que le compte utilise encore la sélection initiale. La sauvegarde envoie la révision lue. Une révision obsolète est refusée. Les événements simultanés sont départagés par l’ordre des identifiants enregistrés, puis relus avant confirmation. Les rejeux utilisent le requestId.

## Intégration dans le workflow actif

Workflow `DkVsfDUoyZIjCDyh`, version `eda82a46-5872-490a-8782-4e70f29da5ed`.

- Le nœud Espace privé dérive la portée personnelle pour les deux commandes de préférences, après autorisation du compte.
- Service métier contient les fonctions de `preferences.cjs` et appelle `preferences(req, rows, token)` pour ces deux commandes avant la logique métier existante.
- Les événements utilisent la table déjà employée par l’API, dans la portée personnelle.
- Après Conserver instantané, Raccourcis personnels enregistrés ? dirige ces écritures vers Relire raccourcis personnels puis Confirmer raccourcis personnels. Les autres écritures conservent le chemin Résultat serveur.
- Les anciens fichiers du workflow dans le dépôt peuvent être antérieurs au workflow actif. Relire le workflow actif avant toute reconstruction ou mise à jour.

## Vérification

Tests purs avec `node tests/preferences.test.cjs`. Recettes MCP 7112 à 7116 réussies avec assertions temporaires retirées ensuite. Authentification simulée pour deux UID fictifs, lecture et persistance réelles dans n8n. Relecture, isolation des comptes, révision obsolète et sélection vide vérifiées. Deux événements de recette fictifs restent dans leurs portées personnelles de test.

L’interface a été testée dans Chrome avec service simulé, y compris les erreurs et le changement de compte. Pas de recette utilisateur sur deux appareils physiques.
