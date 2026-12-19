/**
 * Magic Voice Scriber — Orchestrateur des Moteurs d'Intelligence Vocale (Providers)
 * ═════════════════════════════════════════════════════════════════════════════════
 *
 * Module pur et modulaire encapsulant les 3 familles de moteurs de dictée intelligente :
 *   1. Google Gemini API (Par défaut : gemini-transcribe-1 REST & gemini-transcribe-live-1 WebSocket)
 *   2. OpenAI & Tiers Cloud (OpenAI / serveurs compatibles : Pipeline STT Whisper + LLM Nettoyage)
 *   3. Modèle 100 % Local Souverain (Whisper local :8000 en 1 passe, LLM local optionnel)
 *
 * Compatible avec l'environnement Firefox WebExtension (MV3) et Node.js (tests unitaires).
 * Auteur : MTF Karukera
 */

"use strict";

(() => {
  const DEBUG = false;
  const TIMEOUT_REQUETE_MS = 45000; // 45 secondes pour absorber les enregistrements jusqu'à 5 min

  // ── 1. DÉFINITION DES 3 MODES DE VOIX (STYLES DE FORMATAGE RAMBLER) ─────────
  const MODES_VOIX = {
    natural: {
      id: "natural",
      promptInstruction:
        "You are an intelligent voice dictation engine (like Google Rambler). " +
        "Clean up the spoken input in its original language: strictly remove all filler words ('um', 'uh', 'euh', 'ben', 'hm', 'like'), stuttering, repetitions, and false starts. " +
        "If the speaker self-corrects orally (e.g., 'send 3 files, wait no, 4 files'), keep ONLY the final intended correction ('send 4 files'). " +
        "Fix grammar, capitalization, and punctuation, and structure long thoughts into natural paragraphs separated by a blank line. " +
        "Keep the speaker's exact vocabulary and natural tone. Output ONLY the final clean text ready to paste, with NO preamble, NO quotes, and NO explanations."
    },
    pro: {
      id: "pro",
      promptInstruction:
        "You are an intelligent executive voice dictation engine (like Google Rambler in Professional mode). " +
        "Transform the spoken input in its original language into a polished, courteous, and well-structured professional email text. " +
        "Strictly remove all filler words ('um', 'uh', 'euh', 'ben'), hesitations, and false starts. Resolve any spoken self-corrections. " +
        "Elevate awkward phrasing into clear, polite, and fluent prose separated into clean paragraphs. " +
        "Output ONLY the final polished text ready to paste, with NO preamble, NO quotes, and NO explanations."
    },
    bullets: {
      id: "bullets",
      promptInstruction:
        "You are an intelligent voice synthesis engine (like Google Rambler in Summary mode). " +
        "Transform the spoken input in its original language into a clear, concise, and well-structured bulleted list (using '- ' for each bullet point). " +
        "Strictly remove all filler words, hesitations, and false starts, and resolve spoken self-corrections. " +
        "Output ONLY the final bulleted list ready to paste, with NO preamble, NO quotes, and NO explanations."
    }
  };

  /**
   * Retourne le prompt système correspondant au mode de voix sélectionné.
   * @param {string} [voiceMode='natural'] - 'natural', 'pro' ou 'bullets'
   * @returns {string} Instruction système pour le modèle
   */
  function construirePromptSysteme(voiceMode = "natural") {
    const mode = MODES_VOIX[voiceMode] || MODES_VOIX.natural;
    return mode.promptInstruction;
  }

  /**
   * Nettoie la réponse brute d'un LLM (supprime les balises markdown ou guillemets parasites).
   * @param {string} texte - Texte renvoyé par le modèle
   * @returns {string} Texte propre prêt à être inséré
   */
  function nettoyerReponseLLM(texte) {
    if (!texte || typeof texte !== "string") return "";
    let propre = texte.trim();

    // Suppression des blocs de code Markdown éventuels ```text ... ```
    propre = propre.replace(/^```(?:[a-zA-Z0-9_-]+)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();

    // Suppression des guillemets englobants parasites uniquement s'ils entourent tout le bloc sans guillemet interne
    if (
      (propre.startsWith('"') && propre.endsWith('"') && propre.length >= 2 && !propre.slice(1, -1).includes('"')) ||
      (propre.startsWith("«") && propre.endsWith("»") && propre.length >= 2 && !propre.slice(1, -1).includes("«") && !propre.slice(1, -1).includes("»"))
    ) {
      propre = propre.slice(1, -1).trim();
    }

    return propre;
  }

  /**
   * Indique si un nom d'hôte (issu de URL.hostname) correspond strictement à une interface de bouclage locale.
   * @param {string} hostname
   * @returns {boolean}
   */
  function estHostnameLoopback(hostname) {
    const h = (hostname || "").toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  }

  /**
   * Détecte les adresses IP link-local, non spécifiées ou de métadonnées cloud (anti-SSRF).
   * @param {string} hostname
   * @returns {boolean}
   */
  function estHoteInterditSSRF(hostname) {
    const h = (hostname || "").toLowerCase();
    const hSansCrochets = h.startsWith("[") && h.endsWith("]") ? h.slice(1, -1) : h;
    if (!hSansCrochets) return true;
    if (
      hSansCrochets === "0.0.0.0" ||
      hSansCrochets === "::" ||
      hSansCrochets === "metadata.google.internal" ||
      hSansCrochets === "metadata.goog"
    ) {
      return true;
    }
    // Plage link-local IPv4 (incluant 169.254.169.254 pour les métadonnées cloud)
    if (hSansCrochets.startsWith("169.254.")) return true;
    // IPv4-mapped IPv6 vers link-local (::ffff:169.254.x.x -> ::ffff:a9fe:xxxx) ou 0.0.0.0
    if (/^::ffff:(?:169\.254\.|a9fe:|0\.0\.0\.0$|0:0$)/.test(hSansCrochets)) return true;
    // Link-local IPv6 (fe80::/10)
    if (/^fe[89ab][0-9a-f]:/.test(hSansCrochets)) return true;
    return false;
  }

  /**
   * Valide strictement une URL de endpoint IA/STT afin de prévenir les détournements SSRF et bypass loopback.
   * - Schéma https: obligatoire hors boucle locale exacte (localhost, 127.0.0.1, [::1]).
   * - Refus des identifiants intégrés (user:pass@) et des hôtes link-local / metadata.
   * @param {string} rawUrl
   * @returns {{ valide: boolean, url: URL | null, estLoopback: boolean, raison: string }}
   */
  function validerUrlEndpoint(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) {
      return { valide: false, url: null, estLoopback: false, raison: "URL_EMPTY" };
    }
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return { valide: false, url: null, estLoopback: false, raison: "URL_INVALID" };
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { valide: false, url: null, estLoopback: false, raison: "PROTOCOL_FORBIDDEN" };
    }
    if (parsed.username || parsed.password) {
      return { valide: false, url: null, estLoopback: false, raison: "CREDENTIALS_FORBIDDEN" };
    }
    if (estHoteInterditSSRF(parsed.hostname)) {
      return { valide: false, url: null, estLoopback: false, raison: "HOST_FORBIDDEN" };
    }
    const loopback = estHostnameLoopback(parsed.hostname);
    if (parsed.protocol === "http:" && !loopback) {
      return { valide: false, url: null, estLoopback: false, raison: "HTTPS_REQUIRED" };
    }
    return { valide: true, url: parsed, estLoopback: loopback, raison: "" };
  }

  /**
   * Vérifie strictement si une URL pointe vers la boucle locale autorisée.
   * @param {string} rawUrl
   * @returns {boolean}
   */
  function estUrlLoopback(rawUrl) {
    const check = validerUrlEndpoint(rawUrl);
    return check.valide && check.estLoopback;
  }

  /**
   * Normalise une URL de base vers l'endpoint OpenAI /v1/chat/completions.
   * @param {string} [baseUrl] - URL de base du serveur LLM
   * @returns {string} URL complète de l'endpoint chat/completions
   */
  function construireEndpointChat(baseUrl) {
    const url = (baseUrl || "https://api.openai.com").trim().replace(/\/+$/, "");
    if (url.endsWith("/v1/chat/completions") || url.endsWith("/chat/completions")) {
      return url;
    }
    if (url.endsWith("/v1")) {
      return `${url}/chat/completions`;
    }
    return `${url}/v1/chat/completions`;
  }

  /**
   * Normalise une URL de base vers l'endpoint OpenAI /v1/audio/transcriptions.
   * @param {string} [baseUrl] - URL de base du serveur STT
   * @returns {string} URL complète de l'endpoint audio/transcriptions
   */
  function construireEndpointSTT(baseUrl) {
    const url = (baseUrl || "https://api.openai.com").trim().replace(/\/+$/, "");
    if (url.endsWith("/v1/audio/transcriptions") || url.endsWith("/audio/transcriptions")) {
      return url;
    }
    if (url.endsWith("/v1")) {
      return `${url}/audio/transcriptions`;
    }
    return `${url}/v1/audio/transcriptions`;
  }

  /**
   * Convertit une chaîne Base64 en tableau d'octets Uint8Array.
   * @param {string} base64 - Données audio encodées en Base64 (avec ou sans préfixe data:)
   * @returns {Uint8Array} Octets binaires
   */
  function base64VersUint8Array(base64) {
    if (!base64 || typeof base64 !== "string") {
      return new Uint8Array(0);
    }
    const base64Pur = base64.includes(",") ? base64.split(",")[1].trim() : base64.trim();
    if (!base64Pur) {
      return new Uint8Array(0);
    }
    if (typeof atob === "function") {
      try {
        const binaire = atob(base64Pur);
        const octets = new Uint8Array(binaire.length);
        for (let i = 0; i < binaire.length; i++) {
          octets[i] = binaire.charCodeAt(i);
        }
        return octets;
      } catch {
        // InvalidCharacterError ou chaîne Base64 corrompue
        throw new Error("INVALID_PAYLOAD");
      }
    }
    // Repli Node.js avec validation stricte du format Base64
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64Pur.replace(/\s+/g, ""))) {
      throw new Error("INVALID_PAYLOAD");
    }
    return new Uint8Array(Buffer.from(base64Pur, "base64"));
  }

  /**
   * Détermine l'extension de fichier correspondant au type MIME audio.
   * @param {string} [mimeType='audio/webm']
   * @returns {string} Extension (webm, ogg, wav, mp3, mp4)
   */
  function obtenirExtensionAudio(mimeType = "audio/webm") {
    const type = mimeType.toLowerCase();
    if (type.includes("ogg")) return "ogg";
    if (type.includes("wav")) return "wav";
    if (type.includes("mp3") || type.includes("mpeg")) return "mp3";
    if (type.includes("mp4") || type.includes("m4a")) return "m4a";
    return "webm";
  }

  // ── 2. BRIQUES RÉUTILISABLES STT (WHISPER) & LLM (CHAT COMPLETIONS) ────────

  /**
   * Exécute l'étape 1 (STT) vers un endpoint compatible OpenAI (/v1/audio/transcriptions).
   * @param {Object} params
   * @param {string} params.audioBase64 - Audio en Base64
   * @param {string} [params.mimeType='audio/webm'] - Type MIME de l'audio
   * @param {string} params.sttUrl - URL de base ou complète du serveur STT
   * @param {string} [params.sttApiKey=''] - Clé API optionnelle (requise pour OpenAI/Groq)
   * @param {string} [params.sttModel='whisper-1'] - Modèle STT
   * @returns {Promise<string>} Transcription brute
   */
  async function executerTranscriptionSTT({ audioBase64, mimeType = "audio/webm", sttUrl, sttApiKey = "", sttModel = "whisper-1" }) {
    const octets = base64VersUint8Array(audioBase64);
    if (!octets || octets.length === 0) {
      throw new Error("NO_AUDIO");
    }

    const endpoint = construireEndpointSTT(sttUrl);
    if (!validerUrlEndpoint(endpoint).valide) {
      throw new Error("INVALID_PAYLOAD");
    }
    const ext = obtenirExtensionAudio(mimeType);
    const typePropre = mimeType.split(";")[0].trim() || "audio/webm";
    const blobAudio = new Blob([octets], { type: typePropre });

    const formData = new FormData();
    formData.append("file", blobAudio, `dictation.${ext}`);
    formData.append("model", (sttModel || "whisper-1").trim());

    const headers = {};
    if (sttApiKey && sttApiKey.trim()) {
      headers["Authorization"] = `Bearer ${sttApiKey.trim()}`;
    }

    let reponse;
    try {
      reponse = await fetch(endpoint, {
        method: "POST",
        headers,
        body: formData,
        signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS)
      });
    } catch (erreur) {
      if (erreur && (erreur.name === "TimeoutError" || erreur.name === "AbortError")) {
        throw new Error("TIMEOUT");
      }
      throw new Error("NETWORK");
    }

    if (!reponse.ok) {
      if (reponse.status === 401 || reponse.status === 403) throw new Error("UNAUTHORIZED");
      if (reponse.status === 429) throw new Error("RATE_LIMITED");
      throw new Error("SERVICE_UNAVAILABLE");
    }

    let donnees;
    try {
      donnees = await reponse.json();
    } catch {
      throw new Error("SERVICE_UNAVAILABLE");
    }

    const texteBrut = donnees && typeof donnees.text === "string" ? donnees.text.trim() : "";
    // Silence HTTP 200 : retour vide gracieux sans lever de fausse erreur NO_AUDIO
    return texteBrut;
  }

  /**
   * Exécute l'étape 2 (Nettoyage sémantique Rambler) vers un endpoint /v1/chat/completions.
   * @param {Object} params
   * @param {string} params.texteBrut - Texte issu de l'étape STT
   * @param {string} [params.voiceMode='natural'] - Mode de voix ('natural', 'pro', 'bullets')
   * @param {string} params.llmUrl - URL de base du serveur LLM
   * @param {string} [params.llmApiKey=''] - Clé API optionnelle
   * @param {string} [params.llmModel='gpt-4o-mini'] - Nom du modèle LLM
   * @returns {Promise<string>} Texte nettoyé et structuré
   */
  async function executerNettoyageLLM({ texteBrut, voiceMode = "natural", llmUrl, llmApiKey = "", llmModel = "gpt-4o-mini" }) {
    if (!texteBrut || !texteBrut.trim()) {
      throw new Error("NO_AUDIO");
    }

    const endpoint = construireEndpointChat(llmUrl);
    if (!validerUrlEndpoint(endpoint).valide) {
      throw new Error("INVALID_PAYLOAD");
    }
    const promptSysteme = construirePromptSysteme(voiceMode);

    const payload = {
      model: (llmModel || "gpt-4o-mini").trim(),
      messages: [
        { role: "system", content: promptSysteme },
        { role: "user", content: texteBrut }
      ],
      temperature: 0.2
    };

    const headers = {
      "Content-Type": "application/json"
    };
    if (llmApiKey && llmApiKey.trim()) {
      headers["Authorization"] = `Bearer ${llmApiKey.trim()}`;
    }

    let reponse;
    try {
      reponse = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS)
      });
    } catch (erreur) {
      if (erreur && (erreur.name === "TimeoutError" || erreur.name === "AbortError")) {
        throw new Error("TIMEOUT");
      }
      throw new Error("NETWORK");
    }

    if (!reponse.ok) {
      if (reponse.status === 401 || reponse.status === 403) throw new Error("UNAUTHORIZED");
      if (reponse.status === 429) throw new Error("RATE_LIMITED");
      throw new Error("SERVICE_UNAVAILABLE");
    }

    let donnees;
    try {
      donnees = await reponse.json();
    } catch {
      throw new Error("SERVICE_UNAVAILABLE");
    }

    if (
      donnees &&
      Array.isArray(donnees.choices) &&
      donnees.choices[0] &&
      donnees.choices[0].message &&
      typeof donnees.choices[0].message.content === "string"
    ) {
      const propre = nettoyerReponseLLM(donnees.choices[0].message.content);
      if (propre) return propre;
    }

    throw new Error("SERVICE_UNAVAILABLE");
  }

  // ── 3. FOURNISSEUR 1 : GOOGLE GEMINI API (DÉFAUT) ──────────────────────────

  const MODELES_GEMINI_VALIDES = new Set([
    "gemini-transcribe-1",
    "gemini-transcribe-live-1"
  ]);
  const MAX_TERMES_VOCABULAIRE_GEMINI = 1000;
  // Plafonds UTF-8 pour la retouche vocale (sourceText) en mode SMART
  const MAX_OCTETS_SOURCE_TEXT_REST = 65536; // 64 KiB (plafond officiel Google REST)
  const MAX_OCTETS_SOURCE_TEXT_LIVE = 30720; // 30 KiB (plafond prudentiel Live lié aux 8 192 tokens de sortie)
  const REGEX_REFUS_SANS_SOURCE = /^I'?m sorry,?\s+but\s+I\s+don'?t\s+have\s+any\s+previous\s+text\b/i;

  /**
   * Calcule la longueur exacte d'une chaîne en octets UTF-8.
   * @param {string} chaine
   * @returns {number}
   */
  function mesurerOctetsUtf8(chaine) {
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(chaine).length;
    }
    return unescape(encodeURIComponent(chaine)).length;
  }

  /**
   * Valide et nettoie le texte source destiné à la retouche vocale Gemini (sourceText).
   * Refuse tout dépassement sans troncature silencieuse afin de préserver la sélection d'origine.
   * @param {string} [texte]
   * @param {number} [maxOctets=MAX_OCTETS_SOURCE_TEXT_REST]
   * @returns {{ texte: string, tropLong: boolean }}
   */
  function normaliserSourceTextGemini(texte, maxOctets = MAX_OCTETS_SOURCE_TEXT_REST) {
    if (typeof texte !== "string") {
      return { texte: "", tropLong: false };
    }
    const propre = texte.trim();
    if (!propre) {
      return { texte: "", tropLong: false };
    }
    if (mesurerOctetsUtf8(propre) > maxOctets) {
      return { texte: "", tropLong: true };
    }
    return { texte: propre, tropLong: false };
  }

  /**
   * Détecte le refus conversationnel anglais émis par Gemini SMART lorsqu'aucun sourceText
   * n'est fourni et qu'un tour silencieux/ambigu est interprété comme une commande d'édition.
   * @param {string} [texte]
   * @param {boolean} [aSourceText=false]
   * @returns {boolean}
   */
  function estRefusConversationnelSansSource(texte, aSourceText = false) {
    if (aSourceText || typeof texte !== "string") {
      return false;
    }
    return REGEX_REFUS_SANS_SOURCE.test(texte.trim());
  }

  /**
   * Normalise l'identifiant du modèle Gemini Transcribe vers la série canonique 1.
   * Assure la migration transparente des anciens identifiants 3.5 stockés en local.
   * @param {string} [modele]
   * @param {string} [defaut='gemini-transcribe-1']
   * @returns {"gemini-transcribe-1" | "gemini-transcribe-live-1"}
   */
  function normaliserModeleGemini(modele, defaut = "gemini-transcribe-1") {
    if (typeof modele === "string") {
      const propre = modele.replace(/^models\//, "").trim();
      if (MODELES_GEMINI_VALIDES.has(propre)) {
        return propre;
      }
      if (propre === "gemini-3.5-transcribe") {
        return "gemini-transcribe-1";
      }
      if (propre === "gemini-3.5-transcribe-live") {
        return "gemini-transcribe-live-1";
      }
    }
    return MODELES_GEMINI_VALIDES.has(defaut) ? defaut : "gemini-transcribe-1";
  }

  /**
   * Nettoie, déduplique (insensible à la casse, casse d'origine préservée) et plafonne
   * une liste de termes de vocabulaire personnalisé pour Gemini Transcribe 1 (max 1 000).
   * @param {string | string[]} [entree]
   * @returns {string[]}
   */
  function normaliserVocabulaireGemini(entree) {
    let bruts = [];
    if (Array.isArray(entree)) {
      bruts = entree;
    } else if (typeof entree === "string") {
      bruts = entree.split(/[\r\n,;]+/);
    } else {
      return [];
    }

    const vus = new Set();
    const resultat = [];
    for (const element of bruts) {
      const terme = element == null ? "" : String(element).trim();
      if (!terme) continue;
      const cle = terme.toLowerCase();
      if (vus.has(cle)) continue;
      vus.add(cle);
      resultat.push(terme);
      if (resultat.length >= MAX_TERMES_VOCABULAIRE_GEMINI) {
        break;
      }
    }
    return resultat;
  }

  /**
   * Construit l'URL WebSocket officielle (v1beta) pour gemini-transcribe-live-1.
   * Note sécurité (BYOK) : l'API WebSocket BidiGenerateContent v1beta de Google impose
   * actuellement le passage de la clé en paramètre de requête `?key=` côté client.
   * En REST (generateContent), la clé reste strictement transmise via `x-goog-api-key`.
   * @param {string} apiKey - Clé API Google AI Studio
   * @returns {string} URL WebSocket complète
   */
  function obtenirUrlWebSocketGeminiLive(apiKey) {
    const cle = (apiKey || "").trim();
    return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(cle)}`;
  }

  /**
   * Construit le message d'initialisation WebSocket pour gemini-transcribe-live-1 en mode SMART.
   * Note : Le modèle spécialisé gemini-transcribe-live-1 n'accepte pas de systemInstruction
   * et gère nativement le nettoyage via inputAudioTranscription.mode = "SMART".
   * @param {Object} [options={}] - Options de session (ex: customVocabulary)
   * @returns {Object} Payload JSON de setup Live API
   */
  function construireSetupGeminiLive(options = {}) {
    const inputAudioTranscription = {
      mode: "SMART",
      languageCodes: []
    };

    const vocabulaire = normaliserVocabulaireGemini(
      options && (options.customVocabulary !== undefined ? options.customVocabulary : options.geminiCustomVocabulary)
    );
    if (vocabulaire.length > 0) {
      inputAudioTranscription.customVocabulary = vocabulaire;
    }

    // Injection conditionnelle de sourceText (retouche vocale sur sélection, plafond 30 KiB Live)
    const normSource = normaliserSourceTextGemini(
      options && options.sourceText,
      MAX_OCTETS_SOURCE_TEXT_LIVE
    );
    if (!normSource.tropLong && normSource.texte) {
      inputAudioTranscription.sourceText = normSource.texte;
    }

    return {
      setup: {
        model: "models/gemini-transcribe-live-1",
        generationConfig: {
          responseModalities: ["TEXT"]
        },
        // Mode Manual VAD (Push-to-Talk) : évite le découpage haché ou l'arrêt sur micro-pauses
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: true
          }
        },
        inputAudioTranscription
      }
    };
  }

  const FournisseurGemini = {
    id: "gemini",
    label: "Gemini",
    nomComplet: "Google Gemini API",

    obtenirLabel(config = {}) {
      const modele = normaliserModeleGemini(config.geminiModel, "gemini-transcribe-1");
      return modele === "gemini-transcribe-live-1" ? "Gemini Live 1" : "Gemini Transcribe 1";
    },

    /**
     * Transcrit et nettoie un enregistrement audio via l'API Google Gemini (mode SMART natif).
     * Contrat strict de gemini-transcribe-1 : inlineData audio et audioTranscriptionConfig.mode = "SMART"
     * avec customVocabulary optionnel (aucun prompt texte ni paramètre temperature n'est autorisé).
     * @param {string} audioBase64 - Audio encodé en Base64
     * @param {string} [mimeType='audio/webm'] - Type MIME de l'audio
     * @param {string} [_voiceMode='natural'] - Ignoré pour Gemini Transcribe (mode SMART natif)
     * @param {Object} [config={}] - Configuration active
     * @returns {Promise<{success: boolean, text: string}>}
     */
    async transcrire(audioBase64, mimeType = "audio/webm", _voiceMode = "natural", config = {}, options = {}) {
      const apiKey = (config.geminiApiKey || config.apiKey || "").trim();
      if (!apiKey) {
        throw new Error("UNAUTHORIZED");
      }

      if (!audioBase64 || typeof audioBase64 !== "string") {
        throw new Error("NO_AUDIO");
      }

      const base64Pur = audioBase64.includes(",") ? audioBase64.split(",")[1].trim() : audioBase64.trim();
      if (!base64Pur) {
        throw new Error("NO_AUDIO");
      }

      // Validation stricte du texte source (retouche vocale sur sélection, plafond 64 KiB REST)
      const sourceTextBrut = (options && options.sourceText !== undefined) ? options.sourceText : config.sourceText;
      const normSource = normaliserSourceTextGemini(sourceTextBrut, MAX_OCTETS_SOURCE_TEXT_REST);
      if (normSource.tropLong) {
        throw new Error("SELECTION_TOO_LONG");
      }

      // Pour un envoi batch REST, on cible toujours gemini-transcribe-1
      const modeleNormalise = normaliserModeleGemini(config.geminiModel, "gemini-transcribe-1");
      const modeleRest = modeleNormalise === "gemini-transcribe-live-1" ? "gemini-transcribe-1" : modeleNormalise;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modeleRest)}:generateContent`;
      const typePropre = (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";

      const audioTranscriptionConfig = {
        mode: "SMART"
      };
      const vocabulaire = normaliserVocabulaireGemini(
        config.geminiCustomVocabulary !== undefined ? config.geminiCustomVocabulary : config.customVocabulary
      );
      if (vocabulaire.length > 0) {
        audioTranscriptionConfig.customVocabulary = vocabulaire;
      }
      if (normSource.texte) {
        audioTranscriptionConfig.sourceText = normSource.texte;
      }

      const payload = {
        contents: [
          {
            parts: [
              {
                inlineData: {
                  mimeType: typePropre,
                  data: base64Pur
                }
              }
            ]
          }
        ],
        generationConfig: {
          audioTranscriptionConfig
        }
      };

      let reponse;
      try {
        reponse = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS)
        });
      } catch (erreur) {
        if (erreur && (erreur.name === "TimeoutError" || erreur.name === "AbortError")) {
          throw new Error("TIMEOUT");
        }
        throw new Error("NETWORK");
      }

      if (!reponse.ok) {
        let messageErreur = "";
        try {
          const detail = await reponse.json();
          messageErreur = (detail && (detail.error?.message || detail.message || JSON.stringify(detail))) || "";
        } catch {
          if (typeof reponse.text === "function") {
            messageErreur = await reponse.text().catch(() => "");
          }
        }
        if (DEBUG) {
          console.error(`[MagicVoiceScriber] Erreur API Gemini generateContent (HTTP ${reponse.status}) :`, messageErreur);
        }

        if (reponse.status === 401 || reponse.status === 403) {
          throw new Error("UNAUTHORIZED");
        }
        if (reponse.status === 400) {
          if (messageErreur.includes("API_KEY") || messageErreur.includes("API key")) {
            throw new Error("UNAUTHORIZED");
          }
          throw new Error("SERVICE_UNAVAILABLE");
        }
        if (reponse.status === 429) {
          throw new Error("RATE_LIMITED");
        }
        throw new Error("SERVICE_UNAVAILABLE");
      }

      let donnees;
      try {
        donnees = await reponse.json();
      } catch {
        throw new Error("SERVICE_UNAVAILABLE");
      }

      // 1. Détection de silence normal (finishReason: "STOP" sans contenu textuel)
      if (
        donnees &&
        Array.isArray(donnees.candidates) &&
        donnees.candidates[0] &&
        (!donnees.candidates[0].content || !donnees.candidates[0].content.parts)
      ) {
        // Enregistrement silencieux ou non transcrit : retour sans lever de fausse erreur serveur
        return {
          success: true,
          text: ""
        };
      }

      // 2. Extraction du texte : priorité à audioTranscription.text (spécifique à gemini-transcribe-1), repli sur text
      if (
        donnees &&
        Array.isArray(donnees.candidates) &&
        donnees.candidates[0] &&
        donnees.candidates[0].content &&
        Array.isArray(donnees.candidates[0].content.parts)
      ) {
        const morceaux = donnees.candidates[0].content.parts
          .map((p) => {
            if (!p) return "";
            if (p.audioTranscription && typeof p.audioTranscription.text === "string") {
              return p.audioTranscription.text;
            }
            if (typeof p.text === "string") {
              return p.text;
            }
            return "";
          })
          .filter(Boolean)
          .join(" ");

        // Sortie ASR brute de gemini-transcribe-1 : ne pas altérer les guillemets via nettoyerReponseLLM
        // et filtrer tout refus conversationnel anglais sur session sans sourceText
        const brut = morceaux.trim();
        return {
          success: true,
          text: estRefusConversationnelSansSource(brut, Boolean(normSource.texte)) ? "" : brut
        };
      }

      throw new Error("SERVICE_UNAVAILABLE");
    }
  };

  // ── 4. FOURNISSEUR 1 BIS : MISTRAL AI (PAR DÉFAUT — VOXTRAL REALTIME & MINI) ──

  const MODELES_MISTRAL_VALIDES = new Set([
    "voxtral-small-transcribe-3-0",
    "voxtral-mini-transcribe-3-0"
  ]);

  /**
   * Normalise l'identifiant du modèle Voxtral 3 sélectionné vers les checkpoints canoniques 3.0.
   * Bascule automatiquement sur le modèle SOTA recommandé (Small 3.0) si un ancien alias
   * (voxtral-*-latest, voxtral-*-3, voxtral-mini-latest) est présent ou si la valeur est absente/inconnue.
   * @param {string} [modele]
   * @returns {"voxtral-small-transcribe-3-0" | "voxtral-mini-transcribe-3-0"}
   */
  function normaliserModeleMistral(modele) {
    if (typeof modele === "string") {
      const propre = modele.trim();
      if (MODELES_MISTRAL_VALIDES.has(propre)) {
        return propre;
      }
      if (
        propre === "voxtral-mini-transcribe-latest" ||
        propre === "voxtral-mini-latest" ||
        propre === "voxtral-mini-transcribe-3"
      ) {
        return "voxtral-mini-transcribe-3-0";
      }
      if (
        propre === "voxtral-small-transcribe-latest" ||
        propre === "voxtral-small-transcribe-3"
      ) {
        return "voxtral-small-transcribe-3-0";
      }
    }
    return "voxtral-small-transcribe-3-0";
  }

  const FournisseurMistral = {
    id: "mistral",
    label: "Mistral AI",
    nomComplet: "Mistral AI (Voxtral 3)",

    obtenirLabel(config = {}) {
      const modele = normaliserModeleMistral(config.mistralModel);
      return modele.includes("mini") ? "Mistral (Mini 3)" : "Mistral (Small 3)";
    },

    /**
     * Sollicite un jeton éphémère de session (rt_*) pour WebSocket sécurisé client-side (anti-leak).
     * @param {string} apiKey - Clé API maîtresse Mistral
     * @returns {Promise<string>} Jeton de session client_secret.value
     */
    async obtenirSessionRealtime(apiKey) {
      const cle = (apiKey || "").trim();
      if (!cle) {
        throw new Error("UNAUTHORIZED");
      }
      let rep;
      try {
        rep = await fetch("https://api.mistral.ai/v1/client/sessions", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${cle}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            purpose: "realtime",
            model: "voxtral-mini-transcribe-realtime-latest"
          }),
          signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS)
        });
      } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
          throw new Error("TIMEOUT");
        }
        throw new Error("NETWORK");
      }

      if (!rep.ok) {
        if (rep.status === 401 || rep.status === 403) throw new Error("UNAUTHORIZED");
        if (rep.status === 429) throw new Error("RATE_LIMITED");
        throw new Error("SERVICE_UNAVAILABLE");
      }

      let donnees;
      try {
        donnees = await rep.json();
      } catch {
        throw new Error("SERVICE_UNAVAILABLE");
      }
      const rawSecret = donnees && donnees.client_secret;
      const token = typeof rawSecret === "string" ? rawSecret : (rawSecret && rawSecret.value);
      if (!token) {
        throw new Error("SERVICE_UNAVAILABLE");
      }
      return token;
    },

    /**
     * Retourne l'URL WebSocket officielle pour Voxtral Realtime.
     * @param {string} [token=''] - Jeton de session optionnel pour paramètre d'URL
     * @returns {string}
     */
    obtenirUrlWebSocketRealtime(token = "") {
      const base = "wss://api.mistral.ai/v1/audio/transcriptions/realtime?model=voxtral-mini-transcribe-realtime-latest";
      if (token) {
        return `${base}&client_secret=${encodeURIComponent(token)}`;
      }
      return base;
    },

    /**
     * Transcription en 1 passe native via POST /v1/audio/transcriptions (Voxtral 3).
     * @param {string} audioBase64 - Audio encodé en Base64
     * @param {string} [mimeType='audio/webm']
     * @param {string} [_voiceMode='natural'] - Ignoré (Voxtral nettoie nativement)
     * @param {Object} [config={}]
     * @returns {Promise<{success: boolean, text: string}>}
     */
    async transcrire(audioBase64, mimeType = "audio/webm", _voiceMode = "natural", config = {}) {
      // Isolation stricte : n'accepter que la clé dédiée Mistral (aucun repli sttApiKey/llmApiKey)
      const apiKey = (config.mistralApiKey || "").trim();
      if (!apiKey) {
        throw new Error("UNAUTHORIZED");
      }

      const octets = base64VersUint8Array(audioBase64);
      if (!octets || octets.length === 0) {
        throw new Error("NO_AUDIO");
      }

      const ext = obtenirExtensionAudio(mimeType);
      const typePropre = mimeType.split(";")[0].trim() || "audio/webm";
      const blobAudio = new Blob([octets], { type: typePropre });

      const modeleMistral = normaliserModeleMistral(config.mistralModel);

      const formData = new FormData();
      formData.append("file", blobAudio, `dictation.${ext}`);
      formData.append("model", modeleMistral);
      // Auto-détection de la langue par défaut ; champ transmis uniquement si explicitement configuré
      if (typeof config.mistralLanguage === "string" && config.mistralLanguage.trim()) {
        formData.append("language", config.mistralLanguage.trim());
      }

      let reponse;
      try {
        reponse = await fetch("https://api.mistral.ai/v1/audio/transcriptions", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${apiKey}`
          },
          body: formData,
          signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS)
        });
      } catch (erreur) {
        if (erreur && (erreur.name === "TimeoutError" || erreur.name === "AbortError")) {
          throw new Error("TIMEOUT");
        }
        throw new Error("NETWORK");
      }

      if (!reponse.ok) {
        let messageErreur = "";
        try {
          const detail = await reponse.json();
          messageErreur = (detail && (detail.message || detail.detail || JSON.stringify(detail))) || "";
        } catch {
          messageErreur = await reponse.text().catch(() => "");
        }
        if (DEBUG) {
          console.error(`[MagicVoiceScriber] Erreur API Mistral audio/transcriptions (HTTP ${reponse.status}) :`, messageErreur);
        }

        if (reponse.status === 401 || reponse.status === 403) throw new Error("UNAUTHORIZED");
        if (reponse.status === 429) throw new Error("RATE_LIMITED");
        throw new Error("SERVICE_UNAVAILABLE");
      }

      let donnees;
      try {
        donnees = await reponse.json();
      } catch (errJson) {
        if (DEBUG) {
          console.error("[MagicVoiceScriber] Erreur de parsing JSON de la réponse Mistral :", errJson);
        }
        throw new Error("SERVICE_UNAVAILABLE");
      }

      const texteBrut = donnees && typeof donnees.text === "string" ? donnees.text.trim() : "";
      return {
        success: true,
        text: texteBrut
      };
    }
  };

  // ── 4 BIS. FOURNISSEUR 2 : OPENAI & TIERS CLOUD (MISTRAL, GROQ, OPENAI) ────

  const PRESET_CLOUD_LABELS = {
    openai: "OpenAI",
    groq: "Groq",
    mistral: "Mistral",
    custom: "Cloud LLM"
  };

  const FournisseurOpenAI = {
    id: "openai",
    label: "OpenAI",
    nomComplet: "OpenAI / Tiers Cloud",

    obtenirLabel(config = {}) {
      const preset = config.openaiPreset || "openai";
      return PRESET_CLOUD_LABELS[preset] || "OpenAI";
    },

    /**
     * Exécute le pipeline en 2 étapes : STT (Whisper) puis Nettoyage sémantique (LLM).
     * @param {string} audioBase64 - Audio en Base64
     * @param {string} [mimeType='audio/webm'] - Type MIME
     * @param {string} [voiceMode='natural'] - Mode de voix
     * @param {Object} [config={}] - Configuration Cloud
     * @returns {Promise<{success: boolean, text: string}>}
     */
    async transcrire(audioBase64, mimeType = "audio/webm", voiceMode = "natural", config = {}) {
      const sttUrl = (config.sttBaseUrl || "https://api.openai.com").trim();
      const llmUrl = (config.llmBaseUrl || "https://api.openai.com").trim();

      const validStt = validerUrlEndpoint(sttUrl);
      const validLlm = validerUrlEndpoint(llmUrl);
      if (!validStt.valide || !validLlm.valide) {
        throw new Error("INVALID_PAYLOAD");
      }

      // Garde-fou de sécurité : ne partager la clé entre STT et LLM que s'ils partagent la même origine
      const memeOrigine = validStt.url.origin === validLlm.url.origin;

      const sttApiKey = (config.sttApiKey || (memeOrigine ? config.llmApiKey : "") || "").trim();
      const sttModel = (config.sttModel || "whisper-1").trim();

      const llmApiKey = (config.llmApiKey || (memeOrigine ? config.sttApiKey : "") || "").trim();
      const llmModel = (config.llmModel || "gpt-4o-mini").trim();

      if (!validStt.estLoopback && !sttApiKey) {
        throw new Error("UNAUTHORIZED");
      }
      if (!llmApiKey) {
        throw new Error("UNAUTHORIZED");
      }

      // Étape 1 : Transcription vocale brute via Whisper
      const texteBrut = await executerTranscriptionSTT({
        audioBase64,
        mimeType,
        sttUrl,
        sttApiKey,
        sttModel
      });

      // Silence HTTP 200 : retour gracieux sans second appel LLM inutile
      if (!texteBrut) {
        return {
          success: true,
          text: ""
        };
      }

      // Étape 2 : Nettoyage sémantique et structuration Rambler via LLM
      const textePropre = await executerNettoyageLLM({
        texteBrut,
        voiceMode,
        llmUrl,
        llmApiKey,
        llmModel
      });

      return {
        success: true,
        text: textePropre
      };
    }
  };

  // ── 5. FOURNISSEUR 3 : MODÈLE 100 % LOCAL SOUVERAIN (OLLAMA / WHISPER) ─────

  const PRESET_LOCAL_LABELS = {
    ollama: "Ollama Local",
    lmstudio: "LM Studio",
    custom: "Local IA"
  };

  const FournisseurLocal = {
    id: "local",
    label: "Local",
    nomComplet: "Modèle Local (Ollama / Whisper)",

    obtenirLabel(config = {}) {
      const aLlm = typeof config.localLlmUrl === "string" && config.localLlmUrl.trim().length > 0;
      if (!aLlm) {
        return "Whisper Local";
      }
      const preset = config.localLlmPreset || "ollama";
      return PRESET_LOCAL_LABELS[preset] || "Local IA";
    },

    /**
     * Exécute la transcription 100 % locale en 1 passe (Whisper local :8000) par défaut.
     * Le post-traitement LLM local n'est appelé que si config.localLlmUrl est explicitement renseigné.
     * @param {string} audioBase64 - Audio en Base64
     * @param {string} [mimeType='audio/webm'] - Type MIME
     * @param {string} [voiceMode='natural'] - Mode de voix (utilisé uniquement si LLM local configuré)
     * @param {Object} [config={}] - Configuration locale
     * @returns {Promise<{success: boolean, text: string}>}
     */
    async transcrire(audioBase64, mimeType = "audio/webm", voiceMode = "natural", config = {}) {
      const sttUrl = (config.localSttUrl || "http://localhost:8000").trim();
      const sttModel = (config.localSttModel || "whisper-1").trim();
      const llmUrl = typeof config.localLlmUrl === "string" ? config.localLlmUrl.trim() : "";
      const llmModel = (config.localLlmModel || "llama3.2").trim();
      const apiKey = (config.localApiKey || "").trim();

      if (!validerUrlEndpoint(sttUrl).valide) {
        throw new Error("INVALID_PAYLOAD");
      }

      // Étape 1 : Transcription vocale sur le serveur Whisper local
      const texteBrut = await executerTranscriptionSTT({
        audioBase64,
        mimeType,
        sttUrl,
        sttApiKey: apiKey,
        sttModel
      });

      // Silence HTTP 200 ou absence de LLM local : retour 1-passe immédiat
      if (!texteBrut || !llmUrl) {
        return {
          success: true,
          text: texteBrut || ""
        };
      }

      if (!validerUrlEndpoint(llmUrl).valide) {
        throw new Error("INVALID_PAYLOAD");
      }

      // Étape 2 optionnelle : Nettoyage sémantique si un serveur LLM local est explicitement configuré
      const textePropre = await executerNettoyageLLM({
        texteBrut,
        voiceMode,
        llmUrl,
        llmApiKey: apiKey,
        llmModel
      });

      return {
        success: true,
        text: textePropre
      };
    }
  };

  // ── 6. REGISTRE & GESTIONNAIRE GLOBAL MVSPROVIDERS ─────────────────────────

  const FOURNISSEURS = {
    mistral: FournisseurMistral,
    gemini: FournisseurGemini,
    openai: FournisseurOpenAI,
    local: FournisseurLocal
  };

  const MVSProviders = {
    DEBUG,
    FOURNISSEURS,
    MODES_VOIX,
    FournisseurMistral,
    FournisseurGemini,
    FournisseurOpenAI,
    FournisseurLocal,
    construirePromptSysteme,
    nettoyerReponseLLM,
    construireEndpointChat,
    construireEndpointSTT,
    base64VersUint8Array,
    obtenirExtensionAudio,
    obtenirUrlWebSocketGeminiLive,
    construireSetupGeminiLive,
    executerNettoyageLLM,
    validerUrlEndpoint,
    estUrlLoopback,

    /**
     * Récupère un fournisseur par son identifiant avec son label dynamique.
     * @param {string} [id='gemini'] - 'gemini', 'mistral', 'openai' ou 'local'
     * @param {Object} [config={}] - Configuration active
     * @returns {Object} Instance du fournisseur
     */
    obtenirFournisseur(id = "gemini", config = {}) {
      const fournisseur = FOURNISSEURS[id] || FOURNISSEURS.gemini || FournisseurGemini;
      if (typeof fournisseur.obtenirLabel === "function") {
        return {
          ...fournisseur,
          label: fournisseur.obtenirLabel(config)
        };
      }
      return fournisseur;
    },

    /**
     * Vérifie si la configuration active possède les clés minimales pour démarrer l'enregistrement.
     * @param {Object} [config={}] - Configuration stockée
     * @returns {boolean} Vrai si prêt à enregistrer, faux si l'écran d'onboarding doit s'afficher
     */
    estConfigure(config = {}) {
      const provider = config.provider || "gemini";
      if (provider === "gemini") {
        return Boolean(config.geminiApiKey && config.geminiApiKey.trim().length > 0);
      }
      if (provider === "mistral") {
        // Isolation stricte : seule la clé Mistral dédiée valide la configuration
        return Boolean(config.mistralApiKey && config.mistralApiKey.trim().length > 0);
      }
      if (provider === "openai") {
        const llmOk = Boolean(config.llmApiKey && config.llmApiKey.trim().length > 0);
        const sttUrl = (config.sttBaseUrl || "https://api.openai.com").trim();
        const llmUrl = (config.llmBaseUrl || "https://api.openai.com").trim();
        const validStt = validerUrlEndpoint(sttUrl);
        const validLlm = validerUrlEndpoint(llmUrl);
        if (!validStt.valide || !validLlm.valide) {
          return false;
        }
        const memeOrigine = validStt.url.origin === validLlm.url.origin;
        if (!validStt.estLoopback && !memeOrigine) {
          return llmOk && Boolean(config.sttApiKey && config.sttApiKey.trim().length > 0);
        }
        return llmOk;
      }
      if (provider === "local") {
        const sttUrl = typeof config.localSttUrl === "string" ? config.localSttUrl.trim() : "";
        return Boolean(sttUrl && validerUrlEndpoint(sttUrl).valide);
      }
      return false;
    },

    /**
     * Exécute la transcription selon le fournisseur actif.
     * @param {Object} config - Configuration active
     * @param {string} audioBase64 - Audio encodé en Base64
     * @param {string} [mimeType='audio/webm'] - Type MIME de l'enregistrement
     * @param {string} [voiceMode='natural'] - Mode de voix
     * @returns {Promise<{success: boolean, text: string}>}
     */
    async transcrire(config, audioBase64, mimeType = "audio/webm", voiceMode = "natural", options = {}) {
      const providerId = (config && config.provider) || "gemini";
      const fournisseur = MVSProviders.obtenirFournisseur(providerId, config);
      return await fournisseur.transcrire(audioBase64, mimeType, voiceMode, config, options);
    },

    /**
     * Teste en direct la validité de la connexion au moteur configuré (depuis options ou setup).
     * @param {Object} config - Configuration à tester
     * @returns {Promise<{success: boolean, message: string}>}
     */
    async testerConnexion(config = {}) {
      const provider = config.provider || "gemini";

      try {
        if (provider === "mistral") {
          // Isolation stricte : clé Mistral dédiée uniquement et vérification REST (indépendante de realtime-latest)
          const apiKey = (config.mistralApiKey || "").trim();
          if (!apiKey) {
            return { success: false, message: "UNAUTHORIZED" };
          }
          const rep = await fetch("https://api.mistral.ai/v1/models", {
            method: "GET",
            headers: {
              "Authorization": `Bearer ${apiKey}`
            },
            signal: AbortSignal.timeout(10000)
          });
          if (!rep.ok) {
            if (rep.status === 401 || rep.status === 403) {
              return { success: false, message: "UNAUTHORIZED" };
            }
            if (rep.status === 429) {
              return { success: false, message: "RATE_LIMITED" };
            }
            return { success: false, message: `HTTP ${rep.status}` };
          }
          return { success: true, message: "OK" };
        }

        if (provider === "gemini") {
          const apiKey = (config.geminiApiKey || "").trim();
          if (!apiKey) {
            return { success: false, message: "UNAUTHORIZED" };
          }
          const url = "https://generativelanguage.googleapis.com/v1beta/models";
          const rep = await fetch(url, {
            headers: { "x-goog-api-key": apiKey },
            signal: AbortSignal.timeout(10000)
          });
          if (!rep.ok) {
            if (rep.status === 400 || rep.status === 401 || rep.status === 403) {
              return { success: false, message: "UNAUTHORIZED" };
            }
            if (rep.status === 429) {
              return { success: false, message: "RATE_LIMITED" };
            }
            return { success: false, message: `HTTP ${rep.status}` };
          }
          return { success: true, message: "OK" };
        }

        if (provider === "openai") {
          const llmApiKey = (config.llmApiKey || "").trim();
          if (!llmApiKey) {
            return { success: false, message: "UNAUTHORIZED" };
          }
          const llmUrl = config.llmBaseUrl || "https://api.openai.com";
          if (!validerUrlEndpoint(llmUrl).valide) {
            return { success: false, message: "INVALID_PAYLOAD" };
          }
          const res = await executerNettoyageLLM({
            texteBrut: "Euh bonjour, test de connexion.",
            voiceMode: "natural",
            llmUrl,
            llmApiKey,
            llmModel: config.llmModel || "gpt-4o-mini"
          });
          if (res) {
            return { success: true, message: "OK" };
          }
          return { success: false, message: "SERVICE_UNAVAILABLE" };
        }

        if (provider === "local") {
          const urlCible = (config.localSttUrl || "http://localhost:8000").trim();
          const validation = validerUrlEndpoint(urlCible);
          if (!validation.valide) {
            return { success: false, message: "INVALID_PAYLOAD" };
          }
          const headers = {};
          if (typeof config.localApiKey === "string" && config.localApiKey.trim()) {
            headers["Authorization"] = `Bearer ${config.localApiKey.trim()}`;
          }
          const endpointTest = `${validation.url.origin}/v1/models`;
          const rep = await fetch(endpointTest, {
            method: "GET",
            headers,
            signal: AbortSignal.timeout(5000)
          });
          if (!rep.ok) {
            if (rep.status === 401 || rep.status === 403) {
              return { success: false, message: "UNAUTHORIZED" };
            }
            return { success: false, message: `HTTP ${rep.status}` };
          }
          return { success: true, message: "OK" };
        }

        return { success: false, message: "UNKNOWN_PROVIDER" };
      } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
          return { success: false, message: "TIMEOUT" };
        }
        return { success: false, message: (err && err.message) || "NETWORK" };
      }
    },

    /**
     * Calcule le match pattern d'origine WebExtension requis pour le fournisseur sélectionné.
     * Note : Les match patterns WebExtension n'acceptent pas de numéro de port.
     * @param {string} [provider='gemini']
     * @param {Object} [config={}]
     * @returns {string} Pattern d'origine (ex: "https://generativelanguage.googleapis.com/*")
     */
    obtenirPatternOrigine(provider = "gemini", config = {}) {
      if (provider === "mistral") {
        return "https://api.mistral.ai/*";
      }
      if (provider === "gemini") {
        return "https://generativelanguage.googleapis.com/*";
      }
      if (provider === "openai") {
        const preset = config.openaiPreset || "openai";
        if (preset === "openai") return "https://api.openai.com/*";
        if (preset === "mistral") return "https://api.mistral.ai/*";
        const check = validerUrlEndpoint(config.llmBaseUrl || "https://api.openai.com");
        if (check.valide) {
          return `${check.url.protocol}//${check.url.hostname}/*`;
        }
        return "https://api.openai.com/*";
      }
      if (provider === "local") {
        const cible = (config.localSttUrl || config.localLlmUrl || "http://localhost:8000").trim();
        const check = validerUrlEndpoint(cible);
        if (check.valide) {
          return `${check.url.protocol}//${check.url.hostname}/*`;
        }
        return "http://localhost/*";
      }
      return "https://generativelanguage.googleapis.com/*";
    },

    /**
     * Calcule l'ensemble des match patterns d'origines WebExtension requis (STT + LLM).
     * @param {string} [provider='gemini']
     * @param {Object} [config={}]
     * @returns {string[]} Liste dédoublée de patterns d'origines
     */
    obtenirPatternsOrigines(provider = "gemini", config = {}) {
      const ensemble = new Set();
      if (provider === "gemini") {
        ensemble.add("https://generativelanguage.googleapis.com/*");
      } else if (provider === "mistral") {
        ensemble.add("https://api.mistral.ai/*");
      } else if (provider === "openai") {
        const preset = config.openaiPreset || "openai";
        if (preset === "openai") {
          ensemble.add("https://api.openai.com/*");
        } else if (preset === "mistral") {
          ensemble.add("https://api.mistral.ai/*");
        } else {
          const checkLlm = validerUrlEndpoint(config.llmBaseUrl || "https://api.openai.com");
          if (checkLlm.valide) {
            ensemble.add(`${checkLlm.url.protocol}//${checkLlm.url.hostname}/*`);
          }
          const checkStt = validerUrlEndpoint(config.sttBaseUrl || "https://api.openai.com");
          if (checkStt.valide) {
            ensemble.add(`${checkStt.url.protocol}//${checkStt.url.hostname}/*`);
          }
        }
      } else if (provider === "local") {
        const checkStt = validerUrlEndpoint(config.localSttUrl || "http://localhost:8000");
        if (checkStt.valide) {
          ensemble.add(`${checkStt.url.protocol}//${checkStt.url.hostname}/*`);
        } else {
          ensemble.add("http://localhost/*");
        }
        // N'exiger l'origine LLM locale que si un serveur LLM est explicitement configuré
        if (typeof config.localLlmUrl === "string" && config.localLlmUrl.trim().length > 0) {
          const checkLlm = validerUrlEndpoint(config.localLlmUrl.trim());
          if (checkLlm.valide) {
            ensemble.add(`${checkLlm.url.protocol}//${checkLlm.url.hostname}/*`);
          }
        }
      }
      return Array.from(ensemble);
    },

    /**
     * Concatène proprement deux segments de transcription avec gestion de l'espace séparatrice.
     * @param {string} base
     * @param {string} ajout
     * @returns {string}
     */
    assemblerSegmentsLive(base, ajout) {
      const b = (base || "").trim();
      const a = (ajout || "").trim();
      if (!b) return a;
      if (!a) return b;
      if (/^[,.;:!?]/.test(a)) {
        return `${b}${a}`;
      }
      return `${b} ${a}`;
    },

    /**
     * Fusionne un segment final retourné par l'API avec la base accumulée,
     * en gérant à la fois le mode cumulatif (où le serveur renvoie l'intégralité du tour)
     * et le mode incrémental (où le serveur renvoie uniquement le dernier bout).
     * @param {string} base
     * @param {string} segment
     * @returns {string}
     */
    fusionnerSegmentFinal(base, segment) {
      const b = (base || "").trim();
      const s = (segment || "").trim();
      if (!b) return s;
      if (!s) return b;
      // Si le segment reçu contient déjà la base (mode cumulatif), le segment remplace la base
      if (s.startsWith(b)) return s;
      // Écho exact déjà reçu
      if (b === s) return b;
      // Écho tardif d'une fin de phrase complète (frontière de mot + multi-mots ou ponctuation forte),
      // sans supprimer les redites orales légitimes d'un mot isolé ou d'un suffixe lexical
      if (b.endsWith(" " + s) && (/\s/.test(s) || /[.!?]$/.test(s))) return b;
      // Sinon concaténation incrémentale propre avec gestion de la ponctuation
      if (/^[,.;:!?]/.test(s)) {
        return `${b}${s}`;
      }
      return `${b} ${s}`;
    },

    normaliserModeleMistral: normaliserModeleMistral,
    MODELES_MISTRAL_VALIDES: MODELES_MISTRAL_VALIDES,
    normaliserModeleGemini: normaliserModeleGemini,
    normaliserVocabulaireGemini: normaliserVocabulaireGemini,
    normaliserSourceTextGemini: normaliserSourceTextGemini,
    estRefusConversationnelSansSource: estRefusConversationnelSansSource,
    MODELES_GEMINI_VALIDES: MODELES_GEMINI_VALIDES,
    MAX_TERMES_VOCABULAIRE_GEMINI: MAX_TERMES_VOCABULAIRE_GEMINI,
    MAX_OCTETS_SOURCE_TEXT_REST: MAX_OCTETS_SOURCE_TEXT_REST,
    MAX_OCTETS_SOURCE_TEXT_LIVE: MAX_OCTETS_SOURCE_TEXT_LIVE
  };

  // Exposition pour le background script, la popup et les tests unitaires Node.js
  globalThis.MVSProviders = MVSProviders;
})();
