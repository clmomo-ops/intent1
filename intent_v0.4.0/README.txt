INTENT — VERSION 0.4.0

Installation :
1. Décompresser intent_chrome_v0.4.0.zip.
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
- Blocage indépendant de l'origine : contrôle complémentaire par événements
  webNavigation ; une URL bloquée est interceptée qu'elle vienne de la barre
  d'adresse, de l'historique, des favoris, d'un lien externe ou d'une
  restauration depuis le cache. Bloquer youtube.com couvre aussi youtu.be,
  youtube-nocookie.com, youtubeeducation.com et yt.be.
- Les quotas journaliers, hebdomadaires et mensuels sont mesurés via l'onglet
  actif au premier plan (relevé par minute, uniquement pendant une session).

Nouveautés 0.4.0 — Paramètres réorganisés en 6 blocs :
1. Gestion des catégories (nom, durée par défaut, suppression).
2. Blocages et autorisations par catégorie, avec sélecteur YouTube
   (Bloqué / Limité / Autorisé) réellement appliqué par le système de blocage :
   « Limité » bloque l'accueil YouTube, les Shorts et les pages de flux mais
   laisse les pages de lecture accessibles (sous réserve des quotas).
3. Limites de temps par site (journalière, hebdomadaire, mensuelle).
4. Protection contre les modifications impulsives :
   - Interrupteur d'activation (activée par défaut).
   - Délai configurable : 1, 3, 6, 12, 24, 48, 72 h ou valeur personnalisée
     en heures (24 h par défaut).
   - Toute modification qui RENFORCE les restrictions est appliquée
     immédiatement (ajouter un site bloqué, diminuer une limite, YouTube vers
     Bloqué...).
   - Toute modification qui ASSOUPLIT les restrictions est mise en attente
     jusqu'à l'expiration du délai (retirer un site bloqué, augmenter ou
     supprimer une limite, YouTube vers Autorisé...). La restriction actuelle
     reste active pendant toute la période d'attente.
   - La liste des modifications en attente (ancienne valeur, nouvelle valeur,
     date de demande, date d'application, temps restant) est conservée dans le
     stockage local : elle survit à la fermeture de Chrome et au
     redémarrage de l'ordinateur, et n'est jamais appliquée avant l'échéance.
   - Chaque demande peut être annulée immédiatement.
   - Une nouvelle demande est évaluée par rapport aux restrictions
     effectives ; une demande en attente ne peut pas écraser une restriction
     plus récente. Le contrôle est effectué dans le service worker
     (background.js), pas seulement dans l'interface.
5. Message de fin de session : interrupteur + texte multiligne avec aperçu ;
   affiché dans la notification et sur la page de verrouillage à la fin d'une
   session. La modification du texte est toujours immédiate.
6. Paramètres des pauses (inchangés).

Migration des données : la mise à jour depuis 0.3.x conserve les catégories
(identifiants inclus), les quotas, l'historique et les statistiques. Les
anciens champs YouTube (« full », « configurable ») sont convertis en
« Autorisé » / « Limité » sans perte.

Limites imposées par les API Chrome :
- Les pages internes (chrome://history, chrome://settings, etc.) ne peuvent pas
  être bloquées par une extension. En revanche, toute navigation web lancée
  depuis ces pages est interceptée et redirigée vers la page de verrouillage
  ou la page « site bloqué ».
- Le blocage ne concerne que Chrome sur cet appareil, pas les autres
  navigateurs ou appareils.
- L'extension n'est pas un dispositif anti-contournement absolu (une
  désinstallation volontaire reste possible).
- YouTube « Limité » bloque l'accueil, les Shorts et les flux ; d'autres
  surfaces de recommandation internes peuvent rester accessibles.
- La liste des sites autorisés par catégorie est enregistrée mais non
  appliquée au blocage (informationnelle).
- Les quotas sont des estimations basées sur l'onglet actif au premier plan.
- Le texte du message de fin de session est tronqué à 300 caractères dans la
  notification Chrome.
