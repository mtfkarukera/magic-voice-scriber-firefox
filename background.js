/**
 * Magic Voice Scriber — Script d'Arrière-Plan (Event Page Manifest V3)
 * ════════════════════════════════════════════════════════════════════
 *
 * Point d'entrée privilégié 100 % WebExtension Pure pour Mozilla Firefox 128+ ESR.
 *
 * Responsabilités :
 *   1. Router les messages entre les pages de contenu, le mini-popup et les pages d'options/setup
 *   2. Gérer le raccourci clavier global (commands) et l'injection dynamique du widget web universel
 *   3. Arbitrer le verrou logique de session audio multi-onglets (la capture physique du microphone
 *      et l'animation d'ondes s'exécutent in-situ dans content-injected.js pour l'invite native Gecko)
 *   4. Exécuter les appels API REST vers les fournisseurs IA (Gemini, Mistral Voxtral 3, OpenAI, Local)
 *   5. Conserver temporairement le dernier audio en RAM (lié à son tabId) uniquement en cas d'erreur
 *      pour permettre « Réessayer », puis le purger dès succès, annulation ou fermeture d'onglet
 *   6. Cloisonner strictement l'IPC interne, valider les domaines/URLs (anti-SSRF) et isoler les clés d'API
 *
 * Auteur : MTF Karukera
 */

"use strict";

const DEBUG = false;
const api = globalThis.browser || globalThis.messenger;

// ═══════════════════════════════════════════════════════════════════════════
// 1. CONFIGURATION PAR DÉFAUT (storage.local)
// ═══════════════════════════════════════════════════════════════════════════

const CONFIG_DEFAUT = {
  // Fournisseur actif par défaut : Google Gemini (Mode SMART)
  provider: "gemini",

  // 1. Paramètres Google Gemini (Par défaut & Recommandé)
  geminiApiKey: "",
  geminiModel: "gemini-transcribe-1",
  geminiCustomVocabulary: [],

  // 2. Paramètres Mistral AI (Voxtral 3 — Haute fidélité)
  mistralApiKey: "",
  mistralModel: "voxtral-small-transcribe-3-0",

  // 3. Paramètres Modèle 100 % Local (Whisper local sur :8000 en 1 passe ; LLM optionnel)
  localSttUrl: "http://localhost:8000",
  localSttModel: "whisper-1",
  localApiKey: "",
  localLlmPreset: "ollama",
  localLlmUrl: "",
  localLlmModel: "llama3.2",

  // 4. Préférences du Sélecteur de Mode de Voix (pour OpenAI/Tiers et Local)
  voiceModePolicy: "remember", // "remember" | "default"
  defaultVoiceMode: "natural", // "natural" | "pro" | "bullets"
  lastVoiceMode: "natural",    // "natural" | "pro" | "bullets"

  // 5. Ergonomie Web Universelle (Firefox MV3)
  caretGemEnabled: false,      // Furtive par défaut : la Goutte vocale n'apparaît que sur raccourci
  sitesExclus: [],             // Domaines sur lesquels la capsule est désactivée
  shortcutKey: "KeyS"          // "KeyS" (Alt+Shift+S) ou "KeyD" (Alt+Shift+D)
};

const MODES_VOIX_VALIDES = new Set(["natural", "pro", "bullets"]);

const CODES_ERREURS_CONNUS = new Set([
  "NO_AUDIO",
  "EMPTY_RECORDING",
  "SESSION_LOST",
  "MIC_DENIED",
  "MIC_PREF_REQUIRED",
  "UNAUTHORIZED",
  "RATE_LIMITED",
  "TIMEOUT",
  "NETWORK",
  "SERVICE_UNAVAILABLE",
  "INVALID_PAYLOAD",
  "PERMISSION_REQUIRED",
  "INSERT_FAILED",
  "BUSY",
  "SELECTION_TOO_LONG"
]);

/**
 * Charge la configuration complète depuis browser.storage.local en fusionnant avec CONFIG_DEFAUT.
 * @returns {Promise<typeof CONFIG_DEFAUT>}
 */
