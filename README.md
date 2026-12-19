# Magic Voice Scriber for Firefox

**Une expérience de dictée fluide inspirée d'outils comme Google Rambler ou Mistral Voxtral pour Mozilla Firefox.**

**Magic Voice Scriber** transforme votre voix en textes clairs, fluides et parfaitement ponctués directement dans n'importe quel champ de saisie du Web (formulaires, éditeurs riches, Google Docs, Notion, webmails, réseaux sociaux). Vos hésitations (« euh », « ben »), faux départs et répétitions sont gommés naturellement dès la transcription en une seule passe rapide, sans reformulation artificielle.

---

## ✨ Fonctionnalités Principales

- 🎙️ **Dictée Sémantique Fluide** : Élimination naturelle et immédiate des bafouillements, faux départs et tics de langage dès la capture audio en Push-to-Talk 1-passe.
- ⚡ **Trio de Moteurs Épuré (BYOK)** :
  - **Google Gemini (Par défaut & Recommandé)** : Modèles natifs **Gemini Transcribe 1** (`gemini-transcribe-1` / `gemini-transcribe-live-1`) en mode SMART 1-passe avec **Vocabulaire personnalisé** (jusqu'à 1 000 noms propres, acronymes ou termes métier).
  - **Mistral AI (Voxtral 3 — Haute fidélité)** : Choix entre **Voxtral Small Transcribe 3** (`voxtral-small-transcribe-3-0`, recommandé par défaut) et **Voxtral Mini Transcribe 3** (`voxtral-mini-transcribe-3-0`, ultra-rapide), clé API strictement isolée.
  - **100 % Local & Gratuit (STT 1-passe)** : Serveur Whisper local (ex. Faster-Whisper sur `http://localhost:8000`) sans dépendance obligatoire à un serveur LLM local.
- 🌊 **Capsule Déplaçable & Goutte Vocale Accessible** : Visualisation sonore réactive 5 barres à 60 FPS (en pause lorsque l'onglet est masqué), capsule déplaçable à la souris, calage bas-droite sur Google Docs, thèmes clair/sombre harmonisés (WCAG 2.1 AA / 1.4.11) et respect de `prefers-reduced-motion` et `prefers-reduced-transparency`.
- ⌨️ **Raccourcis Clavier Dynamiques** :
  - `⌃ + Shift + S` / `⌃ + Shift + D` sur macOS ou `Alt + Shift + S` / `Alt + Shift + D` sous Windows/Linux : Déclenchement instantané (selon la préférence choisie dans le mini-popup).
  - `Espace` : Pause / reprise de l'écoute.
  - `Entrée` : Valide et insère le texte propre au curseur.
  - `Échap` : Annule immédiatement la dictée et purge l'audio en RAM.
- 🛡️ **Ergonomie Web, Transparence & Sécurité** : Liste noire de domaines avec validation stricte, exclusion des champs mot de passe et `autocomplete` sensibles (carte bancaire, codes temporaires), transparence sur la permission microphone Firefox rattachée au site web actif, et action « Réessayer » conservant l'audio en RAM uniquement en cas d'erreur avant purge immédiate.
- ✍️ **Retouche vocale sur sélection (Google Gemini `sourceText`)** : Sélectionnez un passage dans un champ éditable (`textarea`, `input` texte ou `contenteditable`, hors Google Docs Canvas, max 64 KiB UTF-8), déclenchez la dictée puis donnez une commande impérative (*« Mets ce texte en deux paragraphes »*, *« Transforme en liste à puces »*, *« Corrige et rends plus formel »*). Seule la sélection est transmise et remplacée proprement (aucune suppression en cas de retour vide).
- 🌍 **Interface Multilingue (6 langues)** : Français, Anglais, Espagnol, Portugais, Allemand, Vietnamien (258 clés strictement paritaires).

---

## 🚀 Installation & Compilation

```bash
# Exécuter les tests unitaires
npm test

# Compiler le package .xpi dans dist/
bash build.sh
```

---

## 🔒 Confidentialité

**Magic Voice Scriber** fonctionne localement dans votre navigateur Firefox sans serveur intermédiaire ni télémétrie. Le manifeste déclare `data_collection_permissions: ["personalCommunications"]` pour refléter l'envoi direct de votre audio vers le fournisseur cloud BYOK que vous choisissez (aucune donnée ne quitte votre machine en mode 100 % Local). Consultez [PRIVACY_POLICY.md](PRIVACY_POLICY.md) pour tous les détails (permission microphone par site actif, conservation temporaire « Réessayer » et stockage local des clés BYOK).

---

## 📄 Licence

Distribué sous licence **Mozilla Public License 2.0 (MPL-2.0)**. Voir [LICENSE](LICENSE).

---
*Développé par **MTF Karukera**. Découvre toutes les solutions logicielles et outils de productivité de la suite **magic-softs** sur [mtfk.fr](https://mtfk.fr/).*
