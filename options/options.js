/**
 * Magic Voice Scriber — Logique Métier de la Page de Paramètres (Options)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Responsabilités :
 *   1. Appliquer l'internationalisation native sur tous les nœuds déclaratifs (6 langues)
 *   2. Charger et sauvegarder les préférences dans browser.storage.local
 *   3. Gérer le Trio de Moteurs (Google Gemini par défaut, Mistral AI, Localhost STT)
 *   4. Gérer l'ergonomie web (Goutte vocale au repos, liste noire de domaines validés)
 *   5. Vérifier (fail-closed) et demander les permissions d'hôtes WebExtension
 *   6. Tester en direct la connexion au moteur sélectionné et relancer le wizard
 *
 * Auteur : MTF Karukera
 */

"use strict";

const DEBUG = false;
const api = globalThis.browser || globalThis.messenger;

/**
 * Récupère une chaîne traduite depuis _locales/<lang>/messages.json.
 * @param {string} cle - Identifiant de la clé i18n
 * @param {string|string[]} [substitutions] - Substitutions de placeholders
 * @returns {string}
 */
function t(cle, substitutions) {
  try {
    if (api && api.i18n && typeof api.i18n.getMessage === "function") {
      const msg = substitutions !== undefined
        ? api.i18n.getMessage(cle, substitutions)
        : api.i18n.getMessage(cle);
      if (msg) return msg;
    }
  } catch {
    /* Ignorer */
  }
  return "";
}

/**
 * Parcourt le DOM et applique les traductions sur tous les attributs data-i18n*.
 */
function appliquerI18n() {
  if (api && api.i18n && typeof api.i18n.getUILanguage === "function") {
    try {
      const uiLang = api.i18n.getUILanguage();
      if (uiLang) {
        document.documentElement.lang = uiLang.substring(0, 2);
      }
    } catch {
      /* Ignorer */
    }
  }

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const cle = el.getAttribute("data-i18n");
    const msg = t(cle);
    if (msg) el.textContent = msg;
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const cle = el.getAttribute("data-i18n-placeholder");
    const msg = t(cle);
    if (msg) el.setAttribute("placeholder", msg);
  });

  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const cle = el.getAttribute("data-i18n-title");
    const msg = t(cle);
    if (msg) el.setAttribute("title", msg);
  });

  document.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
    const cle = el.getAttribute("data-i18n-aria-label");
    const msg = t(cle);
    if (msg) el.setAttribute("aria-label", msg);
  });
}

/**
 * Valide strictement un nom de domaine (rejette ports, identifiants, doubles points et caractères invalides).
 * @param {string} brut
 * @returns {string|null} Domaine normalisé en minuscules ou null si invalide
 */
