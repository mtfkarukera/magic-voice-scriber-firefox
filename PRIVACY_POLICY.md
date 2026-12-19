# Politique de Confidentialité / Privacy Policy — Magic Voice Scriber for Firefox

*Dernière mise à jour : 19 décembre 2026*

---

## 🇫🇷 Version Française

### 1. Principe Fondamental : Zéro Collecte Éditeur
**Magic Voice Scriber** est conçu selon le principe du respect absolu de la vie privée (*Privacy by Design*) :
- **Aucun serveur intermédiaire** : L'extension est développée par **MTF Karukera** et s'exécute localement dans votre navigateur Firefox. Nous ne possédons aucun serveur de collecte et n'interceptons jamais vos enregistrements vocaux, vos textes ou vos clés d'API.
- **Aucune télémétrie ni pistage** : Aucun outil d'analyse, traceur publicitaire ou script de télémétrie n'est intégré dans l'extension.
- **Déclaration `data_collection_permissions`** : Le manifeste déclare `required: ["personalCommunications"]` afin de refléter en toute transparence la transmission directe de votre audio (et du vocabulaire personnalisé Gemini optionnel) vers l'API du fournisseur cloud que **vous** avez explicitement configuré en mode BYOK (*Bring Your Own Key*). En mode 100 % Local (`localhost` / `127.0.0.1`), aucune donnée ne quitte votre machine.

