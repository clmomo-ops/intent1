# Défis — Maîtrise du temps numérique

Extension Google Chrome Manifest V3, développée dans `defis-temps-numerique/`. La version **3.1.0** cible les priorités du cahier des charges v3.0 : gestion fiable du temps, bibliothèque de **123 activités 100 % hors écran** personnalisable et interface Glassmorphism. Elle inclut l’interception des sites, les défis, le temps de détente, la pause générale configurable de Chrome, le popup, le tableau de bord et les paramètres.

## Installation

1. Ouvrir `chrome://extensions` dans Chrome 116 ou supérieur.
2. Activer le mode développeur.
3. Choisir « Charger l’extension non empaquetée ».
4. Sélectionner le dossier `defis-temps-numerique/`.

Une archive prête à l’emploi est également fournie : `defis_chrome_v3.1.0.zip`. Décompressez-la puis sélectionnez le dossier extrait dans Chrome.

Les sites surveillés par défaut sont YouTube, Instagram, Reddit, TikTok, Facebook, X, Threads, Twitch, Pinterest et Snapchat, ainsi que leurs sous-domaines.

## Fonctionnement de la phase 1

- Une règle `declarativeNetRequest` dynamique redirige les navigations `main_frame` vers `challenge.html` et conserve l’URL demandée dans le fragment.
- La page de défi tire aléatoirement une activité active de `challenges.json`, sans proposer deux fois le même défi consécutivement.
- Les 123 activités initiales sont réalisables sans ordinateur, téléphone, tablette ou télévision ; la bibliothèque personnelle refuse les activités numériques.
- Le chronomètre impose la durée estimée du défi plus le délai de préparation de 2 minutes. Le bouton de validation reste désactivé pendant ce temps.
- Après validation, l’utilisateur choisit une durée de détente parmi les propositions ou une durée personnalisée.
- Une règle de session DNR avec `tabIds` autorise uniquement l’onglet concerné et le domaine concerné. Les autres onglets restent interceptés.
- Le temps de détente est décompté uniquement lorsque l’onglet autorisé est actif, que Chrome est au premier plan et que le système n’est pas inactif.
- La fermeture de l’onglet supprime son autorisation. La fermeture de Chrome efface les règles et l’état de session, comme demandé.
- Les paramètres, la bibliothèque et les statistiques sont stockés localement. Aucune donnée n’est transmise à un serveur.
- L’icône Chrome ouvre un popup avec l’état de la protection, les défis du jour, les détentes actives et le temps restant avant la pause générale.
- La pause générale est indépendante des sites surveillés : son seuil est réglable de 20 à 90 minutes ou personnalisé, et elle peut être désactivée.
- Elle fonctionne sur toute navigation HTTP/HTTPS, y compris les recherches Google, Bing ou DuckDuckGo, la documentation et les sites professionnels, avec conservation de l’URL complète.
- Le compteur général cumule le temps actif de Chrome sans redémarrer à chaque changement d’onglet et s’arrête lorsque Chrome perd le premier plan ou que le système est inactif.
- La page de défi propose un bouton « Autre activité », un badge « Activité hors écran » avec icône de catégorie et le message « Et si tu faisais quelque chose loin de ton écran ? ».
- La page de défi utilise un design Glassmorphism.
- Le tableau de bord affiche les statistiques, la répartition par catégorie et l’historique.
- Les paramètres permettent d’activer/désactiver la protection, de gérer les sites et catégories, de modifier les durées et de gérer la bibliothèque de défis.

## Organisation

- `background.js` : service worker, messages, autorisations et suivi du temps actif.
- `rules.js` : construction des règles DNR dynamiques et de session.
- `storage.js` : stockage local et session.
- `domains.js` : normalisation et correspondance des domaines.
- `timer.js` : calculs du chronomètre.
- `stats.js` : statistiques et historique local.
- `challenge.html`, `challenge.js`, `styles.css` : page de défi.
- `popup.html`, `popup.js` : popup Chrome.
- `dashboard.html`, `dashboard.js` : statistiques et historique.
- `settings.html`, `settings.js` : gestion des sites, catégories, durées et défis.
- `interface.css`, `ui.js`, `categories.js`, `challenge-library.js` : modules partagés de l’interface.
- `challenges.json` : bibliothèque initiale de 123 activités hors écran.

## Vérifications

```bash
cd defis-temps-numerique
npm test
npm run check
```

Les tests utilisent uniquement le runner Node.js intégré, sans dépendance externe. Les tests de navigation réelle dans Chrome restent à effectuer dans un profil propre : ouverture des sites surveillés, validation trop précoce, changement d’onglet, fermeture de l’onglet et expiration de la détente.

## Limites connues

- Les règles DNR agissent sur la pile réseau. Les navigations particulières gérées par un service web ou certaines restaurations peuvent nécessiter des tests complémentaires.
- Le temps actif est une estimation événementielle complétée par une alarme d’une minute et `chrome.idle`, pas une mesure forensique.
- Les seuils de temps par site, les horaires de liberté et les objectifs avancés ne sont pas inclus dans cette livraison.
- Le compteur général est une estimation événementielle complétée par une alarme d’une minute et `chrome.idle`.