function normaliserEtValiderDomaine(brut) {
  if (typeof brut !== "string") return null;
  let nettoye = brut.trim().toLowerCase();
  if (!nettoye) return null;

  // Rejeter explicitement les identifiants intégrés ou espaces
  if (nettoye.includes("@") || /\s/.test(nettoye)) return null;

  // Retirer uniquement un schéma http(s):// et le chemin éventuel
  nettoye = nettoye.replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").trim();
  if (!nettoye || nettoye.includes(":") || nettoye.includes("..")) return null;
  if (nettoye.startsWith(".") || nettoye.endsWith(".")) return null;

  const labels = nettoye.split(".");
  if (labels.length < 2) return null;

  const regexLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  for (const label of labels) {
    if (!regexLabel.test(label)) return null;
  }

  const tld = labels[labels.length - 1];
  if (tld.length < 2 || /^\d+$/.test(tld)) return null;

  try {
    const url = new URL(`https://${nettoye}`);
    if (url.hostname !== nettoye || url.port || url.username || url.password) {
      return null;
    }
    return url.hostname;
  } catch {
    return null;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  appliquerI18n();

  // ── Références DOM ─────────────────────────────────────────────────────────
  const form = document.getElementById("form-options");
  const btnOpenSetup = document.getElementById("btn-open-setup");
  const selectProvider = document.getElementById("select-provider");
  const providerBadge = document.getElementById("provider-badge");
  const helpProvider = document.getElementById("help-provider");

  // Section 1A : Google Gemini (Par défaut)
  const sectionGemini = document.getElementById("section-gemini");
  const inputGeminiKey = document.getElementById("gemini-api-key");
  const btnToggleGeminiKey = document.getElementById("btn-toggle-gemini-key");
  const textareaGeminiVocab = document.getElementById("gemini-custom-vocabulary");
  const vocabCounter = document.getElementById("gemini-vocab-counter");
  const vocabWarning = document.getElementById("gemini-vocab-warning");

  // Section 1B : Mistral AI
  const sectionMistral = document.getElementById("section-mistral");
  const inputMistralKey = document.getElementById("mistral-api-key");
  const selectMistralModel = document.getElementById("mistral-model");
  const btnToggleMistralKey = document.getElementById("btn-toggle-mistral-key");

  // Section 1C : Modèle 100 % Local
  const sectionLocal = document.getElementById("section-local");
  const inputLocalSttUrl = document.getElementById("local-stt-url");
  const inputLocalSttModel = document.getElementById("local-stt-model");

  // Section 2 : Ergonomie Web & Exclusions
  const switchCaretGem = document.getElementById("caret-gem-enabled");
  const inputNewDomain = document.getElementById("input-new-domain");
  const btnAddDomain = document.getElementById("btn-add-domain");
  const sitesExclusContainer = document.getElementById("sites-exclus-container");
  const sitesExclusEmpty = document.getElementById("sites-exclus-empty");

  // Bannière Permission & Statut
  const permissionBanner = document.getElementById("permission-warning-banner");
  const permissionDomainCode = document.getElementById("permission-domain-code");
  const btnGrantPermission = document.getElementById("btn-grant-permission");
  const statusContainer = document.getElementById("status-container");
  const statusIcon = document.getElementById("status-icon");
  const statusText = document.getElementById("status-text");
  const btnTest = document.getElementById("btn-test");

  // ── Valeurs par défaut ─────────────────────────────────────────────────────
  const DEFAUTS = {
    provider: "gemini",
    geminiApiKey: "",
    geminiCustomVocabulary: [],
    mistralApiKey: "",
    mistralModel: "voxtral-small-transcribe-3-0",
    localSttUrl: "http://localhost:8000",
    localSttModel: "whisper-1",
    caretGemEnabled: false,
    sitesExclus: []
  };

  // Liste locale des domaines exclus
  let listeSitesExclus = [];

  /**
   * Met à jour le rendu visuel de la liste des domaines exclus (Zéro innerHTML)
   * et restaure le focus clavier après suppression d'un élément.
   * @param {number|null} [focusIndex] - Index cible du bouton de suppression à focaliser
   */
  function rendreSitesExclus(focusIndex = null) {
    if (!sitesExclusContainer) return;
    sitesExclusContainer.replaceChildren();

    if (listeSitesExclus.length === 0) {
      if (sitesExclusEmpty) sitesExclusEmpty.classList.remove("mvs-hidden");
      if (focusIndex !== null && inputNewDomain) {
        inputNewDomain.focus();
      }
      return;
    }

    if (sitesExclusEmpty) sitesExclusEmpty.classList.add("mvs-hidden");

    const boutonsSuppr = [];
    listeSitesExclus.forEach((domaine, index) => {
      const badge = document.createElement("span");
      badge.className = "mvs-tag-badge";

      const nomSpan = document.createElement("span");
      nomSpan.textContent = domaine;
      badge.appendChild(nomSpan);

      const btnSuppr = document.createElement("button");
      btnSuppr.type = "button";
      btnSuppr.className = "mvs-btn-remove-tag";
      const labelSuppr = t("btnRemoveDomain", [domaine]) || `Remove ${domaine}`;
      btnSuppr.setAttribute("aria-label", labelSuppr);
      btnSuppr.textContent = "×";
      btnSuppr.addEventListener("click", () => {
        listeSitesExclus.splice(index, 1);
        const cibleIndex = Math.min(index, listeSitesExclus.length - 1);
        rendreSitesExclus(listeSitesExclus.length > 0 ? cibleIndex : -1);
      });

      boutonsSuppr.push(btnSuppr);
      badge.appendChild(btnSuppr);
      sitesExclusContainer.appendChild(badge);
    });

    if (focusIndex !== null && focusIndex >= 0 && boutonsSuppr[focusIndex]) {
      boutonsSuppr[focusIndex].focus();
    }
  }

  /**
   * Ajoute un nom de domaine à la liste des sites exclus après validation stricte.
   */
  function ajouterDomaineExclu() {
    if (!inputNewDomain) return;
    const domaine = normaliserEtValiderDomaine(inputNewDomain.value);

    if (!domaine) {
      afficherStatut("error", t("domainInvalid") || "Invalid domain name.");
      return;
    }

    if (listeSitesExclus.includes(domaine)) {
      afficherStatut("error", t("domainAlreadyExcluded") || "Domain already excluded.");
      return;
    }

    listeSitesExclus.push(domaine);
    inputNewDomain.value = "";
    rendreSitesExclus();
  }

  if (btnAddDomain) {
    btnAddDomain.addEventListener("click", ajouterDomaineExclu);
  }
  if (inputNewDomain) {
    inputNewDomain.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        ajouterDomaineExclu();
      }
    });
  }

  // ── Relance de l'Assistant de Configuration ──────────────────────────────
  if (btnOpenSetup) {
    btnOpenSetup.addEventListener("click", async () => {
      try {
        const urlSetup = api.runtime.getURL("setup/setup.html");
        await api.tabs.create({ url: urlSetup });
      } catch (err) {
        if (DEBUG) console.error("[MagicVoiceScriber] Erreur ouverture setup :", err);
      }
    });
  }

  /**
   * Affiche un message dans la bannière de statut avec niveau d'annonce ARIA adapté.
   * @param {'loading'|'success'|'error'} type
   * @param {string} message
   */
  function afficherStatut(type, message) {
    if (!statusContainer || !statusIcon || !statusText) return;
    statusContainer.className = `mvs-status-banner mvs-status-${type}`;
    statusContainer.classList.remove("mvs-hidden");

    if (type === "error") {
      statusContainer.setAttribute("role", "alert");
      statusContainer.setAttribute("aria-live", "assertive");
      statusIcon.textContent = "⚠";
    } else {
      statusContainer.setAttribute("role", "status");
      statusContainer.setAttribute("aria-live", "polite");
      statusIcon.textContent = type === "loading" ? "⏳" : "✓";
    }

    statusText.textContent = message;
  }

  /**
   * Compte les termes uniques non vides saisis avant troncature à 1 000.
   * @param {string} texte
   * @returns {number}
   */
  function compterTermesUniquesVocabulaire(texte) {
    if (typeof texte !== "string" || !texte.trim()) return 0;
    const vus = new Set();
    for (const element of texte.split(/[\r\n,;]+/)) {
      const terme = element.trim();
      if (terme) vus.add(terme.toLowerCase());
    }
    return vus.size;
  }

  /**
   * Met à jour le compteur et l'alerte de plafond du vocabulaire personnalisé Gemini.
   */
  function actualiserCompteurVocabulaire() {
    if (!textareaGeminiVocab || !vocabCounter) return;
    const max = (globalThis.MVSProviders && globalThis.MVSProviders.MAX_TERMES_VOCABULAIRE_GEMINI) || 1000;
    const nbUniques = compterTermesUniquesVocabulaire(textareaGeminiVocab.value);
    const depassement = nbUniques > max;

    vocabCounter.textContent = `${nbUniques} / ${max}`;
    vocabCounter.classList.toggle("is-limit", depassement);
    if (vocabWarning) {
      vocabWarning.classList.toggle("mvs-hidden", !depassement);
    }
  }

  /**
   * Calcule la liste des patterns d'origines requis pour le fournisseur actif.
   * @param {typeof DEFAUTS} config
   * @returns {string[]}
   */
  function obtenirOriginesRequises(config) {
    if (!globalThis.MVSProviders) return [];
    if (typeof globalThis.MVSProviders.obtenirPatternsOrigines === "function") {
      const liste = globalThis.MVSProviders.obtenirPatternsOrigines(config.provider, config);
      if (Array.isArray(liste) && liste.length > 0) return liste;
    }
    if (typeof globalThis.MVSProviders.obtenirPatternOrigine === "function") {
      const unique = globalThis.MVSProviders.obtenirPatternOrigine(config.provider, config);
      if (unique) return [unique];
    }
    return [];
  }

  /**
   * Collecte la configuration actuelle saisie dans le formulaire.
   * @returns {typeof DEFAUTS}
   */
  function lireConfigFormulaire() {
    return {
      provider: selectProvider ? selectProvider.value : "gemini",
      geminiApiKey: inputGeminiKey ? inputGeminiKey.value.trim() : "",
      geminiCustomVocabulary: globalThis.MVSProviders && typeof globalThis.MVSProviders.normaliserVocabulaireGemini === "function"
        ? globalThis.MVSProviders.normaliserVocabulaireGemini(textareaGeminiVocab ? textareaGeminiVocab.value : "")
        : [],
      mistralApiKey: inputMistralKey ? inputMistralKey.value.trim() : "",
      mistralModel: selectMistralModel
        ? (globalThis.MVSProviders ? globalThis.MVSProviders.normaliserModeleMistral(selectMistralModel.value) : selectMistralModel.value)
        : "voxtral-small-transcribe-3-0",
      localSttUrl: inputLocalSttUrl ? inputLocalSttUrl.value.trim() || "http://localhost:8000" : "http://localhost:8000",
      localSttModel: inputLocalSttModel ? inputLocalSttModel.value.trim() || "whisper-1" : "whisper-1",
      caretGemEnabled: Boolean(switchCaretGem && switchCaretGem.checked),
      sitesExclus: [...listeSitesExclus]
    };
  }

  /**
   * Met à jour les panneaux visibles selon le fournisseur sélectionné.
   */
  function actualiserVisibiliteFournisseur() {
    if (!selectProvider) return;
    const provider = selectProvider.value;

    if (sectionGemini) sectionGemini.classList.add("mvs-hidden");
    if (sectionMistral) sectionMistral.classList.add("mvs-hidden");
    if (sectionLocal) sectionLocal.classList.add("mvs-hidden");

    if (provider === "gemini") {
      if (sectionGemini) sectionGemini.classList.remove("mvs-hidden");
      if (providerBadge) providerBadge.textContent = t("badgeDefault") || "Default";
      if (helpProvider) helpProvider.textContent = t("helpProviderGemini") || "";
    } else if (provider === "mistral") {
      if (sectionMistral) sectionMistral.classList.remove("mvs-hidden");
      if (providerBadge) providerBadge.textContent = t("badgeMistral") || "Mistral AI (Voxtral 3)";
      if (helpProvider) helpProvider.textContent = t("helpProviderMistral") || "";
    } else if (provider === "local") {
      if (sectionLocal) sectionLocal.classList.remove("mvs-hidden");
      if (providerBadge) providerBadge.textContent = t("badgeLocal") || "Localhost (Whisper)";
      if (helpProvider) helpProvider.textContent = t("helpProviderLocal") || "";
    }

    verifierPermissionOrigine();
  }

  /**
   * Vérifie en mode fail-closed si les permissions réseau d'hôtes sont accordées.
   * @returns {Promise<boolean>}
   */
  async function verifierPermissionOrigine() {
    const config = lireConfigFormulaire();
    const origines = obtenirOriginesRequises(config);

    if (origines.length === 0) {
      if (permissionBanner) permissionBanner.classList.add("mvs-hidden");
      return true;
    }

    if (!api || !api.permissions || typeof api.permissions.contains !== "function") {
      if (permissionDomainCode) permissionDomainCode.textContent = origines.join(", ");
      if (permissionBanner) permissionBanner.classList.remove("mvs-hidden");
      return false;
    }

    try {
      const accorde = await api.permissions.contains({ origins: origines });
      if (!accorde) {
        if (permissionDomainCode) permissionDomainCode.textContent = origines.join(", ");
        if (permissionBanner) permissionBanner.classList.remove("mvs-hidden");
        return false;
      }
      if (permissionBanner) permissionBanner.classList.add("mvs-hidden");
      return true;
    } catch {
      // Fail-closed : en cas d'erreur de vérification, afficher la bannière
      if (permissionDomainCode) permissionDomainCode.textContent = origines.join(", ");
      if (permissionBanner) permissionBanner.classList.remove("mvs-hidden");
      return false;
    }
  }

  /**
   * Demande explicitement les permissions d'origines requises.
   * @param {string[]} origines
   * @returns {Promise<boolean>}
   */
  async function demanderPermissionsOrigines(origines) {
    if (!origines || origines.length === 0) return true;
    if (!api || !api.permissions || typeof api.permissions.request !== "function") {
      return false;
    }
    try {
      const accorde = await api.permissions.request({ origins: origines });
      await verifierPermissionOrigine();
      return Boolean(accorde);
    } catch {
      await verifierPermissionOrigine();
      return false;
    }
  }

  /**
   * Configure un bouton Afficher / Masquer pour un champ de clé API avec état aria-pressed.
   * @param {HTMLButtonElement} bouton
   * @param {HTMLInputElement} champ
   */
  function lierBoutonVisibiliteCle(bouton, champ) {
    if (!bouton || !champ) return;
    bouton.setAttribute("aria-pressed", champ.type === "text" ? "true" : "false");
    bouton.addEventListener("click", () => {
      const afficher = champ.type === "password";
      champ.type = afficher ? "text" : "password";
      bouton.setAttribute("aria-pressed", afficher ? "true" : "false");
    });
  }

  lierBoutonVisibiliteCle(btnToggleMistralKey, inputMistralKey);
  lierBoutonVisibiliteCle(btnToggleGeminiKey, inputGeminiKey);

  // ── Chargement initial depuis browser.storage.local ────────────────────────
  try {
    const stocke = await api.storage.local.get(Object.keys(DEFAUTS));
    const cfg = { ...DEFAUTS, ...stocke };

    if (selectProvider) selectProvider.value = cfg.provider;
    if (inputGeminiKey) inputGeminiKey.value = cfg.geminiApiKey || "";
    if (textareaGeminiVocab) {
      textareaGeminiVocab.value = Array.isArray(cfg.geminiCustomVocabulary)
        ? cfg.geminiCustomVocabulary.join("\n")
        : "";
      actualiserCompteurVocabulaire();
    }
    if (inputMistralKey) inputMistralKey.value = cfg.mistralApiKey || "";
    if (selectMistralModel) {
      const modeleNormalise = globalThis.MVSProviders
        ? globalThis.MVSProviders.normaliserModeleMistral(cfg.mistralModel)
        : (cfg.mistralModel || "voxtral-small-transcribe-3-0");
      selectMistralModel.value = modeleNormalise;
    }

    if (inputLocalSttUrl) inputLocalSttUrl.value = cfg.localSttUrl || "http://localhost:8000";
    if (inputLocalSttModel) inputLocalSttModel.value = cfg.localSttModel || "whisper-1";

    if (switchCaretGem) {
      switchCaretGem.checked = Boolean(cfg.caretGemEnabled);
    }
    listeSitesExclus = Array.isArray(cfg.sitesExclus) ? [...cfg.sitesExclus] : [];
    rendreSitesExclus();
  } catch (err) {
    if (DEBUG) console.warn("[MagicVoiceScriber] Erreur lecture options :", err);
  }

  actualiserVisibiliteFournisseur();

  // ── Événements de Changement de Fournisseur ─────────────────────────────────
  if (selectProvider) {
    selectProvider.addEventListener("change", actualiserVisibiliteFournisseur);
  }
  if (inputLocalSttUrl) {
    inputLocalSttUrl.addEventListener("input", verifierPermissionOrigine);
  }
  if (textareaGeminiVocab) {
    textareaGeminiVocab.addEventListener("input", actualiserCompteurVocabulaire);
  }

  // ── Autorisation Réseau 1-Clic ─────────────────────────────────────────────
  if (btnGrantPermission) {
    btnGrantPermission.addEventListener("click", async () => {
      const config = lireConfigFormulaire();
      const origines = obtenirOriginesRequises(config);
      const accorde = await demanderPermissionsOrigines(origines);
      if (!accorde) {
        afficherStatut("error", t("errorPermissionRequired") || "Network permission required.");
      }
    });
  }

  // ── Test de Connexion en Direct ────────────────────────────────────────────
  if (btnTest) {
    btnTest.addEventListener("click", async () => {
      const config = lireConfigFormulaire();
      const origines = obtenirOriginesRequises(config);

      const accorde = await demanderPermissionsOrigines(origines);
      if (!accorde) {
        afficherStatut("error", t("errorPermissionRequired") || "Network permission required.");
        return;
      }

      afficherStatut("loading", t("statusTesting") || "Testing connection…");

      try {
        const res = await api.runtime.sendMessage({
          action: "testProvider",
          config
        });

        if (res && res.success) {
          afficherStatut("success", t("statusTestSuccess") || "Engine connection successful.");
        } else {
          const code = (res && res.message) || "SERVICE_UNAVAILABLE";
          let detail = code;
          if (code === "UNAUTHORIZED") detail = t("errorUnauthorized") || code;
          else if (code === "PERMISSION_REQUIRED") detail = t("errorPermissionRequired") || code;
          else if (code === "TIMEOUT") detail = t("errorTimeout") || code;
          afficherStatut("error", `${t("statusTestFailed") || "Connection test failed:"} ${detail}`);
        }
      } catch {
        afficherStatut("error", `${t("statusTestFailed") || "Connection test failed:"} ${t("errorNetwork") || "Network error"}`);
      }
    });
  }

  // ── Sauvegarde des Paramètres ──────────────────────────────────────────────
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const config = lireConfigFormulaire();
      const origines = obtenirOriginesRequises(config);

      const accorde = await demanderPermissionsOrigines(origines);
      if (!accorde) {
        // Ne jamais afficher statusSaved lorsque la permission réseau requise est refusée
        afficherStatut("error", t("errorPermissionRequired") || "Network permission required.");
        return;
      }

      try {
        await api.storage.local.set(config);
        if (textareaGeminiVocab) {
          textareaGeminiVocab.value = config.geminiCustomVocabulary.join("\n");
          actualiserCompteurVocabulaire();
        }
        afficherStatut("success", t("statusSaved") || "Settings saved successfully.");
      } catch {
        afficherStatut("error", t("errorServiceUnavailable") || "Error saving settings.");
      }
    });
  }
});
