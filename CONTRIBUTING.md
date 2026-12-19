# CONTRIBUTING.md — Magic Voice Scriber
## Guide de contribution et de livraison

---

## 1. Pièges Connus & Anti-Patterns

- **Capture microphone hors contexte DOM (F-06 Option B)** : Ne jamais appeler `navigator.mediaDevices.getUserMedia` depuis `background.js` (Event Page MV3). L'accès au microphone s'effectue in-situ dans `content/content-injected.js` au sein de l'onglet actif ; la permission Firefox s'attache donc à l'origine du site web visité (toujours garder cette information explicite dans `setup.html`, `PRIVACY_POLICY.md` et `submission_kit.md`).
- **Match patterns WebExtension avec numéro de port** : Les patterns d'origine WebExtension (`browser.permissions.contains` / `request`) rejettent les numéros de port (`http://localhost:11434/*` est invalide). Toujours utiliser `MVSProviders.obtenirPatternsOrigines()` (avec `permissions.contains` en mode fail-closed) et ne jamais afficher `statusSaved` si `permissions.request` est refusé.
- **Mode 100 % Local STT 1-passe** : Ne pas réintroduire d'appel obligatoire à un serveur LLM local (`:11434`). Le mode Local fonctionne en STT 1-passe sur `localSttUrl`.
- **Requêtes CORS vers `localhost`** : Ne jamais exécuter `fetch()` vers `http://localhost:8000` depuis un content script non privilégié. Toujours passer par `background.js` (ou la page privilégiée `setup.html` après `permissions.request`).
- **Perte du canal asynchrone `onMessage`** : L'écouteur `browser.runtime.onMessage.addListener` ne doit pas être une fonction `async` directe ; il doit appeler une promesse avec `.then(sendResponse)` et retourner `true` de façon synchrone.
- **Rétention audio en RAM** : Ne jamais conserver un blob audio après succès, `Échap`, fermeture de bannière d'erreur, `pagehide` ou fermeture d'onglet. La conservation temporaire n'existe que pour l'action « Réessayer » en erreur, strictement liée au `tabId` propriétaire.
- **Glassmorphism & performances** : Ne pas appliquer `backdrop-filter` sur les grandes cartes `options`/`setup` (rendu tonal opaque uniquement). Le `backdrop-filter: blur(12px)` est réservé aux petites surfaces flottantes (mini-popup 320 px, pilule) avec opacité ≥ `0.90`, `@supports not` et `@media (prefers-reduced-transparency: reduce)`.

---

## 2. Règles de Code & Design System

- **Vanilla JavaScript strict** : Aucun bundler ni dépendance NPM de runtime.
- **Commentaires en Français** : Tout le code et ses commentaires sont rédigés en français.
- **Internationalisation absolue (Zéro texte en dur)** :
  - Toute chaîne visible par l'utilisateur (texte, placeholder, `title`, `aria-label`) doit être déclarée dans les 6 fichiers `_locales/{en,fr,es,pt,de,vi}/messages.json`.
  - Utiliser `data-i18n`, `data-i18n-title`, `data-i18n-aria-label`, `data-i18n-placeholder` et `t(cle, substitutions)`.
- **Palette & Accessibilité WCAG 2.1 AA / 1.4.11** :
  - Utiliser exclusivement les tokens unifiés `--mvs-brand-*` (clair `#b44304` + `#fff`, hover `#9a3412` ; sombre `#f97316` + `#0f172a`, hover `#fb923c`). Zéro couleur inline dans le JS.
  - Contraste ≥ `4.5:1` (texte) et ≥ `3.0:1` (pistes de switches et bordures de contrôles).
  - Un seul `<label for="...">` par interrupteur `role="switch"` (jamais de double `<label>`).
  - Utiliser `role="alert"` / `aria-live="assertive"` pour les erreurs et `role="status"` / `aria-live="polite"` pour les états informatifs.
  - Toujours fournir `@media (prefers-reduced-motion: reduce)`, éviter `transition: all`, et préserver `:focus-visible` (jamais `outline: none` sans remplaçant).
  - Protéger les liens `_blank` par `rel="noopener noreferrer"` et afficher la notice `externalLinkNotice`.
- **Sécurité DOM & CSP** :
  - Interdiction stricte de `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval()` et `new Function()`.
  - Interdiction de `window.alert()`, `confirm()` et `prompt()`.

---

## 3. Checklist de Livraison

1. Vérifier que la version dans `manifest.json`, `package.json` et `CHANGELOG.md` est identique.
2. Vérifier la parité exacte des clés de traduction dans les 6 locales (`en`, `fr`, `es`, `pt`, `de`, `vi`).
3. Vérifier qu'aucune constante `DEBUG = true` n'est présente dans le code.
4. Vérifier que `AGENTS.md`, `task.md` et `submission_kit.md` figurent bien dans `.gitignore` et ne sont pas indexés par Git (`git status`).
5. Exécuter la suite de tests unitaires (`npm test`), `web-ext lint` et le script de packaging (`bash build.sh`).

---

## 4. Build, Lint & Test

```bash
# Exécuter la suite de tests unitaires Node.js
npm test

# Construire le package .xpi dans dist/
bash build.sh
```

### Procédure de test manuel dans Firefox (MV3)
1. Ouvrir `about:debugging#/runtime/this-firefox` > `Charger un module temporaire…` et sélectionner le fichier `manifest.json`.
2. Ouvrir n'importe quelle page web comportant des champs de saisie et appuyer sur `Alt+Shift+S` (`⌃+Shift+S` sur macOS).
3. Vérifier la dictée 1-passe (Gemini SMART, Mistral Voxtral 3 ou Whisper Local STT), la pause (`Espace`), l'annulation (`Échap`), l'insertion (`Entrée`), le parcours 100 % clavier et le mode sombre/mouvement réduit.