### 2. Traitement des Données Vocales et Permission Microphone
Lorsque vous déclenchez manuellement une dictée vocale (via le raccourci clavier `Alt+Shift+S` / `Alt+Shift+D`, `⌃+Shift+S` / `⌃+Shift+D` sur macOS, la Goutte Vocale ou le mini-popup) :
- **Permission microphone rattachée au site actif (architecture in-situ Firefox)** : La capture `getUserMedia` est exécutée directement dans l'onglet actif pour contourner les limitations audio des Event Pages MV3 dans Gecko. Par conséquent, Firefox rattache la permission microphone à l'origine du **site web actif** (et non à l'extension seule). Si vous cochez *« Se souvenir de cette décision »*, Firefox mémorise cet accord uniquement pour ce domaine.
- **Mémoire vive (RAM) & purge** : L'audio capturé est conservé temporairement en RAM pendant l'enregistrement. **En cas d'erreur réseau ou API uniquement**, le dernier enregistrement est maintenu temporairement en mémoire vive (associé à son onglet propriétaire) afin de permettre l'action **« Réessayer »** ; il est immédiatement purgé dès succès de la transcription, appui sur `Échap`, fermeture de la bannière d'erreur, navigation (`pagehide`) ou fermeture de l'onglet.
- **Exclusion des champs sensibles** : L'extension n'enregistre ni n'injecte jamais de texte dans les champs de mot de passe (`<input type="password">`) ni dans les champs marqués `autocomplete` sensibles (`cc-number`, `cc-csc`, `cc-exp`, `current-password`, `new-password`, `one-time-code`).
- **Selon le fournisseur que vous avez explicitement choisi** :
  1. **Google Gemini API (Par défaut & Recommandé)** : L'audio est envoyé directement à l'API officielle de Google (`generativelanguage.googleapis.com`) avec votre propre clé API via HTTPS chiffré (ou WebSocket `wss://` chiffré — note : sur l'API v1beta Gemini Live, la contrainte protocole peut requérir un paramètre de clé dans l'URL WSS chiffrée). **Retouche vocale sur sélection (`sourceText`)** : uniquement lorsque vous sélectionnez volontairement du texte dans un champ éditable éligible avant de lancer la dictée avec Gemini, ce passage (plafonné à 64 KiB UTF-8, hors champs sensibles et hors Google Docs Canvas) est transmis à Google Gemini pour appliquer votre instruction vocale, puis purgé immédiatement de la RAM comme l'audio.
  2. **Mistral AI (Haute fidélité)** : L'audio est transmis directement aux serveurs officiels de Mistral AI (`api.mistral.ai`) via requête REST chiffrée (`voxtral-small-transcribe-3-0` ou `voxtral-mini-transcribe-3-0`).
  3. **Modèle 100 % Local (Whisper STT 1-passe sur `localhost:8000`)** : L'intégralité du traitement vocal s'effectue localement sur votre machine (`http://localhost` / `http://127.0.0.1`). Un nettoyage LLM local supplémentaire n'est jamais appelé par défaut (optionnel uniquement si explicitement configuré). Aucune donnée ne quitte votre ordinateur.

### 3. Stockage Local BYOK (`storage`)
Vos préférences (fournisseur actif, clés d'API personnelles BYOK, URLs, vocabulaire personnalisé Gemini, raccourci clavier, liste des sites exclus et options de la Goutte) sont enregistrées exclusivement en local dans votre profil Firefox via `browser.storage.local`. Les clés API BYOK y sont stockées **en clair** dans le stockage isolé de l'extension (sans chiffrement applicatif par mot de passe maître) afin de permettre les requêtes authentifiées sans ressaisie. Lorsque le fournisseur Google Gemini est actif et que vous déclenchez une dictée, votre liste de vocabulaire personnalisé (jusqu'à 1 000 termes) est transmise uniquement à `generativelanguage.googleapis.com` avec votre enregistrement.

### 4. Justification des Permissions
- **`activeTab`** : Permet d'interagir avec l'onglet actif uniquement sur action explicite de l'utilisateur (raccourci clavier ou clic sur l'icône).
- **`scripting`** : Nécessaire pour injecter le widget vocal flottant et insérer le texte transcrit au point d'insertion actif de la page web.
- **`storage`** : Permet de sauvegarder localement vos préférences, vos clés API BYOK et la configuration de vos moteurs d'IA.
- **`menus`** : Permet d'accéder rapidement aux options via un clic droit sur l'icône de l'extension.
- **Permissions d'hôtes (`host_permissions`)** : Permettent au script d'arrière-plan de contacter directement l'API du moteur IA cloud sélectionné (`generativelanguage.googleapis.com` ou `api.mistral.ai`).
- **Permissions d'hôtes optionnelles (`optional_host_permissions`)** : Permettent de contacter un serveur Whisper local sur `http://localhost/*` ou `http://127.0.0.1/*` à la demande explicite de l'utilisateur.

---

## 🇬🇧 English Version

### 1. Core Principle: Zero Publisher Data Collection
**Magic Voice Scriber** is built with strict *Privacy by Design* principles:
- **No intermediate servers**: Developed by **MTF Karukera**, this extension runs locally inside your Firefox browser. We do not operate any backend servers and never collect, store, or intercept your voice recordings, typed texts, or API keys.
- **No telemetry or tracking**: No analytics, tracking scripts, or telemetry tools are included.
- **`data_collection_permissions` declaration**: The manifest declares `required: ["personalCommunications"]` to transparently disclose that audio recordings (and optional Gemini custom vocabulary) are sent directly to the cloud AI provider **you** explicitly configured under BYOK (*Bring Your Own Key*). In 100% Local mode (`localhost` / `127.0.0.1`), zero data leaves your device.

### 2. Voice Processing and Microphone Permission
When you manually trigger voice dictation (via `Alt+Shift+S` / `Alt+Shift+D`, `⌃+Shift+S` / `⌃+Shift+D` on macOS, Caret Gem, or the toolbar popup):
- **Microphone permission tied to active website origin (in-situ Firefox architecture)**: `getUserMedia` executes directly inside the active tab to work around Gecko MV3 headless background audio limitations. As a result, Firefox attaches the microphone permission to the **active website's origin** (not to the extension alone). If you check *"Remember this decision"*, Firefox persists that grant for that domain only.
- **Volatile memory (RAM) & cleanup**: Recorded audio is held in RAM during capture. **Only if a network or API error occurs**, the last recording is temporarily retained in RAM (strictly bound to its owning tab ID) to enable the **"Retry"** action; it is immediately purged upon transcription success, `Escape`, dismissing the error banner, navigation (`pagehide`), or closing the tab.
- **Sensitive fields excluded**: Password fields (`<input type="password">`) and sensitive `autocomplete` attributes (`cc-number`, `cc-csc`, `cc-exp`, `current-password`, `new-password`, `one-time-code`) are strictly excluded from audio capture and text injection.
- **Depending on the provider you explicitly configured**:
  1. **Google Gemini API (Default & Recommended)**: Audio is sent directly to Google's official API (`generativelanguage.googleapis.com`) using your own API key over encrypted HTTPS (or encrypted `wss://` — note: on the v1beta Gemini Live endpoint, the platform protocol may require a query parameter key over encrypted WSS). **Voice editing on selection (`sourceText`)**: strictly when you manually select text inside an eligible editable field before triggering dictation with Gemini, that passage (capped at 64 KiB UTF-8, excluding sensitive fields and Google Docs Canvas) is transmitted to Google Gemini to apply your spoken instruction, then immediately purged from RAM alongside the audio.
  2. **Mistral AI (High fidelity)**: Audio is sent directly to Mistral AI's official endpoints (`api.mistral.ai`) via encrypted REST requests (`voxtral-small-transcribe-3-0` or `voxtral-mini-transcribe-3-0`).
  3. **100% Local Model (Single-pass local Whisper STT on `localhost:8000`)**: All speech-to-text processing runs locally on your machine (`http://localhost` / `http://127.0.0.1`). No local LLM cleanup step is called by default (optional only when explicitly configured). Zero data leaves your device.

### 3. Local BYOK Storage (`storage`)
Your preferences (active provider, personal BYOK API keys, endpoints, Gemini custom vocabulary, shortcut key, excluded domains, and Caret Gem settings) are stored exclusively on your device within your Firefox profile via `browser.storage.local`. BYOK API keys are stored in **plaintext** inside the extension's isolated storage (without an application-level master password) so authenticated calls can proceed without re-entry. When Google Gemini is active and you trigger dictation, your custom vocabulary list (up to 1,000 terms) is sent solely to `generativelanguage.googleapis.com` alongside your audio.

### 4. Permissions Justification
- **`activeTab`**: Grants temporary access to the active tab strictly upon explicit user interaction (keyboard shortcut or toolbar button click).
- **`scripting`**: Required to inject the lightweight floating voice widget and insert cleaned text at the active insertion point.
- **`storage`**: Used to locally save your preferences, BYOK API keys, and AI provider settings.
- **`menus`**: Provides quick access to extension settings via right-click on the toolbar icon.
- **Host Permissions (`host_permissions`)**: Allow the background script to communicate directly with your selected cloud AI provider (`generativelanguage.googleapis.com` or `api.mistral.ai`).
- **Optional Host Permissions (`optional_host_permissions`)**: Allow on-demand local communication with self-hosted Whisper servers on `http://localhost/*` or `http://127.0.0.1/*`.
