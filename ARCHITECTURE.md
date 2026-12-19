# ARCHITECTURE.md — Magic Voice Scriber for Firefox

Ce document décrit l'architecture technique interne, les flux de données, la gouvernance UI/accessibilité et les choix d'ingénierie de **Magic Voice Scriber** pour Mozilla Firefox (Manifest V3).

---

## 1. Vue d'Ensemble du Système

**Magic Voice Scriber** est une WebExtension Manifest V3 pure en Vanilla JavaScript :
- **Injection Web Universelle & Micro In-Situ (`content/content-injected.js`)** : Détecte les champs éligibles (`<textarea>`, `<input>`, `contenteditable="true"`, Google Docs canvas proxy) en excluant strictement les champs mots de passe et `autocomplete` sensibles (`cc-number`, `cc-csc`, `cc-exp`, `current-password`, `new-password`, `one-time-code`). Affiche la Goutte Vocale (Caret Gem) et la capsule vocale dans un Shadow DOM fermé (`mode: "closed"`). Capture le microphone directement dans l'onglet actif (`getUserMedia` — architecture **F-06 Option B** : la permission micro Firefox s'attache à l'origine du site web actif, explicitement documentée dans l'UI, `PRIVACY_POLICY.md` et `submission_kit.md`). Anime les 5 barres à 60 FPS en pause sur `document.hidden`.
- **Mini-Popup de Contrôle (`popup/`)** : Thème clair par défaut / sombre via `prefers-color-scheme`, Glassmorphism léger (opacité `0.92`, `backdrop-filter: blur(12px)`, replis `@supports not` et `prefers-reduced-transparency`), version hydratée sans flash, rollback UI sur échec IPC, zéro `configUpdated` redondant (`storage.onChanged`).
- **Assistant & Diagnostic Initial (`setup/`)** : Assistant pas-à-pas 5 étapes en rendu tonal opaque sans `backdrop-filter`, transparence sur la permission microphone par site (`micOriginNotice`), demande `permissions.request` pour Localhost, fallback `mimeType` incluant `audio/ogg;codecs=opus`, timeout borné sur `MediaRecorder.stop()` et `AudioContext.resume()`, garde d'étape/session, badges raccourcis dynamiques selon OS (`MacCtrl+Shift+S` → `⌃ + Shift + S` sur macOS) et `shortcutKey`.
- **Page d'Options (`options/`)** : Palette unifiée `--mvs-brand-*`, validation stricte des domaines exclus (sans port ni identifiants ni `..`), restauration du focus clavier après suppression, `permissions.contains` fail-closed, `obtenirPatternsOrigines()`, refus de `statusSaved` si la permission réseau est refusée, `aria-describedby` et `aria-pressed` synchronisés, alertes `role="alert"` / `aria-live="assertive"` en cas d'erreur.
- **Arrière-Plan Privilégié (`background.js`)** : Event Page MV3 gérant la synchronisation de session liée au `tabId` propriétaire (verrou logique, libération `finally`/`pagehide`, conservation RAM temporaire uniquement sur erreur pour « Réessayer »), le cloisonnement IPC, la commande native (`MacCtrl+Shift+S` / `Alt+Shift+S`) et le routage réseau anti-SSRF.
- **Moteur Polyvalent (`mvs-providers.js`)** :
  1. **Google Gemini (Par défaut & Recommandé)** : `gemini-transcribe-1` en mode SMART 1-passe natif (`customVocabulary` jusqu'à 1 000 termes).
  2. **Mistral AI (Voxtral 3 — Haute fidélité)** : `voxtral-small-transcribe-3-0` (recommandé) et `voxtral-mini-transcribe-3-0` en 1-passe REST directe ; clé `config.mistralApiKey` strictement isolée.
  3. **Modèle 100 % Local (STT 1-passe)** : Serveur Whisper local (`localhost:8000`) sans appel LLM obligatoire (nettoyage LLM optionnel uniquement si explicitement configuré).

```mermaid
flowchart TD
    subgraph WebPage["Page Web Active (Firefox Tab)"]
        InputField["Champ Actif (input / textarea / contenteditable / Google Docs)"]
        Widget["content/content-injected.js\n(Shadow DOM fermé, Micro in-situ origine site,\nMachine à états sécurisée, 5 Barres 60 FPS)"]
    end

    subgraph BrowserUI["Interface Utilisateur Extension (WCAG 2.1 AA)"]
        Popup["popup/popup.js\n(320px Glassmorphism opacite min. 0.90, Rollback IPC)"]
        Setup["setup/setup.js\n(Tonal opaque, Permission Localhost, OGG/WebM)"]
        Options["options/options.js\n(Tonal opaque, Fail-closed, Validation domaines)"]
    end

    subgraph BackgroundContext["Event Page MV3"]
        BG["background.js\n(Verrou tabId, IPC cloisonné, Purge RAM)"]
        Providers["mvs-providers.js\n(Trio BYOK, Anti-SSRF, Isolation Mistral)"]
    end

    subgraph AIProviders["Moteurs d'IA (Trio BYOK 1-Passe)"]
        Gemini["1. Google Gemini API\n(gemini-transcribe-1 SMART + customVocabulary)"]
        Mistral["2. Mistral AI (Voxtral 3)\n(small-3-0 / mini-3-0 REST)"]
        Local["3. Local Whisper STT 1-Passe\n(localhost:8000, LLM optionnel)"]
    end

    Widget <-->|"startAudioSession / transcribeAudio / retry"| BG
    Popup -->|"updateWebConfig / toggleDomainExclusion"| BG
    Setup -->|"testProvider (permission optionnelle)"| BG
    Options -->|"testProvider (permission optionnelle)"| BG
    BG --> Providers
    Providers --> Gemini
    Providers --> Mistral
    Providers --> Local
    Widget -->|"Insertion vérifiée au curseur"| InputField
```

---

## 2. Design System & Accessibilité (WCAG 2.1 AA / 1.4.11)

- **Tokens unifiés `--mvs-brand-*`** :
  - **Clair** : accent `#b44304` (`5.61:1` avec `#ffffff`), hover `#9a3412` (`7.31:1`), texte accent `#9a3412`, secondaire `#475569`, succès `#047857`, avertissement `#b45309`, erreur `#b91c1c`.
  - **Sombre** : accent `#f97316` avec texte `#0f172a` (`6.37:1`), hover `#fb923c` (`7.89:1`), texte accent `#fdba74`, secondaire `#cbd5e1`, succès `#34d399` (texte) / `#047857` + `#fff` (badge), avertissement `#fbbf24`, erreur `#fca5a5`.
  - **Pistes de switches** : contraste ≥ 3,0:1 en clair (`#64748b` avec pouce `#ffffff`, `4.76:1`) et sombre (`#334155` + bord `#94a3b8`, pouce `#f8fafc` décoché `9.90:1` et `#0f172a` coché sur `#f97316` `6.37:1`).
- **Glassmorphism encadré** : `backdrop-filter: blur(12px)` réservé au mini-popup `320px` (opacité `0.92` + `@supports not` + `prefers-reduced-transparency: reduce`). Grandes pages `options` / `setup` en rendu tonal opaque sans flou.
- **Mouvement réduit & focus** : `@media (prefers-reduced-motion: reduce)` sur toutes les surfaces, transitions explicites (zéro `transition: all`), indicateurs `:focus-visible` systématiques, masquage responsive accessible `.mvs-step-label` sous `640px`, avertissement `(nouvel onglet)` pour les liens `_blank`.
- **Annonces ARIA** : `role="alert"` / `aria-live="assertive"` pour les erreurs (`#status-container`, `#api-test-status`, `#mic-status-text`, `#demo-status-text`), `role="status"` / `aria-live="polite"` pour les statuts informatifs ; un seul `<label for="...">` par interrupteur `role="switch"`.

---

## 3. Structure des Fichiers

```text
magic-voice-scriber-firefox/
├── manifest.json                  # Manifeste WebExtension MV3 (Firefox >= 142.0, data_collection_permissions)
├── background.js                  # Event Page : verrou tabId, cloisonnement IPC, purge RAM, anti-SSRF
├── mvs-providers.js               # Orchestrateur du Trio (Gemini, Mistral Voxtral 3, Local STT 1-passe)
├── content/
│   └── content-injected.js        # Goutte Vocale & Pilule (Shadow DOM fermé), micro in-situ, insertion
├── popup/                         # Mini-popup 320px (thème clair/sombre, glassmorphism >= 0.90, rollback IPC)
├── setup/                         # Assistant 5 étapes (tonal opaque, F-06 micOriginNotice, fallback OGG/WebM)
├── options/                       # Paramètres du Trio (tonal opaque, validation domaines, fail-closed)
├── icons/                         # Icônes PNG (16, 32, 48, 64, 128)
├── _locales/                      # Dictionnaires i18n paritaires (en, fr, es, pt, de, vi — 258 clés)
├── test/
│   └── mvs.test.js                # Suite de tests unitaires Node.js
├── build.sh                       # Script de packaging .xpi vers dist/ avec garde-fou DEBUG
└── PRIVACY_POLICY.md              # Politique de confidentialité publique (FR/EN)
```

### Retouche vocale sur sélection (Google Gemini `sourceText`)
- `content/content-injected.js` capture une sélection non vide dans un champ `<input>`, `<textarea>` ou `contenteditable` éligible (hors Google Docs Canvas et hors champs sensibles) avant `STARTING`, vérifie le plafond UTF-8 de **64 KiB** sans troncature silencieuse, affiche `statusEditingSelection`, transmet `sourceText` dans `transcribeAudio` (et en retry temporaire), puis remplace la sélection d'origine en préservant la politique *Zero Data Loss* sur retour vide (`statusNoSpeech`).
- `mvs-providers.js` injecte conditionnellement `audioTranscriptionConfig.sourceText` (REST) et `inputAudioTranscription.sourceText` (Live, 30 KiB), lève `SELECTION_TOO_LONG` au dépassement, et filtre tout refus conversationnel anglais sur session sans `sourceText`.

---

## 4. Sécurité & Conformité CSP MV3

- **Zéro `innerHTML` / `outerHTML` / `insertAdjacentHTML`**.
- **Zéro `eval()` / `new Function()`**.
- **Zéro boîte de dialogue bloquante** (`window.alert`, `confirm`, `prompt`).
- **Liens externes** systématiquement protégés par `rel="noopener noreferrer"`.
- **Clés BYOK** stockées en clair localement dans `browser.storage.local`, jamais exposées entre fournisseurs.
- **`data_collection_permissions`** : `required: ["personalCommunications"]`.
