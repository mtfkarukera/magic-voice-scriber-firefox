/**
 * Magic Voice Scriber — Logique Métier de l'Assistant de Configuration (Firefox MV3)
 * ═══════════════════════════════════════════════════════════════════════════════════
 *
 * Responsabilités :
 *   1. Guider l'utilisateur pas-à-pas à travers un stepper interactif accessible (5 étapes)
 *   2. Diagnostiquer l'accès microphone avec visualiseur 5 barres et transparence origine (F-06 Option B)
 *   3. Demander les permissions d'hôtes optionnelles (Localhost) et tester les APIs (Gemini, Mistral, Local)
 *   4. Offrir un bac à sable interactif sécurisé (fallback mimeType, garde d'étape, timeout stop)
 *   5. Enregistrer les préférences globales dans browser.storage.local
 *
 * Auteur : MTF Karukera
 */

"use strict";

const DEBUG = false;
const api = globalThis.browser || globalThis.messenger;

/**
 * Récupère une chaîne traduite depuis les dictionnaires i18n.
 * @param {string} cle - Clé de traduction
 * @param {string|string[]} [substitutions] - Valeurs de remplacement des placeholders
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
    /* Repli silencieux */
  }
  return "";
}

/**
 * Applique l'internationalisation sur tous les éléments déclaratifs du DOM.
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
 * Convertit un Blob audio en chaîne Base64 pure.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobVersBase64(blob) {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onloadend = () => {
      if (typeof lecteur.result === "string") {
        const base64 = lecteur.result.includes(",")
          ? lecteur.result.split(",")[1]
          : lecteur.result;
        resolve(base64);
      } else {
        reject(new Error("NO_AUDIO"));
      }
    };
    lecteur.onerror = () => reject(new Error("NO_AUDIO"));
    lecteur.readAsDataURL(blob);
  });
}

/**
 * Exécute une promesse avec un délai maximum borné (nettoyage systématique du timer).
 * @template T
 * @param {Promise<T>} promesse
 * @param {number} delaiMs
 * @returns {Promise<T>}
 */
function avecTimeout(promesse, delaiMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("TIMEOUT"));
    }, delaiMs);
    Promise.resolve(promesse).then(
      (valeur) => {
        clearTimeout(timer);
        resolve(valeur);
      },
      (erreur) => {
        clearTimeout(timer);
        reject(erreur);
      }
    );
  });
}

/**
 * Définit le niveau d'annonce ARIA d'un élément de statut (assertive/alert en erreur).
 * @param {HTMLElement|null} element
 * @param {boolean} estErreur
 */
function appliquerRoleStatut(element, estErreur) {
  if (!element) return;
  if (estErreur) {
    element.setAttribute("role", "alert");
    element.setAttribute("aria-live", "assertive");
  } else {
    element.setAttribute("role", "status");
    element.setAttribute("aria-live", "polite");
  }
}

/**
 * Choisit le meilleur type MIME supporté par MediaRecorder (inclut OGG Opus pour Firefox).
 * @returns {string}
 */
function choisirMimeTypeMediaRecorder() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidats = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg"
  ];
  for (const mime of candidats) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* Ignorer */
    }
  }
  return "";
}

/**
 * Calcule les patterns d'origines requis pour un fournisseur donné.
 * @param {object} config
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
 * Vérifie et demande si nécessaire les permissions réseau d'hôtes (notamment Localhost).
 * @param {object} config
 * @returns {Promise<boolean>}
 */
async function assurerPermissionsOrigines(config) {
  const origines = obtenirOriginesRequises(config);
  if (origines.length === 0) return true;
  if (!api || !api.permissions) return true;

  try {
    if (typeof api.permissions.contains === "function") {
      const dejaAccorde = await api.permissions.contains({ origins: origines });
      if (dejaAccorde) return true;
    }
    if (typeof api.permissions.request === "function") {
      const accorde = await api.permissions.request({ origins: origines });
      return Boolean(accorde);
    }
  } catch {
    return false;
  }
  return false;
}