async function chargerConfiguration() {
  try {
    const stocke = await api.storage.local.get(Object.keys(CONFIG_DEFAUT));
    return { ...CONFIG_DEFAUT, ...stocke };
  } catch {
    return { ...CONFIG_DEFAUT };
  }
}

/**
 * Détermine le mode de voix initial à activer lors de l'ouverture de la capsule.
 * @param {typeof CONFIG_DEFAUT} config
 * @returns {string} 'natural', 'pro' ou 'bullets'
 */
function determinerModeVoixActif(config) {
  if (config.voiceModePolicy === "default") {
    return MODES_VOIX_VALIDES.has(config.defaultVoiceMode) ? config.defaultVoiceMode : "natural";
  }
  return MODES_VOIX_VALIDES.has(config.lastVoiceMode) ? config.lastVoiceMode : "natural";
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. INJECTION DYNAMIQUE DU WIDGET & RACCOURCIS (Firefox MV3)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Envoie l'action "toggleVoicePill" à l'onglet web actif, avec injection
 * dynamique si le content script n'est pas encore présent dans la page.
 * @param {number} tabId - Identifiant de l'onglet actif
 */
async function envoyerToggleVoicePill(tabId) {
  if (!tabId) return;
  try {
    await api.tabs.sendMessage(tabId, { action: "toggleVoicePill" });
  } catch {
    try {
      await api.scripting.executeScript({
        target: { tabId },
        files: ["content/content-injected.js"]
      });
      await new Promise((resolve) => setTimeout(resolve, 80));
      await api.tabs.sendMessage(tabId, { action: "toggleVoicePill" });
    } catch (errSecours) {
      if (DEBUG) console.error("[MagicVoiceScriber] Échec injection content :", errSecours);
    }
  }
}

// ── Clic sur le bouton de l'extension dans la barre d'outils (fallback sans popup) ──
if (api && api.action && api.action.onClicked) {
  api.action.onClicked.addListener((tab) => {
    if (tab && tab.id) {
      envoyerToggleVoicePill(tab.id);
    }
  });
}

// ── Raccourci clavier global (Alt+Maj+S) ─────────────────────────────────────
if (api && api.commands && api.commands.onCommand) {
  api.commands.onCommand.addListener(async (commande) => {
    if (commande !== "toggle-voice-dictation" && commande !== "_execute_action") {
      return;
    }
    try {
      const onglets = await api.tabs.query({ active: true, currentWindow: true });
      if (onglets && onglets[0] && onglets[0].id) {
        await envoyerToggleVoicePill(onglets[0].id);
      }
    } catch (err) {
      if (DEBUG) console.warn("[MagicVoiceScriber] Erreur raccourci clavier :", err);
    }
  });
}

/**
 * Détecte si l'environnement d'exécution est macOS (pour préserver MacCtrl+Shift+*).
 * @returns {boolean}
 */
function estPlateformeMac() {
  return (
    typeof navigator !== "undefined" &&
    ((typeof navigator.platform === "string" && navigator.platform.toUpperCase().includes("MAC")) ||
      (typeof navigator.userAgent === "string" && navigator.userAgent.includes("Mac")))
  );
}

/**
 * Vérifie strictement que l'expéditeur est une page interne de l'extension
 * (popup.html, options.html, setup.html — ces deux dernières possèdent un expediteur.tab).
 * @param {Object} expediteur
 * @returns {boolean}
 */
function estPageInterne(expediteur) {
  if (!api || !api.runtime || !api.runtime.id) return false;
  if (!expediteur || expediteur.id !== api.runtime.id) return false;
  if (typeof expediteur.url !== "string" || typeof api.runtime.getURL !== "function") return false;
  const baseExtension = api.runtime.getURL("");
  return Boolean(baseExtension) && expediteur.url.startsWith(baseExtension);
}

/**
 * Valide et normalise un nom de domaine destiné à sitesExclus.
 * Rejette schémas, ports (:port), identifiants (user:pass@), chemins, espaces et doubles points (a..b).
 * @param {unknown} valeur
 * @returns {string} Domaine normalisé en minuscules, ou "" si invalide
 */
function normaliserDomaineValide(valeur) {
  if (typeof valeur !== "string") return "";
  const brut = valeur.trim().toLowerCase();
  if (!brut || brut.length > 253) return "";
  if (/[:/@\\?#\s]/.test(brut) || brut.includes("..")) return "";
  if (brut.startsWith(".") || brut.endsWith(".")) return "";
  if (brut === "localhost") return "localhost";
  const labels = brut.split(".");
  if (labels.length < 2) return "";
  const regexLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  for (const label of labels) {
    if (!regexLabel.test(label)) return "";
  }
  return brut;
}

/**
 * Vérifie si toutes les permissions d'origines requises sont accordées (fail-closed en cas d'erreur).
 * @param {string[]} origins
 * @returns {Promise<boolean>}
 */
async function verifierPermissionsOrigines(origins) {
  if (!Array.isArray(origins) || origins.length === 0) return false;
  if (!api || !api.permissions || typeof api.permissions.contains !== "function") {
    return false;
  }
  try {
    return Boolean(await api.permissions.contains({ origins }));
  } catch {
    return false;
  }
}

// ── Menu contextuel clic-droit sur l'icône de l'extension ───────────────────
async function initialiserMenuContextuel() {
  if (!api || !api.menus) return;
  try {
    if (typeof api.menus.removeAll === "function") {
      await api.menus.removeAll();
    } else if (typeof api.menus.remove === "function") {
      await api.menus.remove("open-options-action").catch(() => {});
    }
  } catch {
    /* Ignorer si aucun menu existant */
  }

  let titreMenu = "Magic Voice Scriber — Options";
  try {
    if (api.i18n && api.i18n.getMessage) {
      titreMenu = api.i18n.getMessage("menuOptionsTitle") || titreMenu;
    }
  } catch {
    /* Ignorer */
  }

  try {
    await api.menus.create({
      id: "open-options-action",
      title: titreMenu,
      contexts: ["action"]
    });
  } catch (err) {
    if (DEBUG) console.warn("[MagicVoiceScriber] Note menus.create :", err);
  }
}

if (api && api.menus) {
  initialiserMenuContextuel();
  api.menus.onClicked.addListener((info) => {
    if (info.menuItemId === "open-options-action") {
      api.runtime.openOptionsPage().catch(() => {});
    }
  });
}

// ── Libération de la session et purge audio si l'onglet actif est fermé ─────
if (api && api.tabs && api.tabs.onRemoved) {
  api.tabs.onRemoved.addListener((tabId) => {
    if (sessionAudio.active && sessionAudio.tabId === tabId) {
      if (DEBUG) console.log("[MagicVoiceScriber] Onglet fermé, libération du verrou :", tabId);
      libererSessionAudio(tabId);
    }
    purgerSauvegardeAudio(tabId);
  });
}

// ── Ouverture automatique du Wizard d'onboarding au premier démarrage ───────
if (api && api.runtime && api.runtime.onInstalled) {
  api.runtime.onInstalled.addListener(async (details) => {
    if (details && details.reason === "install") {
      try {
        const urlSetup = api.runtime.getURL("setup/setup.html");
        await api.tabs.create({ url: urlSetup });
      } catch (err) {
        if (DEBUG) console.warn("[MagicVoiceScriber] Note onInstalled setup tab :", err);
      }
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. VERROU LOGIQUE DE SESSION MULTI-ONGLETS & SAUVEGARDE TEMPORAIRE ERREUR
// ═══════════════════════════════════════════════════════════════════════════

let demarrageSessionEnCours = false;
let compteurSessionId = 0;

// Audio conservé en RAM uniquement après échec pour permettre « Réessayer » sur le même onglet
let sessionSauvegardeAudio = {
  tabId: null,
  audioBase64: null,
  dernierMimeType: "audio/webm",
  dernierVoiceMode: "natural",
  sourceText: ""
};

// Verrou logique léger (la capture physique micro vit dans content-injected.js)
let sessionAudio = {
  active: false,
  etat: "IDLE", // "IDLE" | "RECORDING" | "THINKING"
  tabId: null,
  sessionId: 0,
  demarrageAt: 0
};

/**
 * Purge l'audio sauvegardé en RAM (pour tous les onglets ou uniquement pour tabIdOptionnel).
 * @param {number|null} [tabIdOptionnel=null]
 */
function purgerSauvegardeAudio(tabIdOptionnel = null) {
  if (tabIdOptionnel !== null && sessionSauvegardeAudio.tabId !== tabIdOptionnel) {
    return;
  }
  sessionSauvegardeAudio.tabId = null;
  sessionSauvegardeAudio.audioBase64 = null;
  sessionSauvegardeAudio.dernierMimeType = "audio/webm";
  sessionSauvegardeAudio.dernierVoiceMode = "natural";
  sessionSauvegardeAudio.sourceText = "";
}

/**
 * Libère le verrou logique de session audio (restreint au propriétaire si tabIdOptionnel est fourni).
 * @param {number|null} [tabIdOptionnel=null]
 */
function libererSessionAudio(tabIdOptionnel = null) {
  if (tabIdOptionnel !== null && sessionAudio.tabId !== tabIdOptionnel) {
    return;
  }
  sessionAudio.tabId = null;
  sessionAudio.active = false;
  sessionAudio.etat = "IDLE";
  sessionAudio.sessionId = 0;
  sessionAudio.demarrageAt = 0;
}

/**
 * Vérifie si un verrou actif appartient à un onglet encore existant, et le libère sinon.
 * @param {number|null} tabIdDemande
 * @returns {Promise<boolean>} true si un autre onglet valide détient encore le verrou
 */
async function verrouDetenuParAutreOngletValide(tabIdDemande) {
  if (!sessionAudio.active || sessionAudio.tabId === null) {
    return false;
  }
  if (tabIdDemande !== null && sessionAudio.tabId === tabIdDemande) {
    return false;
  }
  try {
    if (api && api.tabs && typeof api.tabs.get === "function") {
      await api.tabs.get(sessionAudio.tabId);
      return true;
    }
  } catch {
    // Onglet propriétaire disparu sans onRemoved : libérer le verrou orphelin
    libererSessionAudio();
    purgerSauvegardeAudio();
    return false;
  }
  return true;
}

/**
 * Acquiert le verrou logique de dictée pour l'onglet web actif avant l'appel getUserMedia in-situ.
 * @param {number|null} tabId
 * @returns {Promise<Object>}
 */
async function demarrerSessionAudio(tabId) {
  if (demarrageSessionEnCours) {
    return { success: false, error: "BUSY" };
  }
  demarrageSessionEnCours = true;

  try {
    if (await verrouDetenuParAutreOngletValide(tabId)) {
      return { success: false, error: "BUSY" };
    }

    const config = await chargerConfiguration();
    if (!globalThis.MVSProviders.estConfigure(config)) {
      return {
        success: false,
        error: "NOT_CONFIGURED",
        provider: config.provider
      };
    }

    const originesRequises = globalThis.MVSProviders.obtenirPatternsOrigines(config.provider, config);
    const permissionOk = await verifierPermissionsOrigines(originesRequises);
    if (!permissionOk) {
      return {
        success: false,
        error: "PERMISSION_REQUIRED",
        provider: config.provider
      };
    }

    compteurSessionId += 1;
    sessionAudio.tabId = tabId;
    sessionAudio.active = true;
    sessionAudio.etat = "RECORDING";
    sessionAudio.sessionId = compteurSessionId;
    sessionAudio.demarrageAt = Date.now();

    return {
      success: true,
      state: "RECORDING",
      sessionId: sessionAudio.sessionId,
      provider: config.provider,
      geminiModel: globalThis.MVSProviders.normaliserModeleGemini(config.geminiModel, "gemini-transcribe-1")
    };
  } finally {
    demarrageSessionEnCours = false;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. GESTIONNAIRE DE MESSAGES INTERNES (Widget Flottant, Popup & Options)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Traite les messages internes de manière asynchrone et sécurisée.
 * @param {Object} message - Requête reçue
 * @param {Object} expediteur - Métadonnées de l'expéditeur
 * @returns {Promise<Object>} Réponse structurée
 */
async function traiterMessage(message, expediteur) {
  if (!message || typeof message.action !== "string") {
    return { success: false, error: "INVALID_PAYLOAD" };
  }

  // Validation stricte de l'expéditeur : seuls nos propres scripts internes sont autorisés (fail-closed)
  if (!api || !api.runtime || !api.runtime.id || !expediteur || expediteur.id !== api.runtime.id) {
    return { success: false, error: "UNAUTHORIZED" };
  }

  const tabIdExpediteur = expediteur.tab && typeof expediteur.tab.id === "number" ? expediteur.tab.id : null;
  const depuisPageInterne = estPageInterne(expediteur);

  // Contrôle de session multi-onglets : empêcher une autre page d'interférer avec une dictée en cours
  if (
    sessionAudio.active &&
    sessionAudio.tabId !== null &&
    tabIdExpediteur !== null &&
    sessionAudio.tabId !== tabIdExpediteur
  ) {
    if (message.action === "startAudioSession") {
      if (await verrouDetenuParAutreOngletValide(tabIdExpediteur)) {
        return { success: false, error: "BUSY" };
      }
    }
    if (
      message.action === "cancelAudioSession" ||
      message.action === "keepAliveAudioSession" ||
      message.action === "transcribeAudio" ||
      message.action === "retryLastTranscription" ||
      message.action === "clearAudioBackup"
    ) {
      return { success: false, error: "UNAUTHORIZED" };
    }
  }

  // ── Action 1 : Récupérer l'état et la configuration pour la capsule et le popup ──
  if (message.action === "getConfig") {
    const config = await chargerConfiguration();
    const fournisseur = globalThis.MVSProviders.obtenirFournisseur(config.provider, config);
    const estConfigure = globalThis.MVSProviders.estConfigure(config);
    const requiredOrigins = globalThis.MVSProviders.obtenirPatternsOrigines(config.provider, config);
    const requiredOrigin = requiredOrigins[0] || globalThis.MVSProviders.obtenirPatternOrigine(config.provider, config);
    const activeVoiceMode = determinerModeVoixActif(config);
    const hasPermission = await verifierPermissionsOrigines(requiredOrigins);

    return {
      success: true,
      provider: config.provider,
      geminiModel: globalThis.MVSProviders.normaliserModeleGemini(config.geminiModel, "gemini-transcribe-1"),
      providerLabel: fournisseur.label,
      providerNom: fournisseur.nomComplet,
      isConfigured: estConfigure,
      hasPermission,
      requiredOrigin,
      requiredOrigins,
      activeVoiceMode,
      voiceModePolicy: config.voiceModePolicy,
      caretGemEnabled: Boolean(config.caretGemEnabled),
      sitesExclus: Array.isArray(config.sitesExclus) ? config.sitesExclus : [],
      shortcutKey: config.shortcutKey || "KeyS"
    };
  }

  // ── Action 2 : Sauvegarder le changement de mode de voix (pages internes uniquement) ──
  if (message.action === "saveVoiceMode") {
    if (!depuisPageInterne) {
      return { success: false, error: "UNAUTHORIZED" };
    }
    const mode = message.voiceMode;
    if (!MODES_VOIX_VALIDES.has(mode)) {
      return { success: false, error: "INVALID_PAYLOAD" };
    }
    try {
      await api.storage.local.set({ lastVoiceMode: mode });
      return { success: true, voiceMode: mode };
    } catch {
      return { success: false, error: "SERVICE_UNAVAILABLE" };
    }
  }

  // ── Action 3 : Acquérir le verrou logique avant getUserMedia in-situ ───────
  if (message.action === "startAudioSession") {
    let idCible = tabIdExpediteur;
    if (idCible === null) {
      try {
        const onglets = await api.tabs.query({ active: true, currentWindow: true });
        if (onglets && onglets[0] && typeof onglets[0].id === "number") {
          idCible = onglets[0].id;
        }
      } catch {
        /* Ignorer */
      }
    }
    return await demarrerSessionAudio(idCible);
  }

  // ── Action 3bis : Maintien de l'Event Page MV3 en vie pendant la dictée ─────
  if (message.action === "keepAliveAudioSession") {
    return {
      success: true,
      active: Boolean(sessionAudio.active),
      state: sessionAudio.etat
    };
  }

  // ── Action 4 : Annuler la session logique et purger l'audio temporaire ─────
  if (message.action === "cancelAudioSession") {
    libererSessionAudio(tabIdExpediteur);
    purgerSauvegardeAudio(tabIdExpediteur);
    return { success: true };
  }

  // ── Action 4bis : Purger explicitement l'audio temporaire sauvegardé en RAM ─
  if (message.action === "clearAudioBackup") {
    purgerSauvegardeAudio(tabIdExpediteur);
    return { success: true };
  }

  // ── Action 5 : Réessayer la transcription (uniquement depuis le tabId propriétaire) ──
  if (message.action === "retryLastTranscription") {
    if (
      !sessionSauvegardeAudio.audioBase64 ||
      sessionSauvegardeAudio.tabId === null ||
      sessionSauvegardeAudio.tabId !== tabIdExpediteur
    ) {
      return { success: false, error: "NO_AUDIO" };
    }

    const config = await chargerConfiguration();
    const originesRequises = globalThis.MVSProviders.obtenirPatternsOrigines(config.provider, config);
    if (!(await verifierPermissionsOrigines(originesRequises))) {
      return { success: false, error: "PERMISSION_REQUIRED" };
    }

    const voiceMode = MODES_VOIX_VALIDES.has(message.voiceMode)
      ? message.voiceMode
      : sessionSauvegardeAudio.dernierVoiceMode || determinerModeVoixActif(config);

    try {
      const optionsRetry =
        config.provider === "gemini" && sessionSauvegardeAudio.sourceText
          ? { sourceText: sessionSauvegardeAudio.sourceText }
          : {};
      const res = await globalThis.MVSProviders.transcrire(
        config,
        sessionSauvegardeAudio.audioBase64,
        sessionSauvegardeAudio.dernierMimeType || "audio/webm",
        voiceMode,
        optionsRetry
      );
      purgerSauvegardeAudio(tabIdExpediteur);
      return {
        success: true,
        text: res && typeof res.text === "string" ? res.text : "",
        provider: config.provider
      };
    } catch (err) {
      const code = err && err.message ? err.message : "SERVICE_UNAVAILABLE";
      return {
        success: false,
        error: CODES_ERREURS_CONNUS.has(code) ? code : "SERVICE_UNAVAILABLE"
      };
    } finally {
      libererSessionAudio(tabIdExpediteur);
    }
  }

  // ── Action 6 : Transcrire un payload Base64 envoyé par content-injected.js ─
  if (message.action === "transcribeAudio") {
    if (typeof message.audioBase64 !== "string" || !message.audioBase64.trim()) {
      libererSessionAudio(tabIdExpediteur);
      return { success: false, error: "NO_AUDIO" };
    }

    const config = await chargerConfiguration();
    const voiceMode = MODES_VOIX_VALIDES.has(message.voiceMode)
      ? message.voiceMode
      : determinerModeVoixActif(config);
    const mimeType = typeof message.mimeType === "string" ? message.mimeType : "audio/webm";
    let sourceTextValide = "";
    if (config.provider === "gemini" && typeof message.sourceText === "string" && message.sourceText.trim().length > 0) {
      const normSource = globalThis.MVSProviders.normaliserSourceTextGemini(
        message.sourceText,
        globalThis.MVSProviders.MAX_OCTETS_SOURCE_TEXT_REST
      );
      if (normSource.tropLong) {
        libererSessionAudio(tabIdExpediteur);
        return { success: false, error: "SELECTION_TOO_LONG" };
      }
      sourceTextValide = normSource.texte;
    }

    try {
      const originesRequises = globalThis.MVSProviders.obtenirPatternsOrigines(config.provider, config);
      if (!(await verifierPermissionsOrigines(originesRequises))) {
        return { success: false, error: "PERMISSION_REQUIRED" };
      }

      const optionsTranscrire = sourceTextValide ? { sourceText: sourceTextValide } : {};
      const resultat = await globalThis.MVSProviders.transcrire(
        config,
        message.audioBase64,
        mimeType,
        voiceMode,
        optionsTranscrire
      );
      // Succès (y compris silence HTTP 200 avec text === "") : purge immédiate de l'audio en RAM
      purgerSauvegardeAudio(tabIdExpediteur);
      return {
        success: true,
        text: resultat && typeof resultat.text === "string" ? resultat.text : "",
        provider: config.provider
      };
    } catch (erreur) {
      // Sauvegarde temporaire en RAM (liée au tabId) uniquement en cas d'échec pour « Réessayer »
      sessionSauvegardeAudio.tabId = tabIdExpediteur;
      sessionSauvegardeAudio.audioBase64 = message.audioBase64;
      sessionSauvegardeAudio.dernierMimeType = mimeType;
      sessionSauvegardeAudio.dernierVoiceMode = voiceMode;
      sessionSauvegardeAudio.sourceText = sourceTextValide;

      const code = erreur && erreur.message ? erreur.message : "SERVICE_UNAVAILABLE";
      return {
        success: false,
        error: CODES_ERREURS_CONNUS.has(code) ? code : "SERVICE_UNAVAILABLE"
      };
    } finally {
      // Toujours libérer le verrou logique pour éviter tout blocage BUSY sur les autres onglets
      libererSessionAudio(tabIdExpediteur);
    }
  }

  // ── Action 7 : Tester la connexion à un fournisseur (options/ et setup/ uniquement) ──
  if (message.action === "testProvider") {
    const urlOptions = (api.runtime && typeof api.runtime.getURL === "function") ? api.runtime.getURL("options/") : "";
    const urlSetup = (api.runtime && typeof api.runtime.getURL === "function") ? api.runtime.getURL("setup/") : "";
    const expediteurValide = depuisPageInterne &&
      ((urlOptions && expediteur.url.startsWith(urlOptions)) ||
       (urlSetup && expediteur.url.startsWith(urlSetup)));

    if (!expediteurValide) {
      return { success: false, error: "UNAUTHORIZED", message: "UNAUTHORIZED" };
    }
    if (!message.config || typeof message.config !== "object") {
      return { success: false, error: "INVALID_PAYLOAD", message: "INVALID_PAYLOAD" };
    }
    return await globalThis.MVSProviders.testerConnexion(message.config);
  }

  // ── Action 8 : Basculer l'affichage de la pilule vocale (pages internes uniquement) ─
  if (message.action === "toggleVoicePill") {
    if (!depuisPageInterne) {
      return { success: false, error: "UNAUTHORIZED" };
    }
    try {
      const onglets = await api.tabs.query({ active: true, currentWindow: true });
      if (onglets && onglets[0] && onglets[0].id) {
        await envoyerToggleVoicePill(onglets[0].id);
        return { success: true };
      }
      return { success: false, error: "NO_ACTIVE_TAB" };
    } catch {
      return { success: false, error: "SERVICE_UNAVAILABLE" };
    }
  }

  // ── Action 9 : Mettre à jour les réglages ergonomiques Web (pages internes uniquement) ─
  if (message.action === "updateWebConfig") {
    if (!depuisPageInterne) {
      return { success: false, error: "UNAUTHORIZED" };
    }
    const modifications = {};
    if (typeof message.caretGemEnabled === "boolean") {
      modifications.caretGemEnabled = message.caretGemEnabled;
    }
    if (Array.isArray(message.sitesExclus)) {
      const sitesValides = new Set();
      for (const item of message.sitesExclus) {
        const domaine = normaliserDomaineValide(item);
        if (!domaine) {
          return { success: false, error: "INVALID_PAYLOAD" };
        }
        sitesValides.add(domaine);
      }
      modifications.sitesExclus = Array.from(sitesValides);
    }
    if (message.shortcutKey === "KeyS" || message.shortcutKey === "KeyD") {
      modifications.shortcutKey = message.shortcutKey;
      if (api.commands && typeof api.commands.update === "function") {
        // Préserver MacCtrl+Shift+* sur macOS
        const nouveauRaccourci = estPlateformeMac()
          ? (message.shortcutKey === "KeyD" ? "MacCtrl+Shift+D" : "MacCtrl+Shift+S")
          : (message.shortcutKey === "KeyD" ? "Alt+Shift+D" : "Alt+Shift+S");
        api.commands.update({
          name: "toggle-voice-dictation",
          shortcut: nouveauRaccourci
        }).catch(() => {});
      }
    }
    if (Object.keys(modifications).length === 0) {
      return { success: false, error: "INVALID_PAYLOAD" };
    }
    try {
      await api.storage.local.set(modifications);
      return { success: true, ...modifications };
    } catch {
      return { success: false, error: "SERVICE_UNAVAILABLE" };
    }
  }

  // ── Action 10 : Basculer l'exclusion du domaine actuel (pages internes uniquement) ──
  if (message.action === "toggleDomainExclusion") {
    if (!depuisPageInterne) {
      return { success: false, error: "UNAUTHORIZED" };
    }
    const domain = normaliserDomaineValide(message.domain);
    if (!domain) {
      return { success: false, error: "INVALID_PAYLOAD" };
    }
    try {
      const config = await chargerConfiguration();
      const setExclus = new Set(Array.isArray(config.sitesExclus) ? config.sitesExclus : []);

      let doitExclure;
      if (typeof message.enabled === "boolean") {
        doitExclure = !message.enabled;
      } else if (typeof message.isExcluded === "boolean") {
        doitExclure = message.isExcluded;
      } else {
        const estActuellementExclu = setExclus.has(domain);
        doitExclure = !estActuellementExclu;
      }

      if (doitExclure) {
        setExclus.add(domain);
      } else {
        // Comparaison exacte uniquement : réactiver a.com ne supprime jamais sub.a.com
        setExclus.delete(domain);
      }
      const nouveauxExclus = Array.from(setExclus);
      await api.storage.local.set({ sitesExclus: nouveauxExclus });
      return { success: true, sitesExclus: nouveauxExclus, isExcluded: doitExclure };
    } catch {
      return { success: false, error: "SERVICE_UNAVAILABLE" };
    }
  }

  // ── Action 11 : Ouvrir la page des paramètres (libère uniquement si propriétaire + succès) ──
  if (message.action === "openOptions") {
    try {
      await api.runtime.openOptionsPage();
      if (sessionAudio.active && sessionAudio.tabId === tabIdExpediteur) {
        libererSessionAudio(tabIdExpediteur);
      }
      purgerSauvegardeAudio(tabIdExpediteur);
      return { success: true };
    } catch {
      return { success: false, error: "SERVICE_UNAVAILABLE" };
    }
  }

  // ── Action 12 : Ouvrir l'assistant de configuration & diagnostic ───────────
  if (message.action === "openSetup") {
    try {
      const urlSetup = api.runtime.getURL("setup/setup.html");
      await api.tabs.create({ url: urlSetup });
      if (sessionAudio.active && sessionAudio.tabId === tabIdExpediteur) {
        libererSessionAudio(tabIdExpediteur);
      }
      purgerSauvegardeAudio(tabIdExpediteur);
      return { success: true };
    } catch {
      return { success: false, error: "SERVICE_UNAVAILABLE" };
    }
  }

  return { success: false, error: "INVALID_PAYLOAD" };
}

// Écouteur synchrone WebExtension MV3 (Règle 13 : retourne true de manière synchrone)
if (api && api.runtime && api.runtime.onMessage) {
  api.runtime.onMessage.addListener((message, expediteur, sendResponse) => {
    traiterMessage(message, expediteur)
      .then((reponse) => {
        sendResponse(reponse);
      })
      .catch((err) => {
        sendResponse({
          success: false,
          error: (err && CODES_ERREURS_CONNUS.has(err.message)) ? err.message : "SERVICE_UNAVAILABLE"
        });
      });
    return true;
  });
}
