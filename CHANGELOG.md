# Changelog — Magic Voice Scriber for Firefox

Toutes les modifications notables de ce projet sont documentées dans ce fichier.
Le format est basé sur [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et ce projet adhère au [Semantic Versioning](https://semver.org/lang/fr/).

## [1.4.0] - 2026-12-19

### Migration Gemini Transcribe 1 & Vocabulaire Personnalisé (1 000 Termes)
- **Mise à Niveau vers Gemini Transcribe 1 (`mvs-providers.js`, `background.js`)** :
  - Adoption des nouveaux modèles canoniques **`gemini-transcribe-1`** (REST `v1beta` en mode SMART) et **`gemini-transcribe-live-1`** (WebSocket `BidiGenerateContent`), offrant ~30 % de gain de vitesse, une précision accrue (WER 2,2 % / 2,6 %) et des tarifs API réduits (-37 % / -29 %).
  - Ajout de la fonction `normaliserModeleGemini()` assurant la migration transparente et silencieuse des profils existants (`gemini-3.5-transcribe` / `gemini-3.5-transcribe-live`) stockés dans `browser.storage.local`.
  - Observabilité améliorée des erreurs HTTP Gemini dans la console Gecko (sans jamais exposer la clé API).
- **Vocabulaire Personnalisé Gemini (`options/`, `mvs-providers.js`, `background.js`)** :
  - Nouveau champ multi-lignes dans les paramètres Google Gemini permettant de saisir jusqu'à **1 000 termes personnalisés** (noms propres, acronymes, vocabulaire métier), avec compteur temps réel (`0 / 1000`) et avertissement visuel en cas de dépassement.
  - Nettoyage, déduplication insensible à la casse (casse d'origine préservée) et plafonnement strict via `normaliserVocabulaireGemini()`, avec injection conditionnelle dans `audioTranscriptionConfig.customVocabulary` (REST) et `inputAudioTranscription.customVocabulary` (WebSocket).
- **Internationalisation & Tests (`_locales/`, `test/mvs.test.js`)** :
  - Ajout et traduction des 4 nouvelles clés de vocabulaire personnalisé dans les 6 langues (`en`, `fr`, `es`, `pt`, `de`, `vi`) — complétées par les 22 clés d'audit et 2 clés de retouche pour atteindre une parité stricte à 100 % (**258 clés**).
  - Suite de tests unitaires enrichie et validée à 100 % (**42/42 tests passants**).

### Retouche Vocale sur Sélection (`sourceText`) & Anti-Refus Gemini
- **Retouche Vocale sur Sélection Google Gemini (`mvs-providers.js`, `background.js`, `content/content-injected.js`)** :
  - Capture d'une sélection active dans `<input>`, `<textarea>` ou `contenteditable` éligible (hors Google Docs Canvas et hors champs sensibles), validation UTF-8 stricte de `64 KiB` sans troncature (`SELECTION_TOO_LONG`), injection dans `audioTranscriptionConfig.sourceText` (et support helper `30 KiB` dans `construireSetupGeminiLive`).
  - Remplacement propre de la sélection (avec garde contre modification concurrente du champ sur `<input>`/`<textarea>`), politique *Zero Data Loss* sur retour vide (`statusNoSpeech`), conservation temporaire de `sourceText` uniquement sur erreur récupérable (`retry`) et purge RAM immédiate dès succès, `Échap` ou `pagehide`.
  - Filet de sécurité `estRefusConversationnelSansSource()` filtrant en `{ success: true, text: "" }` tout refus anglais de Gemini sur une session sans `sourceText`.
- **Internationalisation (`_locales/{en,fr,es,pt,de,vi}/messages.json`)** :
  - Ajout des clés `statusEditingSelection` et `errorSelectionTooLong` dans les 6 locales (parité stricte : **258 clés**).

### Unification Raccourci macOS (`MacCtrl+Shift+S` / `⌃⇧S`)
- **Libération de `Option+Shift+S` sur macOS (`content/content-injected.js`)** : Retrait de `e.altKey` sur macOS afin que seul `Control+Shift` (`MacCtrl+Shift+S` / `⌃⇧S`) déclenche la dictée, libérant définitivement le caractère système `Σ` (`⌥⇧S`) tout en conservant `Alt+Shift+S` sur Windows/Linux.

### Sécurité & Confidentialité
- **Transparence permission microphone Firefox (F-06 Option B)** : Documentation explicite dans `setup.html` (`micOriginNotice`), `PRIVACY_POLICY.md` et `submission_kit.md` précisant que la permission microphone s'attache à l'origine du site web actif.
- **Déclaration `data_collection_permissions` & conservation RAM (M-13, M-12)** : Documentation de `required: ["personalCommunications"]`, de la conservation temporaire en RAM uniquement en cas d'erreur (action « Réessayer », purgée dès succès, `Échap`, fermeture bannière, `pagehide`, fermeture d'onglet) et du stockage local en clair des clés BYOK dans `browser.storage.local`.
- **Durcissement des interfaces (`options`, `setup`, `popup`)** : Vérification `permissions.contains` en mode fail-closed (`m-03`), validation stricte des domaines exclus (`m-07`), `rel="noopener noreferrer"` sur tous les liens externes (`m-05`).

### Accessibilité & Design System (WCAG 2.1 AA / 1.4.11)
- **Palette unifiée `--mvs-brand-*` & contrastes (M-01, M-02)** : Harmonisation clair (`#b44304` + `#fff`, hover `#9a3412`) et sombre (`#f97316` + `#0f172a`, hover `#fb923c`), suppression du violet résiduel sur `.mvs-badge`, pistes de switches ≥ 3:1 en clair et en sombre, remplacement des couleurs inline de `setup.js` par des classes CSS sémantiques.
- **Thèmes, Glassmorphism & mouvement réduit (M-03, M-05, M-06, M-07)** : Mini-popup harmonisé clair par défaut / sombre via `prefers-color-scheme`, `backdrop-filter: blur(12px)` réservé au popup `320px` (opacité `0.92` + `@supports not` + `prefers-reduced-transparency`), grandes cartes `options`/`setup` en rendu tonal opaque sans flou, suppression de `--mvs-shadow` et du flash `v1.0.0`, correction du `:hover` switch clair, ajout de `@media (prefers-reduced-motion: reduce)` et remplacement de tous les `transition: all` par des propriétés explicites.
- **Navigation clavier & lecteurs d'écran (M-09, M-10, M-11, m-12, m-13)** : `role="alert"` / `aria-live="assertive"` lors des erreurs, support de `data-i18n-aria-label` dans `popup.js`, suppression des doubles `<label>` et libellés FR codés en dur, `aria-describedby` et `aria-pressed` synchronisés, `.mvs-step-label` masqué en sr-only sous `640px`, `aria-current="step"` initial, restauration du focus après suppression d'un domaine exclu, `externalLinkNotice`, `:focus-visible` systématique, balise `<main>` dans `popup.html`, SVG inline œil accessible et suppression de `.mvs-btn-tutorial` mort.

### Fiabilité UI, Raccourcis & Internationalisation
- **Robustesse `setup.js`, `options.js`, `popup.js` (M-08, M-22, M-23, M-25)** : Demande `permissions.request` pour Localhost et utilisation de `obtenirPatternsOrigines()`, refus de `statusSaved` si la permission est refusée, rollback UI sur échec IPC dans le popup, suppression de `configUpdated` redondant, fallback `MediaRecorder` incluant `audio/ogg;codecs=opus`, timeout borné sur `.stop()` et `AudioContext.resume()`, garde d'étape/session en démo et dynamisation des raccourcis selon OS et `shortcutKey`.
- **Parité i18n & cohérence doc (M-19, M-26)** : Ajout des 22 clés contractuelles et clés d'UI dans les 6 langues (`en`, `fr`, `es`, `pt`, `de`, `vi` — 256 clés avant ajout des 2 clés `sourceText`, soit **258 clés** paritaires), correction de `errorInsertFailed` / `helpLocalMode` / `helpProviderLocal` / raccourcis macOS (`⌃⇧S`), et remplacement de `voxtral-mini-latest` par la génération Voxtral 3 dans `submission_kit.md`.

---

## [1.3.4] - 2026-10-28

### Correctif Identifiants Canoniques Voxtral 3 & Observabilité Réseau
- **Bascule vers les Identifiants Canoniques 3.0** :
  - Utilisation des checkpoints officiels `voxtral-small-transcribe-3-0` (par défaut) et `voxtral-mini-transcribe-3-0` sur l'endpoint `POST /v1/audio/transcriptions` de Mistral AI.
  - Résolution de l'erreur HTTP 400 causée par les alias non épinglés `-latest` sur les endpoints de transcription de production.
- **Rétro-Compatibilité Automatique (`normaliserModeleMistral`)** :
  - Migration transparente en mémoire des configurations existantes (`voxtral-small-transcribe-latest`, `voxtral-mini-transcribe-latest`, `voxtral-mini-latest`, `voxtral-*-3`) vers les checkpoints canoniques `3-0`.
- **Observabilité & Journalisation Console** :
  - Extraction du statut HTTP et du corps de réponse détaillé retourné par Mistral en cas d'anomalie réseau avec consignation explicite dans la console Gecko (`[MagicVoiceScriber] Erreur API Mistral audio/transcriptions`).
- **Validation Complète** : Suite de tests unitaires `test/mvs.test.js` validée à 100 % (30/30).

---

## [1.3.2] - 2026-10-28

### Intégration Mistral Voxtral 3 & Sélecteur de Modèles REST 1-Passe
- **Mise à Niveau Génération Mistral Voxtral 3** : Remplacement de l'ancien modèle codé en dur `voxtral-mini-latest` par la nouvelle génération Voxtral 3 sur `POST https://api.mistral.ai/v1/audio/transcriptions`.
- **Sélecteur de Modèles Voxtral 3 (Options & Assistant Onboarding)** :
  - **Voxtral Small Transcribe 3 (`voxtral-small-transcribe-latest`)** : Modèle SOTA ~24B haute précision multilingue, ponctuation et respect scrupuleux du vocabulaire technique (\$0.0040/min, sélectionné par défaut).
  - **Voxtral Mini Transcribe 3 (`voxtral-mini-transcribe-latest`)** : Modèle ~4B ultra-réactif à latence minimale pour les dictées rapides (\$0.0035/min).
- **Rétro-Compatibilité & Migration Transparente** : Fonction utilitaire `normaliserModeleMistral` garantissant la migration automatique et silencieuse des anciens profils configurés avec `voxtral-mini-latest` vers le modèle SOTA recommandé `voxtral-small-transcribe-latest`.
- **Internationalisation Complète** : Traduction des libellés et aides contextuelles dans les 6 langues officielles (`en`, `fr`, `es`, `pt`, `de`, `vi`) avec parité stricte à 100 %.
- **Validation Automatisée** : Enrichissement de la suite de tests unitaires `test/mvs.test.js` (30/30 tests passants).

---

## [1.3.1] - 2026-10-19

### Distribution Signée Auto-Hébergée & Incrément SemVer
- **Incrément de Version SemVer (`1.3.1`)** : Version dédiée à la distribution signée auto-hébergée (*unlisted* / auto-signature Mozilla) pour déploiement direct et permanent sur machines locales.
- **Harmonisation des Métadonnées** : Alignement strict de `manifest.json`, `package.json` et de l'archive de distribution XPI.

---

## [1.3.0] - 2026-10-19

### Audit Technique, Accessibilité WCAG 2.1 AA & Robustesse In-Situ
- **Accessibilité Clavier Intégrale (WCAG 2.1 AA)** :
  - **Goutte Vocale In-Situ Accessible** : Transformation de la Goutte Vocale en `<button type="button">` avec `tabindex="0"`, libellé contextuel `aria-label` et déclenchement sur `click` (tout en conservant la prévention de perte de focus sur `mousedown`).
  - **Rôles Sémantiques & États ARIA** : Ajout de `role="switch"` sur l'ensemble des cases à cocher configurables (`popup`, `options`, `setup`), et gestion synchronisée de l'attribut `aria-pressed` sur les sélecteurs de raccourcis segmentés.
  - **Restauration & Gestion du Focus** : Restauration automatique du focus au curseur dans l'élément d'édition cible dès l'insertion ou l'annulation de la dictée ; déplacement du focus accessible sur le titre de l'étape active (`h2`) dans l'Assistant de configuration (`setup.js`).
  - **Ergonomie & Cibles Tactiles (WCAG 2.5.8)** : Agrandissement de la Goutte Vocale à 28x28px avec hit-box accessible, passages des interrupteurs du mini-popup à 42x24px et bouton de suppression de tags à 24x24px minimum.
  - **Indicateurs `:focus-visible` & Internationalisation** : Anneaux de focus haute visibilité orange (`#ea580c`) et synchronisation automatique de l'attribut `document.documentElement.lang` selon la langue UI du navigateur.
- **Robustesse du Cycle de Vie Event Page MV3** :
  - **Signal KeepAlive Continu en État `THINKING`** : Maintien du battement de cœur `keepAliveAudioSession` pendant toute la durée de la transcription et du traitement IA, protégeant contre la mise en sommeil prématurée de l'Event Page sous Firefox MV3.
  - **Nettoyage Événementiel `pagehide`** : Libération immédiate et systématique des flux micro et instances `AudioContext` en cas de fermeture ou navigation de l'onglet actif.
  - **Sécurisation de l'Insertion In-Situ** : Re-validation stricte de l'éligibilité et de la connectivité DOM de l'élément cible avant insertion, avec annonce vocale accessible via la zone de statut ARIA `aria-live`.
  - **Durcissement des Messages Inter-Scripts** : Validation stricte de l'expéditeur interne (`expediteur.id === api.runtime.id`) dans `background.js` sans risque de fail-open.
  - **Test Réseau Actif du Moteur Local** : Remplacement du mock local par un véritable appel `fetch` (avec timeout de 3s) dans `mvs-providers.js` pour valider si le service Whisper local écoute réellement.
- **Harmonisation Graphique & Charte Magic-Softs** :
  - **Purge de la Dérive Chromatique** : Rétablissement de la palette orange officielle Magic-Softs (`--opt-accent: #ea6512;` / `#f97316;`) dans `options.css` et élimination des teintes violettes résiduelles.
  - **Contraste de Texte en Mode Sombre** : Correction du texte du bouton primaire en mode sombre (`color: #0f172a;` sur fond orange vif) garantissant un ratio de contraste supérieur à 9:1.
  - **Fluidité Visuelle à 60 FPS** : Suppression du conflit de transitions CSS sur les 5 barres spectrales (`will-change: transform` pur sans transition concurrente).
  - **Nettoyage du Code Mort** : Retrait définitif des sélecteurs CSS obsolètes liés aux anciens modes de traitement dans `content-injected.js` et `setup.css`.
  - **Favicons Standardisés** : Intégration du favicon `icons/icon-32.png` dans `setup.html` et `options.html`.
- **Permissions Moindre Privilège** :
  - Retrait de la permission `clipboardWrite` superflue dans `manifest.json`.
  - Déplacement de `localhost` et `127.0.0.1` vers `optional_host_permissions` pour garantir une validation AMO irréprochable sans avertissement d'origine excessive.

---

## [1.2.0] - 2026-10-18

### Épuration des Permissions Réseau & Sécurité Moindre Privilège (Option A)
- **Suppression des Hôtes Inutilisés (`manifest.json`)** :
  - Retrait définitif des permissions réseau `https://api.openai.com/*` et `https://api.groq.com/*`.
  - Alignement strict sur le « Trio Champion » effectivement proposé dans l'interface : Google Gemini API (`generativelanguage.googleapis.com`), Mistral AI (`api.mistral.ai`) et Modèle 100 % Local (`localhost` / `127.0.0.1`).
  - Élimination des avertissements trompeurs sur la fiche officielle Mozilla Add-ons (AMO) et respect absolu du principe du moindre privilège (*Least Privilege*).
- **Mise à Jour de la Documentation & Politique de Confidentialité** :
  - Harmonisation de `PRIVACY_POLICY.md` et de `submission_kit.md` (sections FR et EN) pour refléter exclusivement les hôtes autorisés.

---

## [1.1.0] - 2026-10-18

### Perfectionnement Ergonomique, Google Docs & Stratégie Keyboard-First (Phase 8)
- **Stratégie Keyboard-First & Interception Google Docs** :
  - Écoute des raccourcis clavier (`⌃ ⇧ S` sur Mac, `Alt + Shift + S` sous Windows/Linux) au plus haut de la chaîne d'événements (`window.addEventListener("keydown", ..., true)`).
  - Liaison dynamique des écouteurs à l'iframe proxy `.docs-texteventtarget-iframe` de Google Docs, garantissant un déclenchement instantané de la dictée même lorsque le traitement de texte capture le focus.
- **Dégagement de l'Icône Gemini Docs** :
  - Repositionnement de la capsule et de la goutte en bas à droite du viewport (`right: 28px; bottom: 28px`) sur `docs.google.com`, libérant totalement le bouton natif Gemini centré au bas de l'écran.
- **Pilule Vocale Déplaçable (Draggable Vanilla JS)** :
  - Possibilité de déplacer la capsule d'enregistrement à la souris par simple glisser-déposer sur n'importe quelle zone de l'écran, avec conservation de la position choisie tout au long de la session de dictée active.
- **Résilience du Focus pour Conteneurs Angular Material (NotebookLM)** :
  - Mécanisme de repli asynchrone à 50 ms via `obtenirElementActifProfond()` dans l'écouteur `focusin`, garantissant la détection immédiate des zones de texte `<textarea>` encapsulées dans le Shadow DOM.
- **Pédagogie Factualisée de la Permission Microphone par Site** :
  - Révision des libellés du guide d'accueil dans les 6 langues (`_locales/*/messages.json`) : explication claire et factuelle du modèle de sécurité Gecko qui sollicite l'accès au micro par origine de domaine lors du premier usage.
- **Épuration Radicale du Live & Champion Google Gemini (Phase 7)** :
  - Modèle Push-to-Talk 1-passe ultra-rapide (< 250 ms) avec Google Gemini (`gemini-3.5-transcribe` SMART) par défaut et Mistral Voxtral (`voxtral-mini-latest`) verbatim.
  - Positionnement adaptatif de la Goutte Vocale dans le coin supérieur droit des textareas et éditeurs multi-lignes.
- **Conformité & Suite de Tests** :
  - 28 tests unitaires validés à 100 % (`npm test`), incluant le positionnement spécifique Google Docs et la gestion des raccourcis clavier.
  - 0 erreur, 0 avertissement sur `npx web-ext lint`.

---

## [1.0.0] - 2026-10-17

### Lancement Officiel — Version Firefox Manifest V3
- **Script d'Injection Web Universel (`content/content-injected.js`)** :
  - Isolation complète dans un Shadow DOM fermé (`attachShadow({ mode: "closed" })`) interdisant toute interférence de style entre les pages web et le widget vocal.
  - Moteur d'insertion polyvalent et réactif : prise en charge des `<input>` (`text`, `search`, `email`), `<textarea>`, éléments `contenteditable` (Gmail, Notion, Slack, WordPress) et documents Google Docs (saisie Canvas via iframe proxy).
  - Émission synthétique des événements natifs `beforeinput`, `input` et `change` avec invocation du setter de prototype pour garantir la synchronisation instantanée des stores d'état dans React, Vue, Angular et Svelte (ChatGPT, Claude, etc.).
  - Goutte Vocale furtive par défaut au repos (`caretGemEnabled = false`) pour éliminer tout encombrement visuel, avec activation contextuelle via le raccourci clavier.
  - Double écoute clavier tolérante prenant en charge simultanément `Alt+Shift+S` et `Alt+Shift+D` (`⌥⇧S` et `⌥⇧D` sur macOS).
  - Exclusion stricte de sécurité interdisant toute capture ou injection dans les champs de mot de passe (`<input type="password">`).
- **Mini-Popup Popover de Barre d'Outils (`popup/`)** :
  - Interrupteur d'activation/exclusion en 1 clic pour le domaine courant (`sitesExclus`).
  - Interrupteur de persistance de la Goutte Vocale sous le curseur au repos.
  - Sélecteur de raccourci clavier avec détection automatique de l'OS (`⌥ ⇧ S` / `⌥ ⇧ D` sur macOS).
  - Raccourcis directs vers l'Assistant de configuration et la page d'Options complètes.
- **Assistant de Configuration & Diagnostic en 5 Étapes (`setup/`)** :
  - **Étape 1** : Diagnostic microphone direct avec visualiseur spectral 5 barres et autorisation Gecko standard mémorisée.
  - **Étape 2** : Choix du moteur d'IA (BYOK) avec test de connexion instantané et préréglages complets (`construireConfigActive()`).
  - **Étape 3** : Présentation conditionnelle selon l'**Invariant Strict #1** (mise en valeur de la technologie native Gemini SMART en 1 passe sans prompt parasite, ou sélecteur à 3 modes pour OpenAI/Local).
  - **Étape 4** : Bac à sable interactif permettant de lire une phrase test à voix haute et d'observer le résultat nettoyé et ponctué en direct.
  - **Étape 5** : Clôture et démarrage rapide.
- **Cœur Réseau Multi-Moteurs & Sécurité (`mvs-providers.js`, `background.js`)** :
  - Support de Google Gemini (streaming temps réel WebSocket `gemini-3.5-transcribe-live` et batch REST `gemini-3.5-transcribe`).
  - Élimination totale du paramètre `?key=` dans les URLs REST (authentification sécurisée exclusivement par en-tête `x-goog-api-key`).
  - Protection cross-domain interdisant le partage de clés d'API entre STT et LLM sur des domaines distincts.
  - Protection anti-SSRF renforcée sur l'action privilégiée `testProvider`.
- **Options Complètes & Internationalisation (`options/`, `_locales/`)** :
  - Nouvelle section « Ergonomie Web & Sites Exclus » permettant d'administrer visuellement la liste noire de domaines.
  - Couverture multilingue intégrale et parité stricte à 100 % sur les 6 langues (`fr`, `en`, `de`, `es`, `pt`, `vi`).
- **Tests & Conformité Qualité** :
  - Suite de 22 tests unitaires automatisés validant la résilience des champs web, les pipelines IA, la sécurité DOM/CSP (zéro innerHTML, zéro eval) et l'internationalisation.
