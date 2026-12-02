INTENT — VERSION 0.3.1

Installation :
1. Décompresser intent_chrome_v0.3.1.zip.
2. Ouvrir chrome://extensions dans Chrome.
3. Activer « Mode développeur ».
4. Cliquer « Charger l'extension non empaquetée ».
5. Sélectionner le dossier décompressé.

Fonctionnement :
- La page Intent remplace le nouvel onglet Chrome.
- Trois états distincts :
  1. LOCKED_STARTUP : aucune session active, toute navigation web (http/https)
     est redirigée vers la page de verrouillage ; le choix d'une catégorie est
     obligatoire pour débloquer.
  2. ACTIVE_SESSION : navigation autorisée, les sites interdits de la catégorie
     et les quotas dépassés restent bloqués, statistiques enregistrées.
  3. LOCKED_BREAK : pause obligatoire (fin de session, pause courte ou longue),
     toute navigation web est bloquée ; les onglets déjà ouverts sont redirigés
     vers la page de verrouillage ; la durée restante survit à la fermeture de
     Chrome (horodatage absolu stocké localement).
- Sites bloqués personnalisés : accepte youtube.com, www.youtube.com,
  https://youtube.com/watch..., avec séparateurs virgule, point-virgule ou
  retour à la ligne. Doublons et domaines invalides sont rejetés avec un
  message explicite. Les règles declarativeNetRequest sont reconstruites à
  chaque changement.
- Les quotas journaliers, hebdomadaires et mensuels sont mesurés via l'onglet
  actif au premier plan (relevé par minute, uniquement pendant une session).

Limites imposées par les API Chrome :
- Les pages internes (chrome://history, chrome://settings, etc.) ne peuvent pas
  être bloquées par une extension. En revanche, toute navigation web lancée
  depuis ces pages (historique, favoris, nouvelle fenêtre) est interceptée et
  redirigée vers la page de verrouillage.
- Le blocage ne concerne que Chrome sur cet appareil, pas les autres
  navigateurs ou appareils.
- v0.3.1 : le blocage ne repose plus uniquement sur les règles
  declarativeNetRequest. Un contrôle complémentaire par événements
  webNavigation intercepte toute navigation principale, quelle que soit son
  origine (barre d'adresse, historique, favoris, lien externe, restauration
  depuis le cache). Bloquer youtube.com couvre aussi youtu.be,
  youtube-nocookie.com, youtubeeducation.com et yt.be. Les pages internes
  chrome:// ne sont pas bloquées, mais toute navigation web quittant ces pages
  est contrôlée.
- L'extension n'est pas un dispositif anti-contournement absolu (une
  désinstallation volontaire reste possible).
- Le filtrage YouTube avancé (recherche sans accueil/Shorts) n'est pas
  implémenté ; la liste blanche stricte n'est pas appliquée.
- Les quotas sont des estimations basées sur l'onglet actif au premier plan.
