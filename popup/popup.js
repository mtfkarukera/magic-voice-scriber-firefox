/**
 * Magic Voice Scriber — Logique Métier du Mini-Popup Popover (Firefox MV3)
 * ═════════════════════════════════════════════════════════════════════════
 *
 * Responsabilités :
 *   1. Détecter l'onglet actif et le domaine courant (liste noire sitesExclus)
 *   2. Basculer le mode furtif de la Goutte Vocale (caretGemEnabled)
 *   3. Sélectionner le raccourci clavier (Alt+Shift+S/D ou ⌃+Shift+S/D sur macOS)
 *   4. Lancer instantanément la dictée ou ouvrir l'assistant / options
 *   5. Annuler visuellement tout changement optimiste en cas d'échec IPC (rollback)
 *
 * Auteur : MTF Karukera
 */

"use strict";

const DEBUG = false;
const api = globalThis.browser || globalThis.messenger;

/**
 * Récupère une chaîne traduite depuis les dictionnaires i18n.
 * @param {string} cle - Clé de message
 * @returns {string}
 */
function t(cle) {
  try {
    if (api && api.i18n && typeof api.i18n.getMessage === "function") {
      const msg = api.i18n.getMessage(cle);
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
 * Initialisation principale du mini-popup.
 */
document.addEventListener("DOMContentLoaded", async () => {
  appliquerI18n();

  // Éléments du DOM
  const switchSite = document.getElementById("switch-site-enabled");
  const switchCaretGem = document.getElementById("switch-caret-gem");
  const domainNameEl = document.getElementById("popup-domain-name");
  const btnShortcutS = document.getElementById("btn-shortcut-s");
  const btnShortcutD = document.getElementById("btn-shortcut-d");
  const labelShortcutS = document.getElementById("label-shortcut-s");
  const labelShortcutD = document.getElementById("label-shortcut-d");
  const btnQuickDictate = document.getElementById("btn-quick-dictate");
  const btnOpenSetup = document.getElementById("btn-open-setup");
  const btnOpenOptions = document.getElementById("btn-open-options");

  // Version dynamique depuis le manifest (sans flash v1.0.0 codé en dur)
  const versionEl = document.querySelector(".mvs-popup-version");
  if (versionEl && api && api.runtime && typeof api.runtime.getManifest === "function") {
    try {
      const manifest = api.runtime.getManifest();
      if (manifest && manifest.version) {
        versionEl.textContent = `v${manifest.version}`;
      }
    } catch {
      /* Ignorer */
    }
  }

  // Détection macOS cohérente avec manifest.json (MacCtrl+Shift+S)
  const estMac = /Mac/i.test(navigator.userAgent || navigator.platform || "");
  if (labelShortcutS) labelShortcutS.textContent = estMac ? "⌃ + Shift + S" : "Alt + Shift + S";
  if (labelShortcutD) labelShortcutD.textContent = estMac ? "⌃ + Shift + D" : "Alt + Shift + D";

  let domaineActif = "";

  // 1. Détection de l'onglet et du domaine actif
  try {
    const onglets = await api.tabs.query({ active: true, currentWindow: true });
    if (onglets && onglets[0] && onglets[0].url) {
      try {
        const u = new URL(onglets[0].url);
        if (u.protocol === "http:" || u.protocol === "https:") {
          domaineActif = u.hostname.toLowerCase();
        }
      } catch {
        domaineActif = "";
      }
    }
  } catch (err) {
    if (DEBUG) console.warn("[MagicVoiceScriber] Note tabs.query :", err);
  }

  if (domainNameEl) {
    if (domaineActif) {
      domainNameEl.textContent = domaineActif;
    } else {
      domainNameEl.textContent = t("popupDomainSystem") || "System / unsupported page";
      if (switchSite) switchSite.disabled = true;
    }
  }

  // 2. Chargement de la configuration existante
  let config = {};
  try {
    const reponseConfig = await api.runtime.sendMessage({ action: "getConfig" });
    if (reponseConfig && reponseConfig.success) {
      config = reponseConfig;
    }
  } catch (err) {
    if (DEBUG) console.warn("[MagicVoiceScriber] Erreur getConfig :", err);
  }

  // État du site actuel dans la liste noire (avec prise en compte des sous-domaines)
  const sitesExclus = Array.isArray(config.sitesExclus) ? config.sitesExclus : [];
  const estExclu = domaineActif
    ? sitesExclus.some((ex) => domaineActif === ex || domaineActif.endsWith("." + ex))
    : false;
  if (switchSite && domaineActif) {
    switchSite.checked = !estExclu;
  }

  // État de la Goutte Vocale
  if (switchCaretGem) {
    switchCaretGem.checked = Boolean(config.caretGemEnabled);
  }

  /**
   * Met à jour visuellement le sélecteur segmenté de raccourci clavier.
   * @param {"KeyS"|"KeyD"} code
   */
  function appliquerEtatRaccourci(code) {
    const touche = code === "KeyD" ? "KeyD" : "KeyS";
    if (btnShortcutS && btnShortcutD) {
      btnShortcutD.classList.toggle("active", touche === "KeyD");
      btnShortcutD.setAttribute("aria-pressed", touche === "KeyD" ? "true" : "false");
      btnShortcutS.classList.toggle("active", touche === "KeyS");
      btnShortcutS.setAttribute("aria-pressed", touche === "KeyS" ? "true" : "false");
    }
  }

  // État initial du raccourci clavier sélectionné
  let raccourciActif = config.shortcutKey === "KeyD" ? "KeyD" : "KeyS";
  appliquerEtatRaccourci(raccourciActif);

  // 3. Gestionnaire du toggle Activation sur le site courant (avec rollback IPC)
  if (switchSite && domaineActif) {
    switchSite.addEventListener("change", async () => {
      const nouvelEtat = switchSite.checked;
      const ancienEtat = !nouvelEtat;
      try {
        const res = await api.runtime.sendMessage({
          action: "toggleDomainExclusion",
          domain: domaineActif,
          enabled: nouvelEtat
        });
        if (!res || res.success === false) {
          switchSite.checked = ancienEtat;
        }
      } catch (err) {
        switchSite.checked = ancienEtat;
        if (DEBUG) console.error("[MagicVoiceScriber] Erreur toggleDomainExclusion :", err);
      }
    });
  }

  // 4. Gestionnaire du toggle Goutte Vocale au repos (avec rollback IPC)
  if (switchCaretGem) {
    switchCaretGem.addEventListener("change", async () => {
      const nouvelEtat = switchCaretGem.checked;
      const ancienEtat = !nouvelEtat;
      try {
        const res = await api.runtime.sendMessage({
          action: "updateWebConfig",
          caretGemEnabled: nouvelEtat
        });
        if (!res || res.success === false) {
          switchCaretGem.checked = ancienEtat;
        }
      } catch (err) {
        switchCaretGem.checked = ancienEtat;
        if (DEBUG) console.error("[MagicVoiceScriber] Erreur updateWebConfig caretGem :", err);
      }
    });
  }

  // 5. Gestionnaire de bascule du raccourci clavier (avec rollback IPC)
  async function selectionnerRaccourci(code) {
    const touche = code === "KeyD" ? "KeyD" : "KeyS";
    const ancienRaccourci = raccourciActif;
    if (touche === ancienRaccourci) return;

    appliquerEtatRaccourci(touche);
    try {
      const res = await api.runtime.sendMessage({
        action: "updateWebConfig",
        shortcutKey: touche
      });
      if (res && res.success !== false) {
        raccourciActif = touche;
      } else {
        appliquerEtatRaccourci(ancienRaccourci);
      }
    } catch (err) {
      appliquerEtatRaccourci(ancienRaccourci);
      if (DEBUG) console.error("[MagicVoiceScriber] Erreur updateWebConfig shortcutKey :", err);
    }
  }

  if (btnShortcutS) {
    btnShortcutS.addEventListener("click", () => selectionnerRaccourci("KeyS"));
  }
  if (btnShortcutD) {
    btnShortcutD.addEventListener("click", () => selectionnerRaccourci("KeyD"));
  }

  // 6. Démarrage instantané de la dictée
  if (btnQuickDictate) {
    btnQuickDictate.addEventListener("click", async () => {
      try {
        await api.runtime.sendMessage({ action: "toggleVoicePill" });
      } catch {
        /* Ignorer */
      }
      window.close();
    });
  }

  // 7. Accès rapide à l'Assistant de configuration & Options
  if (btnOpenSetup) {
    btnOpenSetup.addEventListener("click", async () => {
      try {
        await api.runtime.sendMessage({ action: "openSetup" });
      } catch {
        /* Ignorer */
      }
      window.close();
    });
  }

  if (btnOpenOptions) {
    btnOpenOptions.addEventListener("click", async () => {
      try {
        await api.runtime.sendMessage({ action: "openOptions" });
      } catch {
        /* Ignorer */
      }
      window.close();
    });
  }
});