document.addEventListener("DOMContentLoaded", async () => {
  appliquerI18n();

  // ═════════════════════════════════════════════════════════════════════════
  // 1. GESTION DU STEPPER (NAVIGATION PAS-À-PAS)
  // ═════════════════════════════════════════════════════════════════════════

  let etapeCourante = 1;
  const totalEtapes = 5;

  const panels = {
    1: document.getElementById("step-panel-1"),
    2: document.getElementById("step-panel-2"),
    3: document.getElementById("step-panel-3"),
    4: document.getElementById("step-panel-4"),
    5: document.getElementById("step-panel-5")
  };

  const stepIndicators = {
    1: document.getElementById("step-btn-1"),
    2: document.getElementById("step-btn-2"),
    3: document.getElementById("step-btn-3"),
    4: document.getElementById("step-btn-4"),
    5: document.getElementById("step-btn-5")
  };

  function afficherEtape(numero) {
    if (numero < 1 || numero > totalEtapes) return;

    if (etapeCourante === 1 && numero !== 1) {
      arreterTestMicro();
    }
    if (etapeCourante === 4 && numero !== 4 && typeof arreterEnregistrementDemo === "function") {
      arreterEnregistrementDemo(true);
    }

    etapeCourante = numero;

    Object.keys(panels).forEach((k) => {
      const n = parseInt(k, 10);
      if (panels[n]) {
        panels[n].classList.toggle("active", n === numero);
      }
    });

    Object.keys(stepIndicators).forEach((k) => {
      const n = parseInt(k, 10);
      const btn = stepIndicators[n];
      if (btn) {
        btn.classList.toggle("active", n === numero);
        btn.classList.toggle("completed", n < numero);
        if (n === numero) {
          btn.setAttribute("aria-current", "step");
        } else {
          btn.removeAttribute("aria-current");
        }
      }
    });

    const reduceMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });

    // Restauration du focus accessible sur le titre de l'étape active
    const panneauActif = panels[numero];
    if (panneauActif) {
      const titreEtape = panneauActif.querySelector("h2");
      if (titreEtape) {
        titreEtape.setAttribute("tabindex", "-1");
        titreEtape.focus({ preventScroll: true });
      }
    }
  }

  document.querySelectorAll(".mvs-btn-next").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cible = parseInt(btn.getAttribute("data-next"), 10);
      afficherEtape(cible);
    });
  });

  document.querySelectorAll(".mvs-btn-prev").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cible = parseInt(btn.getAttribute("data-prev"), 10);
      afficherEtape(cible);
    });
  });

  Object.keys(stepIndicators).forEach((k) => {
    const n = parseInt(k, 10);
    const btn = stepIndicators[n];
    if (btn) {
      btn.addEventListener("click", () => afficherEtape(n));
    }
  });

  window.addEventListener("pagehide", () => {
    arreterTestMicro();
    if (typeof arreterEnregistrementDemo === "function") {
      arreterEnregistrementDemo(true);
    }
  });

  // ═════════════════════════════════════════════════════════════════════════
  // 2. ÉTAPE 1 : DÉTECTION OS, RACCOURCIS & TEST MICROPHONE EN DIRECT
  // ═════════════════════════════════════════════════════════════════════════

  let platformOS = "unknown";
  const osIcon = document.getElementById("os-icon");
  const osNameLabel = document.getElementById("os-name-label");
  const osDetailText = document.getElementById("os-detail-text");
  const setupShortcutBadge = document.getElementById("setup-shortcut-badge");
  const setupShortcutAlt = document.getElementById("setup-shortcut-alt");

  try {
    if (api && api.runtime && typeof api.runtime.getPlatformInfo === "function") {
      const info = await api.runtime.getPlatformInfo();
      platformOS = info.os || "unknown";
    }
  } catch {
    if (navigator.userAgent.includes("Linux")) platformOS = "linux";
    else if (navigator.userAgent.includes("Mac")) platformOS = "mac";
    else if (navigator.userAgent.includes("Win")) platformOS = "win";
  }

  if (platformOS === "linux") {
    if (osIcon) osIcon.textContent = "🐧";
    if (osNameLabel) osNameLabel.textContent = t("osDetectedLinux") || "Linux system detected";
    if (osDetailText) osDetailText.textContent = t("osDetectedLinuxDetail") || "Ubuntu, Debian or Linux derivative";
  } else if (platformOS === "mac") {
    if (osIcon) osIcon.textContent = "🍏";
    if (osNameLabel) osNameLabel.textContent = t("osDetectedMac") || "macOS system detected";
    if (osDetailText) osDetailText.textContent = t("osDetectedMacDetail") || "Apple Silicon or Intel";
  } else if (platformOS === "win") {
    if (osIcon) osIcon.textContent = "🪟";
    if (osNameLabel) osNameLabel.textContent = t("osDetectedWin") || "Windows system detected";
    if (osDetailText) osDetailText.textContent = t("osDetectedWinDetail") || "Microsoft Windows 10/11";
  } else {
    if (osIcon) osIcon.textContent = "💻";
    if (osNameLabel) osNameLabel.textContent = t("osDetectedGeneric") || "System detected";
  }

  /**
   * Met à jour dynamiquement les badges d'aide clavier selon l'OS et shortcutKey.
   * @param {"KeyS"|"KeyD"} shortcutKey
   */
  function actualiserLibellesRaccourcis(shortcutKey) {
    const lettre = shortcutKey === "KeyD" ? "D" : "S";
    const autreLettre = lettre === "D" ? "S" : "D";
    const principal = platformOS === "mac"
      ? `⌃ + Shift + ${lettre}`
      : `Alt + Shift + ${lettre}`;
    const secondaire = platformOS === "mac"
      ? `⌃ + Shift + ${autreLettre}`
      : `Alt + Shift + ${autreLettre}`;

    if (setupShortcutBadge) setupShortcutBadge.textContent = principal;
    if (setupShortcutAlt) {
      setupShortcutAlt.textContent = t("shortcutDescMacAlt", [secondaire]) || `(${secondaire})`;
    }
  }

  let testAudioStream = null;
  let testAudioCtx = null;
  let testAudioAnalyser = null;
  let testAudioInterval = null;
  let testAudioMaxAmplitude = 0;
  let testAudioStartTime = 0;

  const btnTestMic = document.getElementById("btn-test-mic");
  const micStatusText = document.getElementById("mic-status-text");
  const waveformBars = document.querySelectorAll("#mic-visualizer .mvs-waveform-bar");

  function definirContenuBoutonMicro(btn, icone, texte) {
    if (!btn) return;
    const spanIcone = document.createElement("span");
    spanIcone.className = "mvs-btn-icon-symbol";
    spanIcone.setAttribute("aria-hidden", "true");
    spanIcone.textContent = icone;
    const spanTexte = document.createElement("span");
    spanTexte.textContent = texte;
    btn.replaceChildren(spanIcone, spanTexte);
  }

  /**
   * Affiche un état du test micro avec classes CSS sémantiques contrastées (zéro couleur inline).
   * @param {HTMLElement|null} element
   * @param {string} titre
   * @param {string} sousTitre
   * @param {"warning"|"success"|"error"|""} etat
   */
  function definirStatutMicro(element, titre, sousTitre, etat) {
    if (!element) return;
    appliquerRoleStatut(element, etat === "error");
    element.replaceChildren();
    if (titre) {
      const s = document.createElement("strong");
      s.className = etat ? `mvs-mic-status-title is-${etat}` : "mvs-mic-status-title";
      s.textContent = titre;
      element.appendChild(s);
    }
    if (sousTitre) {
      if (titre) element.appendChild(document.createElement("br"));
      const span = document.createElement("span");
      span.textContent = sousTitre;
      element.appendChild(span);
    }
  }

  function arreterTestMicro() {
    if (testAudioInterval) {
      clearInterval(testAudioInterval);
      testAudioInterval = null;
    }
    if (testAudioStream) {
      testAudioStream.getTracks().forEach((track) => track.stop());
      testAudioStream = null;
    }
    if (testAudioCtx && testAudioCtx.state !== "closed") {
      testAudioCtx.close().catch(() => {});
      testAudioCtx = null;
    }
    waveformBars.forEach((bar) => {
      bar.style.height = "6px";
    });
    if (btnTestMic) {
      definirContenuBoutonMicro(btnTestMic, "🎙️", t("btnTestMic") || "Test Microphone");
      btnTestMic.classList.remove("mvs-btn-secondary");
      btnTestMic.classList.add("mvs-btn-primary");
    }
  }

  let testDemarrageEnCours = false;
  async function demarrerTestMicro() {
    if (testDemarrageEnCours) return;
    if (testAudioStream) {
      arreterTestMicro();
      appliquerRoleStatut(micStatusText, false);
      if (micStatusText) micStatusText.textContent = t("micStatusIdle") || "Click Test Microphone to start.";
      return;
    }

    testDemarrageEnCours = true;
    appliquerRoleStatut(micStatusText, false);
    if (micStatusText) micStatusText.textContent = t("micStatusRequesting") || "Requesting microphone permission in Firefox…";
    testAudioMaxAmplitude = 0;
    testAudioStartTime = Date.now();

    try {
      testAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (etapeCourante !== 1) {
        arreterTestMicro();
        return;
      }

      const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
      testAudioCtx = new AudioCtxClass();
      if (testAudioCtx.state === "suspended") {
        await avecTimeout(testAudioCtx.resume(), 2000).catch(() => {});
      }
      if (etapeCourante !== 1 || !testAudioStream) {
        arreterTestMicro();
        return;
      }

      const sourceNode = testAudioCtx.createMediaStreamSource(testAudioStream);
      testAudioAnalyser = testAudioCtx.createAnalyser();
      testAudioAnalyser.fftSize = 64;
      sourceNode.connect(testAudioAnalyser);

      const freqData = new Uint8Array(testAudioAnalyser.frequencyBinCount);

      if (btnTestMic) {
        definirContenuBoutonMicro(btnTestMic, "⏹️", t("btnStopTestMic") || "Stop test");
        btnTestMic.classList.remove("mvs-btn-primary");
        btnTestMic.classList.add("mvs-btn-secondary");
      }
      if (micStatusText) micStatusText.textContent = t("micStatusListening") || "Speak into your microphone!";

      testAudioInterval = setInterval(() => {
        if (!testAudioAnalyser) return;
        testAudioAnalyser.getByteFrequencyData(freqData);

        let total = 0;
        for (let i = 0; i < freqData.length; i++) total += freqData[i];
        const moyenne = total / freqData.length;
        if (moyenne > testAudioMaxAmplitude) {
          testAudioMaxAmplitude = moyenne;
        }

        waveformBars.forEach((bar, idx) => {
          const val = freqData[idx * 2] || moyenne;
          const h = Math.max(6, Math.min(42, Math.round((val / 255) * 44)));
          bar.style.height = `${h}px`;
        });

        const ecoule = Date.now() - testAudioStartTime;
        if (ecoule > 1800) {
          if (testAudioMaxAmplitude < 1.5) {
            definirStatutMicro(
              micStatusText,
              t("micStatusLowTitle") || "Low audio level detected.",
              t("micStatusLowDesc") || "Make sure your microphone is not muted.",
              "warning"
            );
          } else {
            definirStatutMicro(
              micStatusText,
              t("micStatusOkTitle") || "Microphone working properly",
              t("micStatusOkDesc") || "Audio signal captured successfully in Firefox!",
              "success"
            );
          }
        }
      }, 70);
    } catch (err) {
      if (DEBUG) console.warn("[Setup] Erreur test micro :", err);
      definirStatutMicro(
        micStatusText,
        t("micStatusErrorTitle") || "Unable to access the microphone.",
        t("micStatusErrorDesc") || "Check permissions in the Firefox address bar.",
        "error"
      );
      arreterTestMicro();
    } finally {
      testDemarrageEnCours = false;
    }
  }

  if (btnTestMic) {
    btnTestMic.addEventListener("click", demarrerTestMicro);
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 3. ÉTAPE 2 : CONFIGURATION DU FOURNISSEUR & TEST DE CONNEXION API
  // ═════════════════════════════════════════════════════════════════════════

  const selectProvider = document.getElementById("setup-select-provider");
  const panelMistral = document.getElementById("setup-panel-mistral");
  const panelGemini = document.getElementById("setup-panel-gemini");
  const panelLocal = document.getElementById("setup-panel-local");

  const inputMistralKey = document.getElementById("setup-mistral-key");
  const selectMistralModel = document.getElementById("setup-mistral-model");
  const btnToggleMistralKey = document.getElementById("btn-toggle-setup-mistral-key");
  const inputGeminiKey = document.getElementById("setup-gemini-key");
  const btnToggleGeminiKey = document.getElementById("btn-toggle-setup-gemini-key");
  const inputLocalUrl = document.getElementById("setup-local-url");

  const switchCaretGem = document.getElementById("setup-caret-gem-enabled");
  const btnTestApi = document.getElementById("btn-test-api");
  const apiTestStatus = document.getElementById("api-test-status");

  function construireConfigActive() {
    const provider = selectProvider ? selectProvider.value : "gemini";
    const config = { provider };

    if (provider === "gemini") {
      config.geminiApiKey = inputGeminiKey ? inputGeminiKey.value.trim() : "";
      config.geminiModel = "gemini-transcribe-1";
    } else if (provider === "mistral") {
      config.mistralApiKey = inputMistralKey ? inputMistralKey.value.trim() : "";
      config.mistralModel = selectMistralModel
        ? (globalThis.MVSProviders ? globalThis.MVSProviders.normaliserModeleMistral(selectMistralModel.value) : selectMistralModel.value)
        : "voxtral-small-transcribe-3-0";
    } else if (provider === "local") {
      config.localSttUrl = inputLocalUrl ? inputLocalUrl.value.trim() || "http://localhost:8000" : "http://localhost:8000";
      config.localSttModel = "whisper-1";
    }
    return config;
  }

  if (btnToggleMistralKey && inputMistralKey) {
    btnToggleMistralKey.addEventListener("click", () => {
      const estMasque = inputMistralKey.type === "password";
      inputMistralKey.type = estMasque ? "text" : "password";
      btnToggleMistralKey.setAttribute("aria-pressed", estMasque ? "true" : "false");
    });
  }

  if (btnToggleGeminiKey && inputGeminiKey) {
    btnToggleGeminiKey.addEventListener("click", () => {
      const estMasque = inputGeminiKey.type === "password";
      inputGeminiKey.type = estMasque ? "text" : "password";
      btnToggleGeminiKey.setAttribute("aria-pressed", estMasque ? "true" : "false");
    });
  }

  function actualiserAffichageFournisseur() {
    const val = selectProvider ? selectProvider.value : "gemini";
    if (panelGemini) panelGemini.classList.toggle("mvs-hidden", val !== "gemini");
    if (panelMistral) panelMistral.classList.toggle("mvs-hidden", val !== "mistral");
    if (panelLocal) panelLocal.classList.toggle("mvs-hidden", val !== "local");

    if (apiTestStatus) {
      appliquerRoleStatut(apiTestStatus, false);
      apiTestStatus.textContent = "";
      apiTestStatus.className = "mvs-api-status";
    }
  }

  if (selectProvider) {
    selectProvider.addEventListener("change", actualiserAffichageFournisseur);
  }

  let shortcutKeyCharge = "KeyS";
  try {
    const configExistante = await api.storage.local.get([
      "provider",
      "mistralApiKey",
      "mistralModel",
      "geminiApiKey",
      "localSttUrl",
      "caretGemEnabled",
      "shortcutKey"
    ]);

    if (configExistante.provider && selectProvider) {
      selectProvider.value = configExistante.provider;
    }
    if (configExistante.mistralApiKey && inputMistralKey) {
      inputMistralKey.value = configExistante.mistralApiKey;
    }
    if (selectMistralModel) {
      const modeleNormalise = globalThis.MVSProviders
        ? globalThis.MVSProviders.normaliserModeleMistral(configExistante.mistralModel)
        : (configExistante.mistralModel || "voxtral-small-transcribe-3-0");
      selectMistralModel.value = modeleNormalise;
    }
    if (configExistante.geminiApiKey && inputGeminiKey) {
      inputGeminiKey.value = configExistante.geminiApiKey;
    }
    if (configExistante.localSttUrl && inputLocalUrl) {
      inputLocalUrl.value = configExistante.localSttUrl;
    }
    if (typeof configExistante.caretGemEnabled === "boolean" && switchCaretGem) {
      switchCaretGem.checked = configExistante.caretGemEnabled;
    }
    shortcutKeyCharge = configExistante.shortcutKey === "KeyD" ? "KeyD" : "KeyS";
    actualiserAffichageFournisseur();
  } catch (errStockage) {
    if (DEBUG) console.warn("[Setup] Impossible de lire le storage :", errStockage);
  }
  actualiserLibellesRaccourcis(shortcutKeyCharge);

  if (btnTestApi) {
    btnTestApi.addEventListener("click", async () => {
      const configTest = construireConfigActive();

      // Demande de permission optionnelle (indispensable pour Localhost)
      const permOk = await assurerPermissionsOrigines(configTest);
      if (!permOk) {
        appliquerRoleStatut(apiTestStatus, true);
        if (apiTestStatus) {
          apiTestStatus.textContent = t("errorPermissionRequired") || "Network permission required.";
          apiTestStatus.className = "mvs-api-status error";
        }
        return;
      }

      if (apiTestStatus) {
        appliquerRoleStatut(apiTestStatus, false);
        apiTestStatus.textContent = t("apiTestChecking") || "Checking connection…";
        apiTestStatus.className = "mvs-api-status";
      }

      try {
        let res;
        if (api && api.runtime && typeof api.runtime.sendMessage === "function") {
          res = await api.runtime.sendMessage({ action: "testProvider", config: configTest });
        } else if (globalThis.MVSProviders) {
          res = await globalThis.MVSProviders.testerConnexion(configTest);
        }

        if (res && res.success) {
          if (apiTestStatus) {
            appliquerRoleStatut(apiTestStatus, false);
            apiTestStatus.textContent = t("apiTestSuccess") || "Connection successful.";
            apiTestStatus.className = "mvs-api-status success";
          }
        } else {
          const detailBrut = (res && res.message) || "";
          let detail = detailBrut || (t("apiTestCheckKey") || "Please check your API key.");
          if (detailBrut === "UNAUTHORIZED") detail = t("errorUnauthorized") || detailBrut;
          else if (detailBrut === "PERMISSION_REQUIRED") detail = t("errorPermissionRequired") || detailBrut;
          else if (detailBrut === "TIMEOUT") detail = t("errorTimeout") || detailBrut;

          if (apiTestStatus) {
            appliquerRoleStatut(apiTestStatus, true);
            apiTestStatus.textContent = `${t("apiTestFailedPrefix") || "Connection failed:"} ${detail}`;
            apiTestStatus.className = "mvs-api-status error";
          }
        }
      } catch (errApi) {
        if (apiTestStatus) {
          appliquerRoleStatut(apiTestStatus, true);
          const base = t("apiTestNetworkError") || "Network error: unable to reach the service.";
          apiTestStatus.textContent = errApi && errApi.message ? `${base} (${errApi.message})` : base;
          apiTestStatus.className = "mvs-api-status error";
        }
      }
    });
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 4. ÉTAPE 4 : BAC À SABLE INTERACTIF (ESSAYEZ LA MAGIE EN DIRECT !)
  // ═════════════════════════════════════════════════════════════════════════

  let demoAudioStream = null;
  let demoAudioCtx = null;
  let demoAudioAnalyser = null;
  let demoAudioInterval = null;
  let demoMediaRecorder = null;
  let demoAudioChunks = [];
  let demoIsRecording = false;
  let demoSessionId = 0;

  const btnDemoRecord = document.getElementById("btn-demo-record");
  const demoStatusText = document.getElementById("demo-status-text");
  const demoResultBox = document.getElementById("demo-result-box");
  const demoResultContent = document.getElementById("demo-result-content");
  const demoWaveformBars = document.querySelectorAll("#demo-visualizer .mvs-waveform-bar");

  function arreterFluxDemo() {
    if (demoAudioInterval) {
      clearInterval(demoAudioInterval);
      demoAudioInterval = null;
    }
    if (demoAudioStream) {
      demoAudioStream.getTracks().forEach((track) => track.stop());
      demoAudioStream = null;
    }
    if (demoAudioCtx && demoAudioCtx.state !== "closed") {
      demoAudioCtx.close().catch(() => {});
      demoAudioCtx = null;
    }
    demoWaveformBars.forEach((bar) => {
      bar.style.height = "6px";
    });
  }

  function arreterEnregistrementDemo(annuler = false) {
    if (annuler) demoSessionId += 1;
    demoIsRecording = false;
    if (demoMediaRecorder && demoMediaRecorder.state !== "inactive") {
      try {
        demoMediaRecorder.stop();
      } catch {
        /* Ignorer */
      }
    }
    arreterFluxDemo();
    demoAudioChunks = [];

    if (btnDemoRecord) {
      btnDemoRecord.disabled = false;
      btnDemoRecord.classList.remove("mvs-btn-secondary");
      btnDemoRecord.classList.add("mvs-btn-primary");
      definirContenuBoutonMicro(btnDemoRecord, "🎙️", t("btnDemoRecord") || "Read sentence out loud");
    }

    if (annuler && demoStatusText) {
      appliquerRoleStatut(demoStatusText, false);
      demoStatusText.textContent = t("demoStatusIdle") || "Click Read sentence and speak out loud.";
    }
  }

  /**
   * Arrête MediaRecorder proprement avec un délai borné (2,5 s) pour éviter tout blocage.
   * @param {MediaRecorder} recorder
   * @returns {Promise<void>}
   */
  function arreterRecorderAvecTimeout(recorder) {
    return new Promise((resolve) => {
      if (!recorder || recorder.state !== "recording") {
        resolve();
        return;
      }
      let termine = false;
      const finir = () => {
        if (termine) return;
        termine = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finir, 2500);
      recorder.addEventListener("stop", finir, { once: true });
      try {
        recorder.stop();
      } catch {
        finir();
      }
    });
  }

  let demoDemarrageEnCours = false;
  async function demarrerEnregistrementDemo() {
    if (demoDemarrageEnCours) return;
    if (demoIsRecording) {
      const sessionIdActive = demoSessionId;
      appliquerRoleStatut(demoStatusText, false);
      if (demoStatusText) {
        demoStatusText.textContent = t("demoStatusProcessing") || "Semantic cleaning in progress…";
      }
      if (btnDemoRecord) {
        btnDemoRecord.disabled = true;
        definirContenuBoutonMicro(btnDemoRecord, "⏳", t("demoBtnProcessing") || "AI processing…");
      }

      demoIsRecording = false;
      if (demoAudioInterval) {
        clearInterval(demoAudioInterval);
        demoAudioInterval = null;
      }
      demoWaveformBars.forEach((bar) => {
        bar.style.height = "6px";
      });

      await arreterRecorderAvecTimeout(demoMediaRecorder);
      // Garde d'étape et de session après arrêt asynchrone
      if (etapeCourante !== 4 || sessionIdActive !== demoSessionId) return;
      await traiterAudioDemo(sessionIdActive);
      return;
    }

    demoDemarrageEnCours = true;
    const sessionIdActive = ++demoSessionId;
    if (demoResultBox) demoResultBox.classList.add("mvs-hidden");
    if (demoResultContent) demoResultContent.textContent = "";
    demoAudioChunks = [];

    try {
      demoAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (etapeCourante !== 4 || sessionIdActive !== demoSessionId) {
        arreterEnregistrementDemo(true);
        return;
      }

      const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
      demoAudioCtx = new AudioCtxClass();
      if (demoAudioCtx.state === "suspended") {
        await avecTimeout(demoAudioCtx.resume(), 2000).catch(() => {});
      }
      if (etapeCourante !== 4 || sessionIdActive !== demoSessionId || !demoAudioStream) {
        arreterEnregistrementDemo(true);
        return;
      }

      const sourceNode = demoAudioCtx.createMediaStreamSource(demoAudioStream);
      demoAudioAnalyser = demoAudioCtx.createAnalyser();
      demoAudioAnalyser.fftSize = 64;
      sourceNode.connect(demoAudioAnalyser);

      const freqData = new Uint8Array(demoAudioAnalyser.frequencyBinCount);

      demoAudioInterval = setInterval(() => {
        if (!demoAudioAnalyser) return;
        demoAudioAnalyser.getByteFrequencyData(freqData);
        let total = 0;
        for (let i = 0; i < freqData.length; i++) total += freqData[i];
        const moyenne = total / freqData.length;

        demoWaveformBars.forEach((bar, idx) => {
          const val = freqData[idx * 2] || moyenne;
          const h = Math.max(6, Math.min(42, Math.round((val / 255) * 44)));
          bar.style.height = `${h}px`;
        });
      }, 70);

      const mime = choisirMimeTypeMediaRecorder();
      demoMediaRecorder = mime
        ? new MediaRecorder(demoAudioStream, { mimeType: mime })
        : new MediaRecorder(demoAudioStream);

      demoMediaRecorder.onerror = (e) => {
        if (DEBUG) console.warn("[Setup] Erreur MediaRecorder démo :", e);
        arreterEnregistrementDemo(true);
      };
      demoMediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          demoAudioChunks.push(e.data);
        }
      };
      demoMediaRecorder.start(250);

      demoIsRecording = true;
      if (btnDemoRecord) {
        btnDemoRecord.classList.remove("mvs-btn-primary");
        btnDemoRecord.classList.add("mvs-btn-secondary");
        definirContenuBoutonMicro(btnDemoRecord, "⏹️", t("btnDemoStop") || "Stop and view result");
      }
      appliquerRoleStatut(demoStatusText, false);
      if (demoStatusText) {
        demoStatusText.textContent = t("demoStatusRecording") || "Recording… Read the sentence out loud.";
      }
    } catch (errDemoMic) {
      if (DEBUG) console.warn("[Setup] Erreur micro démo :", errDemoMic);
      arreterEnregistrementDemo(true);
      appliquerRoleStatut(demoStatusText, true);
      if (demoStatusText) {
        demoStatusText.textContent = t("demoErrMic") || "Unable to access the microphone. Check Step 1.";
      }
    } finally {
      demoDemarrageEnCours = false;
    }
  }

  async function traiterAudioDemo(sessionIdActive) {
    arreterFluxDemo();

    const mime = (demoMediaRecorder && demoMediaRecorder.mimeType) || "audio/webm";
    const blobFinal = new Blob(demoAudioChunks, { type: mime });
    demoAudioChunks = [];

    if (blobFinal.size < 200) {
      appliquerRoleStatut(demoStatusText, true);
      if (demoStatusText) {
        demoStatusText.textContent = t("demoErrTooShort") || "Not enough audio captured.";
      }
      if (btnDemoRecord) {
        btnDemoRecord.disabled = false;
        definirContenuBoutonMicro(btnDemoRecord, "🎙️", t("btnDemoRecord") || "Read sentence out loud");
        btnDemoRecord.classList.remove("mvs-btn-secondary");
        btnDemoRecord.classList.add("mvs-btn-primary");
      }
      return;
    }

    try {
      const configDemo = construireConfigActive();
      const permOk = await assurerPermissionsOrigines(configDemo);
      if (etapeCourante !== 4 || sessionIdActive !== demoSessionId) return;
      if (!permOk) {
        appliquerRoleStatut(demoStatusText, true);
        if (demoStatusText) {
          demoStatusText.textContent = t("errorPermissionRequired") || "Network permission required.";
        }
        return;
      }

      const base64Audio = await blobVersBase64(blobFinal);
      if (etapeCourante !== 4 || sessionIdActive !== demoSessionId) return;

      let resultat;
      if (globalThis.MVSProviders) {
        resultat = await globalThis.MVSProviders.transcrire(
          configDemo,
          base64Audio,
          blobFinal.type || "audio/webm",
          "natural"
        );
      }

      if (etapeCourante !== 4 || sessionIdActive !== demoSessionId) return;

      if (resultat && resultat.text && resultat.text.trim()) {
        if (demoResultContent) {
          demoResultContent.textContent = resultat.text.trim();
        }
        if (demoResultBox) {
          demoResultBox.classList.remove("mvs-hidden");
        }
        appliquerRoleStatut(demoStatusText, false);
        if (demoStatusText) {
          demoStatusText.textContent = t("demoStatusSuccess") || "Transcription succeeded.";
        }
      } else {
        appliquerRoleStatut(demoStatusText, false);
        if (demoStatusText) {
          demoStatusText.textContent = t("demoStatusEmpty") || "No text returned. Check your API key in Step 2.";
        }
      }
    } catch (errTranscription) {
      if (DEBUG) console.warn("[Setup] Erreur transcription démo :", errTranscription);
      if (etapeCourante === 4 && sessionIdActive === demoSessionId && demoStatusText) {
        appliquerRoleStatut(demoStatusText, true);
        const msg = errTranscription && errTranscription.message ? errTranscription.message : (t("errorNetwork") || "Network error");
        demoStatusText.textContent = `${t("demoStatusErrorPrefix") || "Transcription failed:"} ${msg}`;
      }
    } finally {
      demoAudioChunks = [];
      if (btnDemoRecord) {
        btnDemoRecord.disabled = false;
        definirContenuBoutonMicro(btnDemoRecord, "🎙️", t("btnDemoRecord") || "Read sentence out loud");
        btnDemoRecord.classList.remove("mvs-btn-secondary");
        btnDemoRecord.classList.add("mvs-btn-primary");
      }
    }
  }

  if (btnDemoRecord) {
    btnDemoRecord.addEventListener("click", demarrerEnregistrementDemo);
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 5. ÉTAPE 5 : FINALISATION & SAUVEGARDE GLOBALE
  // ═════════════════════════════════════════════════════════════════════════

  const btnFinish = document.getElementById("btn-finish-setup");
  if (btnFinish) {
    btnFinish.addEventListener("click", async () => {
      btnFinish.disabled = true;
      btnFinish.textContent = t("btnSaving") || "Saving…";

      const configSauvegarde = {
        ...construireConfigActive(),
        caretGemEnabled: switchCaretGem ? switchCaretGem.checked : false
      };

      try {
        await api.storage.local.set(configSauvegarde);
        btnFinish.textContent = t("statusSaved") || "Settings saved.";

        setTimeout(async () => {
          try {
            if (api && api.tabs && typeof api.tabs.getCurrent === "function") {
              const ongletActuel = await api.tabs.getCurrent();
              if (ongletActuel && ongletActuel.id) {
                await api.tabs.remove(ongletActuel.id);
                return;
              }
            }
          } catch {
            /* Repli */
          }
          window.close();
        }, 800);
      } catch (errSave) {
        btnFinish.disabled = false;
        btnFinish.textContent = t("btnSaveError") || "Error saving settings";
        if (DEBUG) console.error("[Setup] Erreur de sauvegarde :", errSave);
      }
    });
  }
});
