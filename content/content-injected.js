/**
 * Magic Voice Scriber — Script d'Injection Web Universel (Firefox MV3)
 * ════════════════════════════════════════════════════════════════════
 *
 * S'exécute sur l'ensemble des pages web (<all_urls>) via un Shadow DOM fermé
 * (attachShadow({ mode: "closed" })) pour une isolation totale de style et de DOM.
 *
 * Fonctionnalités Clés :
 *   1. Goutte Vocale unifiée (22px visuel / hitbox 32px, micro SVG, Ghost Mode accessible)
 *   2. Pilule vocale rétractable avec 5 barres d'ondes audio (RMS + FFT) et cycle d'états complet
 *      (idle, starting, recording, paused, thinking, done, error)
 *   3. Verrou logique multi-onglets acquis auprès de background.js avant getUserMedia
 *   4. Moteur d'insertion universel sincère (vérification de la mutation DOM effective)
 *   5. Exclusion stricte des champs sensibles (mots de passe, CB, OTP, readonly, disabled)
 *   6. Respect strict de shortcutKey, des raccourcis clavier internes Shadow DOM et de la frappe manuelle
 *
 * Auteur : MTF Karukera
 */

"use strict";

const DEBUG = false;

(function initialiserWidgetWebUniverselMVS() {
  const win = typeof window !== "undefined" ? window : globalThis;
  // Garde d'idempotence : éviter toute double injection dans le même document
  if (win.__MVS_WEB_WIDGET_LOADED__) {
    return;
  }
  win.__MVS_WEB_WIDGET_LOADED__ = true;

  const api = globalThis.browser || globalThis.messenger;
  const DUREE_OPTIMALE_MAX_SEC = 300; // 5 minutes max par segment
  const DELAI_GARDE_FRAPPE_MS = 1500;
  const DELAI_GHOST_FRAPPE_MS = 1200;
  const TIMEOUT_STOP_RECORDER_MS = 3000;
  const TIMEOUT_RESUME_AUDIO_MS = 1500;
  const MAX_OCTETS_SOURCE_TEXT_REST = 65536; // 64 KiB (plafond officiel Google Gemini REST)

  const CLES_CONFIG_SURVEILLEES = new Set([
    "caretGemEnabled",
    "sitesExclus",
    "shortcutKey",
    "provider",
    "geminiModel",
    "geminiApiKey",
    "mistralApiKey",
    "localSttUrl",
    "llmApiKey",
    "sttApiKey"
  ]);

  const ERREURS_RECUPERABLES_RETRY = new Set([
    "NETWORK",
    "TIMEOUT",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE"
  ]);

  const AUTOCOMPLETE_SENSIBLES = new Set([
    "cc-number",
    "cc-csc",
    "cc-exp",
    "cc-exp-month",
    "cc-exp-year",
    "current-password",
    "new-password",
    "one-time-code"
  ]);

  // ── État interne du widget web ──────────────────────────────────────────
  // "HIDDEN" | "CARET_GEM" | "STARTING" | "RECORDING" | "PAUSED" | "THINKING" | "DONE" | "ERROR"
  let etatCourant = "HIDDEN";
  let fournisseurActif = "gemini";
  let idSessionLocale = 0;
  let verrouBackgroundActif = false;
  let secondesEcoulees = 0;
  let idIntervalleChrono = null;
  let idIntervalleKeepAlive = null;
  let idBoucleAnimation = null;
  let idRafPosition = null;
  let ciblesBarres = [0.22, 0.35, 0.5, 0.35, 0.22];
  let hauteursBarres = [0.22, 0.35, 0.5, 0.35, 0.22];
  let elementCibleActif = null;
  let dernierTexteLive = "";
  let demarrageEnCours = false;
  let timestampDerniereFrappeTexte = 0;

  // Handles de timers annulables (hygiène mémoire / pagehide)
  let idTimerA11y = null;
  let idTimerFocusIn = null;
  let idTimerFocusOut = null;
  let idTimerTransitoire = null;
  let idTimerGhostTyping = null;

  // ── État de la capture audio in-situ (Gecko native) ──────────────────────
  let fluxMediaLocal = null;
  let mediaRecorderLocal = null;
  let tranchesAudioLocales = [];
  let dernierBlobLocal = null;
  let dernierMimeTypeLocal = "audio/webm";
  // Retouche vocale sur sélection (Option C : sourceText Google Gemini uniquement)
  let selectionRetoucheLocale = null;
  let texteSelectionRetouche = "";
  let contexteAudioLocal = null;
  let noeudSourceLocal = null;
  let analyseurLocal = null;
  let donneesFreqLocales = null;
  let donneesTempsLocales = null;

  // Configuration locale synchronisée
  let configLocale = {
    caretGemEnabled: false,
    sitesExclus: [],
    shortcutKey: "KeyS",
    provider: "gemini",
    geminiModel: "gemini-transcribe-1"
  };

  // Références DOM dans le Shadow Root fermé
  let hoteShadow = null;
  let racineShadow = null;
  let conteneurWidget = null;
  let boutonGoutte = null;
  let vueCapsule = null;
  let btnOndeRouge = null;
  let barresBlanchesEls = [];
  let timerEl = null;
  let tickerLiveEl = null;
  let btnPause = null;
  let btnAnnuler = null;
  let banniereErreur = null;
  let texteErreurEl = null;
  let btnReessayer = null;
  let zoneStatutA11y = null;

  // Variables d'état pour le glisser-déposer (Draggable) de la pilule
  let positionGlissee = null;
  let estEnGlissement = false;
  let ecouteursDragActifs = false;
  let pointDepartGlissement = { x: 0, y: 0 };
  let offsetDepartGlissement = { x: 0, y: 0 };

  /**
   * Détecte si la plateforme courante est macOS.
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
   * Récupère une chaîne traduite depuis i18n.
   * @param {string} cle
   * @returns {string}
   */
  function t(cle) {
    try {
      if (api && api.i18n && typeof api.i18n.getMessage === "function") {
        const msg = api.i18n.getMessage(cle);
        if (msg) return msg;
      }
    } catch {
      /* Fallback */
    }
    return "";
  }

  /**
   * Formate le raccourci clavier actif selon l'OS et configLocale.shortcutKey.
   * @returns {string}
   */
  function obtenirLibelleRaccourci() {
    const lettre = configLocale.shortcutKey === "KeyD" ? "D" : "S";
    return estPlateformeMac() ? `⌃ ⇧ ${lettre}` : `Alt + Shift + ${lettre}`;
  }

  /**
   * Synchronise le titre et l'étiquette accessible de la Goutte vocale.
   */
  function actualiserLibelleGoutte() {
    if (!boutonGoutte) return;
    const base = t("caretStartDictation") || "Démarrer la dictée vocale";
    const complet = `${base} (${obtenirLibelleRaccourci()})`;
    boutonGoutte.title = complet;
    boutonGoutte.setAttribute("aria-label", complet);
  }

  /**
   * Vocalise un message d'état non bloquant (aria-live="polite") pour les lecteurs d'écran.
   * @param {string} msg
   */
  function annoncerA11y(msg) {
    if (!zoneStatutA11y || !msg) return;
    if (idTimerA11y) {
      clearTimeout(idTimerA11y);
      idTimerA11y = null;
    }
    zoneStatutA11y.textContent = "";
    idTimerA11y = setTimeout(() => {
      idTimerA11y = null;
      if (zoneStatutA11y) zoneStatutA11y.textContent = msg;
    }, 50);
  }

  /**
   * Annule le timer de retour automatique des états transitoires (DONE / notice silence).
   */
  function annulerTimerTransitoire() {
    if (idTimerTransitoire) {
      clearTimeout(idTimerTransitoire);
      idTimerTransitoire = null;
    }
  }

  /**
   * Purge immédiatement la copie locale du dernier audio en RAM.
   */
  function purgerBlobLocal() {
    dernierBlobLocal = null;
    dernierMimeTypeLocal = "audio/webm";
    tranchesAudioLocales = [];
  }

  /**
   * Demande au background la purge immédiate de la sauvegarde audio temporaire liée à cet onglet.
   */
  function demanderPurgeBackupBackground() {
    if (api && api.runtime && typeof api.runtime.sendMessage === "function") {
      api.runtime.sendMessage({ action: "clearAudioBackup" }).catch(() => {});
    }
  }

  /**
   * Libère le verrou logique côté background s'il est encore détenu par cet onglet.
   */
  function libererVerrouBackground() {
    if (!verrouBackgroundActif) return;
    verrouBackgroundActif = false;
    if (api && api.runtime && typeof api.runtime.sendMessage === "function") {
      api.runtime.sendMessage({ action: "cancelAudioSession" }).catch(() => {});
    }
  }

  /**
   * Formate les secondes en MM:SS.
   * @param {number} sec
   * @returns {string}
   */
  function formaterDuree(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  /**
   * Vérifie si le domaine actuel fait partie de la liste des sites exclus.
   * @returns {boolean}
   */
  function estDomaineExclu() {
    try {
      const domaine = window.location.hostname.toLowerCase();
      if (!domaine) return false;
      const exclus = Array.isArray(configLocale.sitesExclus) ? configLocale.sitesExclus : [];
      return exclus.some((exclu) => domaine === exclu || domaine.endsWith("." + exclu));
    } catch {
      return false;
    }
  }

  /**
   * Indique si un élément DOM est encore connecté au document.
   * @param {Element|null} el
   * @returns {boolean}
   */
  function estElementConnecte(el) {
    if (!el) return false;
    if (typeof Node !== "undefined" && el instanceof Node) {
      return Boolean(el.isConnected);
    }
    return el.isConnected !== false;
  }

  /**
   * Traverse récursivement les Shadow DOMs ouverts pour identifier l'élément actif profond.
   * @returns {Element|null}
   */
  function obtenirElementActifProfond() {
    let actif = document.activeElement;
    while (actif && actif.shadowRoot && actif.shadowRoot.activeElement) {
      actif = actif.shadowRoot.activeElement;
    }
    return actif;
  }

  /**
   * Vérifie si un attribut autocomplete contient un jeton sensible (carte bancaire, mot de passe, OTP).
   * @param {Element} el
   * @returns {boolean}
   */
  function aAutocompleteSensible(el) {
    const raw = typeof el.getAttribute === "function" ? el.getAttribute("autocomplete") : "";
    if (!raw || typeof raw !== "string") return false;
    const jetons = raw.toLowerCase().trim().split(/\s+/);
    return jetons.some((jeton) => AUTOCOMPLETE_SENSIBLES.has(jeton));
  }

  /**
   * Vérifie si un élément DOM est éligible pour la saisie vocale.
   * @param {Element} el
   * @returns {boolean}
   */
  function estElementEligible(el) {
    if (!el || !(el instanceof HTMLElement)) return false;

    // 1. Exclusion stricte des éléments désactivés (y compris via fieldset parent) ou en lecture seule
    if (el.disabled || el.readOnly) return false;
    if (typeof el.closest === "function" && el.closest("fieldset:disabled")) return false;
    if (el.getAttribute("aria-readonly") === "true") return false;

    // 2. Exclusion stricte des champs autocomplete sensibles (CB, mot de passe, OTP)
    if (aAutocompleteSensible(el)) return false;

    // 3. Exclusion stricte des inputs sensibles (mots de passe, boutons, etc.)
    if (el.tagName === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      const typesInterdits = [
        "password",
        "hidden",
        "checkbox",
        "radio",
        "button",
        "submit",
        "file",
        "image",
        "reset"
      ];
      if (typesInterdits.includes(type)) return false;
      return true;
    }

    // 4. Google Docs (rendu Canvas avec iframe/proxy de saisie après vérifications de sécurité)
    if (window.location.hostname === "docs.google.com") {
      return true;
    }

    if (el.tagName === "TEXTAREA") {
      return true;
    }

    if (el.isContentEditable || el.getAttribute("contenteditable") === "true") {
      if (el.getAttribute("contenteditable") === "false") return false;
      return true;
    }

    return false;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. POSITIONNEMENT CALCULÉ DE LA GOUTTE & DE LA PILULE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Calcule les coordonnées viewport optimales pour afficher le widget.
   * @returns {{ x: number, y: number, isCenter: boolean }}
   */
  function calculerPositionWidget(elementForce = null, etatForce = null) {
    const cibleBrute = elementForce || elementCibleActif;
    const cible = estElementConnecte(cibleBrute) ? cibleBrute : null;
    const etat = etatForce || etatCourant;

    // Cas spécial Google Docs : pilule calée en bas à droite (anti-collision Gemini Docs)
    if (window.location.hostname === "docs.google.com") {
      const estCapsule = etat !== "CARET_GEM";
      const largeur = estCapsule ? 260 : 36;
      const hauteur = estCapsule ? 56 : 36;
      return {
        x: Math.max(12, window.innerWidth - largeur - 28),
        y: Math.max(12, window.innerHeight - hauteur - 28),
        isCenter: false
      };
    }

    // 1. Repli prioritaire sur le rectangle de l'élément cible actif (input, textarea, contenteditable)
    if (cible && typeof cible.getBoundingClientRect === "function") {
      const rect = cible.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const estCapsule = etat !== "CARET_GEM";
        let decallageY;
        if (estCapsule) {
          decallageY = rect.bottom + 8;
        } else if (rect.height >= 50) {
          // Champ multi-lignes (textarea, éditeur étendu) : calé dans le coin supérieur droit
          decallageY = rect.top + 10;
        } else {
          // Champ mono-ligne (input standard) : centré verticalement à droite
          decallageY = rect.top + rect.height / 2 - 9;
        }
        const decallageX = estCapsule ? rect.left + 8 : rect.right - 28;

        return {
          x: Math.min(window.innerWidth - (estCapsule ? 260 : 36), Math.max(12, decallageX)),
          y: Math.min(window.innerHeight - 50, Math.max(10, decallageY)),
          isCenter: false
        };
      }
    }

    // 2. Repli secondaire par le curseur de sélection (Range) si le conteneur n'a pas de dimensions
    try {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const rects = range.getClientRects();
        if (rects && rects.length > 0) {
          const dernierRect = rects[rects.length - 1];
          if (dernierRect.top > 0 || dernierRect.bottom > 0) {
            return {
              x: Math.min(window.innerWidth - 60, Math.max(12, dernierRect.right + 10)),
              y: Math.min(window.innerHeight - 50, Math.max(10, dernierRect.bottom + 4)),
              isCenter: false
            };
          }
        }
      }
    } catch {
      /* Ignorer */
    }

    // 3. Repli par défaut au centre bas du viewport
    return {
      x: Math.round(window.innerWidth / 2),
      y: window.innerHeight - 80,
      isCenter: true
    };
  }

  /**
   * Met à jour la position CSS du conteneur dans la page.
   */
  function actualiserPositionCSS() {
    if (!conteneurWidget) return;

    // Si l'utilisateur a déplacé manuellement la pilule pendant cette session active
    if (positionGlissee && etatCourant !== "HIDDEN" && etatCourant !== "CARET_GEM") {
      conteneurWidget.style.left = `${positionGlissee.x}px`;
      conteneurWidget.style.top = `${positionGlissee.y}px`;
      conteneurWidget.style.transform = "none";
      return;
    }

    const { x, y, isCenter } = calculerPositionWidget();

    if (isCenter) {
      conteneurWidget.style.left = "50%";
      conteneurWidget.style.top = `${y}px`;
      conteneurWidget.style.transform = "translateX(-50%)";
    } else {
      conteneurWidget.style.left = `${x}px`;
      conteneurWidget.style.top = `${y}px`;
      conteneurWidget.style.transform = "none";
    }
  }

  /**
   * Planifie un repositionnement throttlée via requestAnimationFrame (M-25).
   */
  function planifierPositionCSS() {
    if (etatCourant === "HIDDEN" || idRafPosition !== null) return;
    if (typeof requestAnimationFrame !== "function") {
      actualiserPositionCSS();
      return;
    }
    idRafPosition = requestAnimationFrame(() => {
      idRafPosition = null;
      if (etatCourant !== "HIDDEN") {
        actualiserPositionCSS();
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. MOTEUR D'INSERTION UNIVERSEL SINCÈRE (VÉRIFICATION MUTATION DOM)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Purge la sélection mémorisée pour la retouche vocale (hygiène mémoire / fin de cycle).
   */
  function purgerSelectionRetouche() {
    selectionRetoucheLocale = null;
    texteSelectionRetouche = "";
  }

  /**
   * Mesure la taille UTF-8 d'une chaîne en octets.
   * @param {string} chaine
   * @returns {number}
   */
  function mesurerOctetsUtf8Local(chaine) {
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(chaine).length;
    }
    return unescape(encodeURIComponent(chaine)).length;
  }

  /**
   * Capture la sélection active dans un champ éditable éligible avant le démarrage de la dictée.
   * Google Docs (rendu Canvas) reste hors périmètre de lecture DOM directe.
   */
  function capturerSelectionRetouche() {
    purgerSelectionRetouche();
    if (window.location.hostname === "docs.google.com") return;
    const cible =
      (estElementConnecte(elementCibleActif) ? elementCibleActif : null) ||
      obtenirElementActifProfond() ||
      document.activeElement;
    if (!cible || !estElementEligible(cible) || !estElementConnecte(cible)) return;

    try {
      if (cible instanceof HTMLInputElement || cible instanceof HTMLTextAreaElement) {
        if (typeof cible.selectionStart === "number" && typeof cible.selectionEnd === "number") {
          const debut = cible.selectionStart;
          const fin = cible.selectionEnd;
          if (fin > debut) {
            const valeur = cible.value || "";
            const extrait = valeur.slice(debut, fin);
            if (extrait && extrait.trim().length > 0) {
              selectionRetoucheLocale = {
                type: "input",
                cible,
                debut,
                fin,
                valeurInitiale: valeur
              };
              texteSelectionRetouche = extrait;
            }
          }
        }
        return;
      }

      if (cible.isContentEditable || cible.getAttribute("contenteditable") === "true") {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const ancetre = range.commonAncestorContainer;
          const extrait = sel.toString();
          if (
            ancetre &&
            ancetre.isConnected &&
            cible.contains(ancetre) &&
            extrait &&
            extrait.trim().length > 0
          ) {
            selectionRetoucheLocale = {
              type: "range",
              cible,
              range: range.cloneRange(),
              selectionInitiale: extrait
            };
            texteSelectionRetouche = extrait;
          }
        }
      }
    } catch {
      purgerSelectionRetouche();
    }
  }

  /**
   * Insère le texte nettoyé au point d'insertion actif (ou remplace la sélection mémorisée
   * en mode retouche vocale), en vérifiant la mutation DOM effective.
   * @param {string} texteAInserer
   * @param {boolean} [remplacerSelection=false]
   * @returns {boolean} true uniquement si la mutation DOM a réussi
   */
  function insererTexteAuCurseur(texteAInserer, remplacerSelection = false) {
    if (!texteAInserer) return false;
    const cible =
      (estElementConnecte(elementCibleActif) ? elementCibleActif : null) ||
      obtenirElementActifProfond() ||
      document.activeElement;
    if (!cible) return false;

    // Protection stricte : vérifier l'éligibilité et la connectivité DOM
    if (window.location.hostname !== "docs.google.com") {
      if (!estElementEligible(cible) || !estElementConnecte(cible)) {
        return false;
      }
    }

    // 1. Google Docs (Canvas avec iframe proxy de saisie)
    if (window.location.hostname === "docs.google.com") {
      try {
        const iframeProxy = document.querySelector(".docs-texteventtarget-iframe");
        if (iframeProxy) {
          const docProxy = iframeProxy.contentDocument || iframeProxy.contentWindow?.document;
          const cibleProxy = (docProxy && docProxy.activeElement) || docProxy?.body;
          if (cibleProxy) {
            cibleProxy.focus();
            if (docProxy.execCommand && docProxy.execCommand("insertText", false, texteAInserer)) {
              return true;
            }
          }
        }
      } catch {
        /* Repli ci-dessous */
      }

      try {
        if (typeof document.execCommand === "function" && document.execCommand("insertText", false, texteAInserer)) {
          return true;
        }
      } catch {
        /* Échec */
      }
      return false;
    }

    // 2. Éléments contenteditable (Notion, Gmail, Gutenberg, Slack, Word Online)
    if (cible.isContentEditable || cible.getAttribute("contenteditable") === "true") {
      cible.focus();
      let selectionAvant = "";
      if (
        remplacerSelection &&
        selectionRetoucheLocale &&
        selectionRetoucheLocale.type === "range" &&
        selectionRetoucheLocale.cible === cible &&
        selectionRetoucheLocale.range &&
        selectionRetoucheLocale.range.commonAncestorContainer &&
        selectionRetoucheLocale.range.commonAncestorContainer.isConnected &&
        cible.contains(selectionRetoucheLocale.range.commonAncestorContainer)
      ) {
        try {
          const selRestauree = window.getSelection();
          if (selRestauree) {
            selRestauree.removeAllRanges();
            selRestauree.addRange(selectionRetoucheLocale.range);
            selectionAvant = selRestauree.toString();
          }
        } catch {
          /* Continuer avec la sélection courante */
        }
      }

      let reussi = false;
      try {
        if (typeof document.execCommand === "function") {
          reussi = Boolean(document.execCommand("insertText", false, texteAInserer));
        }
      } catch {
        reussi = false;
      }

      if (reussi) {
        return true;
      }

      try {
        const texteAvant = cible.textContent || "";
        const sel = window.getSelection();
        let range = null;
        if (sel && sel.rangeCount > 0) {
          range = sel.getRangeAt(0);
        } else {
          range = document.createRange();
          range.selectNodeContents(cible);
          range.collapse(false);
        }
        range.deleteContents();
        const noeud = document.createTextNode(texteAInserer);
        range.insertNode(noeud);
        range.setStartAfter(noeud);
        range.setEndAfter(noeud);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
        cible.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            cancelable: true,
            inputType: "insertText",
            data: texteAInserer
          })
        );
        const texteApres = cible.textContent || "";
        const inchangeVolontaire =
          remplacerSelection && texteAInserer.trim() === selectionAvant.trim();
        return Boolean(noeud.parentNode) || texteApres !== texteAvant || inchangeVolontaire;
      } catch (err) {
        if (DEBUG) console.error("[MagicVoiceScriber] Erreur insertion Range :", err);
        return false;
      }
    }

    // 3. Champs classiques <input> et <textarea> (ChatGPT, Claude, Formulaires Web)
    if (cible instanceof HTMLInputElement || cible instanceof HTMLTextAreaElement) {
      cible.focus();

      let debut = 0;
      let fin = 0;
      let supporteSelection = false;

      // Protection stricte contre InvalidStateError (ex: <input type="email"> ou "number")
      try {
        if (typeof cible.selectionStart === "number") {
          debut = cible.selectionStart;
          fin = typeof cible.selectionEnd === "number" ? cible.selectionEnd : debut;
          supporteSelection = true;
        }
      } catch {
        supporteSelection = false;
        debut = (cible.value || "").length;
        fin = debut;
      }

      const valeur = cible.value || "";
      // En mode retouche, restaurer les bornes mémorisées uniquement si le champ n'a pas changé
      if (
        remplacerSelection &&
        selectionRetoucheLocale &&
        selectionRetoucheLocale.type === "input" &&
        selectionRetoucheLocale.cible === cible &&
        valeur === selectionRetoucheLocale.valeurInitiale
      ) {
        debut = selectionRetoucheLocale.debut;
        fin = selectionRetoucheLocale.fin;
        supporteSelection = true;
      }
      const nouvelleValeur = valeur.slice(0, debut) + texteAInserer + valeur.slice(fin);
      const nouveauCurseur = debut + texteAInserer.length;

      // Événement synthétique beforeinput
      try {
        cible.dispatchEvent(
          new InputEvent("beforeinput", {
            bubbles: true,
            cancelable: true,
            data: texteAInserer,
            inputType: "insertText"
          })
        );
      } catch {
        /* Ignorer */
      }

      // Appel du setter de prototype natif pour réveiller les stores React/Vue/Angular
      try {
        const proto = cible instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const descripteur = Object.getOwnPropertyDescriptor(proto, "value");
        if (descripteur && typeof descripteur.set === "function") {
          descripteur.set.call(cible, nouvelleValeur);
        } else {
          cible.value = nouvelleValeur;
        }
      } catch {
        return false;
      }

      // Vérifier la mutation effective de la valeur du champ avant de confirmer le succès
      if (cible.value !== nouvelleValeur) {
        return false;
      }

      if (supporteSelection) {
        try {
          cible.selectionStart = nouveauCurseur;
          cible.selectionEnd = nouveauCurseur;
        } catch {
          /* Ignorer */
        }
      }

      // Événements synthétiques input et change
      cible.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          data: texteAInserer,
          inputType: "insertText"
        })
      );
      cible.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    return false;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. CONSTRUCTION DU SHADOW DOM FERMÉ & FEUILLE DE STYLE ISOLÉE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Crée l'icône micro SVG vectorielle via createElementNS (conformité CSP stricte).
   * @returns {SVGElement|null}
   */
  function creerIconeMicroSVG() {
    if (typeof document.createElementNS !== "function") return null;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "12");
    svg.setAttribute("height", "12");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    const capsule = document.createElementNS(ns, "rect");
    capsule.setAttribute("x", "9");
    capsule.setAttribute("y", "3");
    capsule.setAttribute("width", "6");
    capsule.setAttribute("height", "11");
    capsule.setAttribute("rx", "3");
    capsule.setAttribute("fill", "currentColor");
    capsule.setAttribute("stroke", "none");
    svg.appendChild(capsule);

    const arceau = document.createElementNS(ns, "path");
    arceau.setAttribute("d", "M5 10a7 7 0 0 0 14 0");
    svg.appendChild(arceau);

    const pied = document.createElementNS(ns, "line");
    pied.setAttribute("x1", "12");
    pied.setAttribute("y1", "17");
    pied.setAttribute("x2", "12");
    pied.setAttribute("y2", "21");
    svg.appendChild(pied);

    return svg;
  }

  /**
   * Attache l'hôte Shadow DOM au document de manière résiliente.
   */
  function attacherHoteDOM() {
    if (!hoteShadow || hoteShadow.parentNode) return;
    const parent = document.body || document.documentElement;
    if (parent) {
      parent.appendChild(hoteShadow);
    } else {
      document.addEventListener(
        "DOMContentLoaded",
        () => {
          const p = document.body || document.documentElement;
          if (p && !hoteShadow.parentNode) {
            p.appendChild(hoteShadow);
          }
        },
        { once: true }
      );
    }
  }

  /**
   * Active le Ghost Mode uniquement pendant la frappe active puis restaure la Goutte au repos.
   */
  function activerModeFantomeFrappe() {
    if (!boutonGoutte || etatCourant !== "CARET_GEM") return;
    boutonGoutte.classList.add("mvs-ghost-typing");
    boutonGoutte.setAttribute("aria-hidden", "true");
    if (idTimerGhostTyping) {
      clearTimeout(idTimerGhostTyping);
    }
    idTimerGhostTyping = setTimeout(() => {
      idTimerGhostTyping = null;
      desactiverModeFantomeFrappe();
    }, DELAI_GHOST_FRAPPE_MS);
  }

  /**
   * Restaure immédiatement la visibilité et l'accessibilité de la Goutte vocale.
   */
  function desactiverModeFantomeFrappe() {
    if (idTimerGhostTyping) {
      clearTimeout(idTimerGhostTyping);
      idTimerGhostTyping = null;
    }
    if (!boutonGoutte) return;
    boutonGoutte.classList.remove("mvs-ghost-typing");
    boutonGoutte.removeAttribute("aria-hidden");
  }

  // ── Gestionnaires de glisser-déposer attachés dynamiquement (m-15) ─────────
  function gererMouseMoveDrag(e) {
    if (!estEnGlissement || !conteneurWidget) return;
    const deltaX = e.clientX - pointDepartGlissement.x;
    const deltaY = e.clientY - pointDepartGlissement.y;
    const rect = conteneurWidget.getBoundingClientRect();
    const larg = rect.width || 260;
    const haut = rect.height || 56;
    const nouveauX = Math.max(10, Math.min(window.innerWidth - larg - 10, offsetDepartGlissement.x + deltaX));
    const nouveauY = Math.max(10, Math.min(window.innerHeight - haut - 10, offsetDepartGlissement.y + deltaY));
    positionGlissee = { x: nouveauX, y: nouveauY };
    actualiserPositionCSS();
  }

  function arreterDrag() {
    if (estEnGlissement) {
      estEnGlissement = false;
      if (vueCapsule) vueCapsule.classList.remove("mvs-dragging");
    }
    if (ecouteursDragActifs) {
      window.removeEventListener("mousemove", gererMouseMoveDrag);
      window.removeEventListener("mouseup", arreterDrag);
      ecouteursDragActifs = false;
    }
  }

  function creerStructureShadowDOM() {
    hoteShadow = document.createElement("div");
    hoteShadow.id = "mvs-web-widget-host";
    hoteShadow.setAttribute("aria-hidden", "false");

    racineShadow = hoteShadow.attachShadow({ mode: "closed" });

    // Styles CSS embarqués, tokens unifiés --mvs-brand-* (clair/sombre, zéro violet, WCAG AA)
    const feuilleStyle = document.createElement("style");
    feuilleStyle.textContent = `
      :host {
        all: initial;
        --mvs-brand: #b44304;
        --mvs-brand-hover: #9a3412;
        --mvs-brand-fg: #ffffff;
        --mvs-pause: #b45309;
        --mvs-pause-fg: #ffffff;
        --mvs-success: #047857;
        --mvs-success-fg: #ffffff;
        --mvs-error: #b91c1c;
        --mvs-error-fg: #ffffff;
        --mvs-error-text: #7f1d1d;
        --mvs-error-bg: rgba(185, 28, 28, 0.12);
        --mvs-error-border: rgba(185, 28, 28, 0.45);
        --mvs-recording: #b91c1c;
        --mvs-recording-hover: #991b1b;
        --mvs-surface: rgba(255, 255, 255, 0.94);
        --mvs-surface-solid: #ffffff;
        --mvs-surface-border: rgba(71, 85, 105, 0.45);
        --mvs-text: #0f172a;
        --mvs-text-muted: #475569;
        --mvs-ctrl-hover-bg: rgba(15, 23, 42, 0.08);
        --mvs-gem-border: #b44304;
        --mvs-focus-ring: #b44304;
        --mvs-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.24), 0 0 0 1px rgba(15, 23, 42, 0.08);
      }

      @media (prefers-color-scheme: dark) {
        :host {
          --mvs-brand: #f97316;
          --mvs-brand-hover: #fb923c;
          --mvs-brand-fg: #0f172a;
          --mvs-pause: #b45309;
          --mvs-pause-fg: #ffffff;
          --mvs-success: #047857;
          --mvs-success-fg: #ffffff;
          --mvs-error: #b91c1c;
          --mvs-error-fg: #ffffff;
          --mvs-error-text: #fecaca;
          --mvs-error-bg: rgba(185, 28, 28, 0.24);
          --mvs-error-border: rgba(248, 113, 113, 0.55);
          --mvs-recording: #b91c1c;
          --mvs-recording-hover: #dc2626;
          --mvs-surface: rgba(15, 23, 42, 0.92);
          --mvs-surface-solid: #0f172a;
          --mvs-surface-border: rgba(148, 163, 184, 0.45);
          --mvs-text: #f8fafc;
          --mvs-text-muted: #cbd5e1;
          --mvs-ctrl-hover-bg: rgba(255, 255, 255, 0.12);
          --mvs-gem-border: #f97316;
          --mvs-focus-ring: #fb923c;
          --mvs-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(0, 0, 0, 0.2);
        }
      }

      .mvs-root {
        position: fixed;
        z-index: 2147483647;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.4;
        color: var(--mvs-text);
        pointer-events: none;
        user-select: none;
      }
      .mvs-interactive {
        pointer-events: auto;
      }

      /* ── Goutte Vocale : hitbox 32×32px, visuel 22×22px + icône micro SVG ── */
      .mvs-gem {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        background: transparent;
        border: none;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        opacity: 1;
        transition: opacity 0.15s ease, transform 0.15s ease;
      }
      .mvs-gem.mvs-ghost-typing {
        opacity: 0;
        pointer-events: none;
      }
      .mvs-gem-visual {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background: var(--mvs-brand);
        color: var(--mvs-brand-fg);
        border: 2px solid var(--mvs-gem-border);
        box-sizing: border-box;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.28);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
      }
      .mvs-gem:hover .mvs-gem-visual {
        background: var(--mvs-brand-hover);
        transform: scale(1.08);
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.36);
      }
      .mvs-gem:active .mvs-gem-visual,
      .mvs-wave-btn:active,
      .mvs-ctrl-btn:active,
      .mvs-btn-retry:active {
        transform: scale(0.94);
      }
      .mvs-gem:focus-visible,
      .mvs-wave-btn:focus-visible,
      .mvs-ctrl-btn:focus-visible,
      .mvs-btn-retry:focus-visible {
        outline: 2px solid var(--mvs-focus-ring);
        outline-offset: 2px;
      }

      /* ── Pilule Sonore Déployée (Glassmorphism ≥ 0.90 + fallbacks) ── */
      .mvs-capsule {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 5px 8px 5px 6px;
        background: var(--mvs-surface);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid var(--mvs-surface-border);
        border-radius: 24px;
        box-shadow: var(--mvs-shadow);
        color: var(--mvs-text);
        transition: opacity 0.18s ease, transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.15s ease;
        cursor: grab;
      }
      .mvs-capsule.mvs-dragging {
        cursor: grabbing;
        user-select: none;
      }
      .mvs-capsule[data-state="starting"],
      .mvs-capsule[data-state="thinking"] {
        border-color: var(--mvs-brand);
      }
      .mvs-capsule[data-state="done"] {
        background: var(--mvs-success);
        color: var(--mvs-success-fg);
        border-color: var(--mvs-success);
      }
      .mvs-capsule[data-state="done"] .mvs-timer,
      .mvs-capsule[data-state="done"] .mvs-live-ticker {
        color: var(--mvs-success-fg);
      }
      .mvs-capsule[data-state="error"] {
        border-color: var(--mvs-error-border);
      }

      @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
        .mvs-capsule {
          background: var(--mvs-surface-solid);
        }
        .mvs-capsule[data-state="done"] {
          background: var(--mvs-success);
        }
      }
      @media (prefers-reduced-transparency: reduce) {
        .mvs-capsule {
          background: var(--mvs-surface-solid);
          backdrop-filter: none;
          -webkit-backdrop-filter: none;
        }
        .mvs-capsule[data-state="done"] {
          background: var(--mvs-success);
        }
      }

      /* Bouton d'Ondes Vocales (Recording / Paused / Thinking) */
      .mvs-wave-btn {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        background: var(--mvs-recording);
        color: #ffffff;
        border: none;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 1.5px;
        padding: 0 4px;
        transition: background-color 0.15s ease, transform 0.15s ease;
      }
      .mvs-wave-btn:hover {
        background: var(--mvs-recording-hover);
      }
      .mvs-wave-btn.paused {
        background: var(--mvs-pause);
        color: var(--mvs-pause-fg);
      }
      .mvs-wave-btn.thinking {
        background: var(--mvs-brand);
        color: var(--mvs-brand-fg);
        cursor: default;
      }
      .mvs-wave-btn.thinking .mvs-wave-bar {
        background: var(--mvs-brand-fg);
      }
      .mvs-wave-bar {
        width: 2px;
        height: 12px;
        background: currentColor;
        border-radius: 1px;
        transform-origin: center;
        will-change: transform;
      }

      /* Chronomètre */
      .mvs-timer {
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: var(--mvs-text);
        letter-spacing: 0.3px;
        min-width: 34px;
      }

      /* Boutons d'action : Pause, Annuler */
      .mvs-ctrl-btn {
        width: 26px;
        height: 26px;
        border-radius: 50%;
        background: transparent;
        border: none;
        color: var(--mvs-text-muted);
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        transition: color 0.15s ease, background-color 0.15s ease, transform 0.15s ease;
      }
      .mvs-ctrl-btn:hover {
        color: var(--mvs-text);
        background: var(--mvs-ctrl-hover-bg);
      }
      .mvs-ctrl-btn[aria-pressed="true"] {
        color: var(--mvs-pause-fg);
        background: var(--mvs-pause);
      }

      /* Ticker de transcription / statut */
      .mvs-live-ticker {
        max-width: 260px;
        font-size: 12px;
        color: var(--mvs-text-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        padding: 0 4px;
      }

      /* Bannière d'erreur et réessai (hauteur tactile >= 24px) */
      .mvs-error-box {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 4px 8px;
        background: var(--mvs-error-bg);
        border: 1px solid var(--mvs-error-border);
        border-radius: 16px;
      }
      .mvs-error-text {
        font-size: 12px;
        font-weight: 500;
        color: var(--mvs-error-text);
      }
      .mvs-btn-retry {
        min-height: 24px;
        padding: 4px 10px;
        background: var(--mvs-error);
        color: var(--mvs-error-fg);
        border: none;
        border-radius: 12px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        transition: opacity 0.15s ease, transform 0.15s ease;
      }
      .mvs-btn-retry:hover {
        opacity: 0.92;
      }

      /* Masquage utilitaire */
      .mvs-hidden {
        display: none !important;
      }
      .mvs-sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }

      /* Respect strict de prefers-reduced-motion */
      @media (prefers-reduced-motion: reduce) {
        .mvs-gem,
        .mvs-gem-visual,
        .mvs-capsule,
        .mvs-wave-btn,
        .mvs-ctrl-btn,
        .mvs-btn-retry {
          transition: none;
          animation: none;
        }
        .mvs-gem:hover .mvs-gem-visual,
        .mvs-gem:active .mvs-gem-visual,
        .mvs-wave-btn:active,
        .mvs-ctrl-btn:active,
        .mvs-btn-retry:active {
          transform: none;
        }
      }
    `;

    racineShadow.appendChild(feuilleStyle);

    // Conteneur principal
    conteneurWidget = document.createElement("div");
    conteneurWidget.className = "mvs-root mvs-interactive mvs-hidden";

    // 1. Goutte Vocale (hitbox 32×32px, visuel 22×22px en <span>, zéro <div> dans <button>)
    boutonGoutte = document.createElement("button");
    boutonGoutte.type = "button";
    boutonGoutte.className = "mvs-gem mvs-hidden";
    boutonGoutte.tabIndex = 0;
    actualiserLibelleGoutte();

    const visuelGoutte = document.createElement("span");
    visuelGoutte.className = "mvs-gem-visual";
    visuelGoutte.setAttribute("aria-hidden", "true");
    const iconeMicro = creerIconeMicroSVG();
    if (iconeMicro) {
      visuelGoutte.appendChild(iconeMicro);
    }
    boutonGoutte.appendChild(visuelGoutte);
    conteneurWidget.appendChild(boutonGoutte);

    // 2. Capsule Complète
    vueCapsule = document.createElement("div");
    vueCapsule.className = "mvs-capsule mvs-hidden";
    vueCapsule.setAttribute("data-state", "idle");

    // Bouton d'ondes vocales (<span> décoratifs aria-hidden="true")
    btnOndeRouge = document.createElement("button");
    btnOndeRouge.type = "button";
    btnOndeRouge.className = "mvs-wave-btn";
    const libelleStop = t("pillStopAndInsert") || "Arrêter et insérer le texte";
    btnOndeRouge.title = libelleStop;
    btnOndeRouge.setAttribute("aria-label", libelleStop);
    barresBlanchesEls = [];
    for (let i = 0; i < 5; i++) {
      const barre = document.createElement("span");
      barre.className = "mvs-wave-bar";
      barre.setAttribute("aria-hidden", "true");
      btnOndeRouge.appendChild(barre);
      barresBlanchesEls.push(barre);
    }
    vueCapsule.appendChild(btnOndeRouge);

    // Chrono
    timerEl = document.createElement("span");
    timerEl.className = "mvs-timer";
    timerEl.textContent = "00:00";
    vueCapsule.appendChild(timerEl);

    // Ticker Live / Statut
    tickerLiveEl = document.createElement("span");
    tickerLiveEl.className = "mvs-live-ticker mvs-hidden";
    vueCapsule.appendChild(tickerLiveEl);

    // Bouton Pause (aria-pressed synchronisé dans definirEtat)
    btnPause = document.createElement("button");
    btnPause.type = "button";
    btnPause.className = "mvs-ctrl-btn";
    const libellePause = t("pillPause") || "Mettre en pause";
    btnPause.title = libellePause;
    btnPause.setAttribute("aria-label", libellePause);
    btnPause.setAttribute("aria-pressed", "false");
    const iconePause = document.createElement("span");
    iconePause.setAttribute("aria-hidden", "true");
    iconePause.textContent = "⏸";
    btnPause.appendChild(iconePause);
    vueCapsule.appendChild(btnPause);

    // Bouton Annuler (X)
    btnAnnuler = document.createElement("button");
    btnAnnuler.type = "button";
    btnAnnuler.className = "mvs-ctrl-btn";
    const libelleAnnuler = t("pillCancel") || "Annuler la dictée (Échap)";
    btnAnnuler.title = libelleAnnuler;
    btnAnnuler.setAttribute("aria-label", libelleAnnuler);
    const iconeAnnuler = document.createElement("span");
    iconeAnnuler.setAttribute("aria-hidden", "true");
    iconeAnnuler.textContent = "✕";
    btnAnnuler.appendChild(iconeAnnuler);
    vueCapsule.appendChild(btnAnnuler);

    // Bannière d'erreur (role="alert" pour annonce immédiate lecteur d'écran — M-09)
    banniereErreur = document.createElement("div");
    banniereErreur.className = "mvs-error-box mvs-hidden";
    banniereErreur.setAttribute("role", "alert");
    banniereErreur.setAttribute("aria-live", "assertive");
    texteErreurEl = document.createElement("span");
    texteErreurEl.className = "mvs-error-text";
    texteErreurEl.textContent = t("pillErrorTitle") || "Erreur";
    btnReessayer = document.createElement("button");
    btnReessayer.type = "button";
    btnReessayer.className = "mvs-btn-retry";
    btnReessayer.textContent = t("pillRetry") || "Réessayer";
    btnReessayer.setAttribute("aria-label", t("pillRetryAria") || "Réessayer la transcription");
    banniereErreur.appendChild(texteErreurEl);
    banniereErreur.appendChild(btnReessayer);
    vueCapsule.appendChild(banniereErreur);

    conteneurWidget.appendChild(vueCapsule);

    // Zone d'annonces A11y non bloquantes (polite)
    zoneStatutA11y = document.createElement("div");
    zoneStatutA11y.className = "mvs-sr-only";
    zoneStatutA11y.setAttribute("role", "status");
    zoneStatutA11y.setAttribute("aria-live", "polite");
    conteneurWidget.appendChild(zoneStatutA11y);

    racineShadow.appendChild(conteneurWidget);
    attacherHoteDOM();

    // ── Événements sur les boutons du Shadow DOM (clavier accessible + prévention blur) ──
    boutonGoutte.addEventListener("mousedown", (e) => e.preventDefault());
    boutonGoutte.addEventListener("mouseenter", desactiverModeFantomeFrappe);
    boutonGoutte.addEventListener("focus", desactiverModeFantomeFrappe);
    boutonGoutte.addEventListener("click", () => {
      demarrerDictée();
    });

    btnOndeRouge.addEventListener("mousedown", (e) => e.preventDefault());
    btnOndeRouge.addEventListener("click", () => {
      if (etatCourant === "RECORDING" || etatCourant === "PAUSED") {
        arreterEtTranscrire();
      }
    });

    btnPause.addEventListener("mousedown", (e) => e.preventDefault());
    btnPause.addEventListener("click", () => {
      basculerPause();
    });

    btnAnnuler.addEventListener("mousedown", (e) => e.preventDefault());
    btnAnnuler.addEventListener("click", () => {
      annulerDictée();
    });

    btnReessayer.addEventListener("mousedown", (e) => e.preventDefault());
    btnReessayer.addEventListener("click", () => {
      reessayerTranscription();
    });

    // ── Gestion du Glisser-Déposer (écouteurs window attachés uniquement pendant le drag) ──
    vueCapsule.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || (e.target && typeof e.target.closest === "function" && (e.target.closest("button") || e.target.closest(".mvs-ctrl-btn")))) {
        return;
      }
      e.preventDefault();
      estEnGlissement = true;
      vueCapsule.classList.add("mvs-dragging");
      pointDepartGlissement = { x: e.clientX, y: e.clientY };
      const rect = conteneurWidget.getBoundingClientRect();
      offsetDepartGlissement = { x: rect.left, y: rect.top };

      if (!ecouteursDragActifs) {
        window.addEventListener("mousemove", gererMouseMoveDrag, { passive: true });
        window.addEventListener("mouseup", arreterDrag, { passive: true });
        ecouteursDragActifs = true;
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. GESTION DES MODES ET DES ÉTATS DE L'INTERFACE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Met à jour le texte/icône du bouton Pause et son état aria-pressed.
   * @param {boolean} estEnPause
   */
  function synchroniserBoutonPause(estEnPause) {
    if (!btnPause) return;
    const libelle = estEnPause
      ? (t("pillResume") || "Reprendre l'enregistrement")
      : (t("pillPause") || "Mettre en pause");
    btnPause.title = libelle;
    btnPause.setAttribute("aria-label", libelle);
    btnPause.setAttribute("aria-pressed", estEnPause ? "true" : "false");
    const span = btnPause.firstChild;
    if (span) {
      span.textContent = estEnPause ? "▶" : "⏸";
    } else {
      btnPause.textContent = estEnPause ? "▶" : "⏸";
    }
  }

  /**
   * Applique le nouvel état visuel de l'interface vocale.
   * @param {"HIDDEN" | "CARET_GEM" | "STARTING" | "RECORDING" | "PAUSED" | "THINKING" | "DONE" | "ERROR"} nouvelEtat
   */
  function definirEtat(nouvelEtat) {
    etatCourant = nouvelEtat;
    annulerTimerTransitoire();
    actualiserPositionCSS();

    if (!conteneurWidget) return;

    if (nouvelEtat === "HIDDEN") {
      positionGlissee = null;
      arreterDrag();
      desactiverModeFantomeFrappe();
      conteneurWidget.classList.add("mvs-hidden");
      if (boutonGoutte) boutonGoutte.classList.add("mvs-hidden");
      if (vueCapsule) {
        vueCapsule.classList.add("mvs-hidden");
        vueCapsule.setAttribute("data-state", "idle");
      }
      if (banniereErreur) banniereErreur.classList.add("mvs-hidden");
      arreterAnimationOndes();
      arreterChrono();
      arreterKeepAlive();
      return;
    }

    conteneurWidget.classList.remove("mvs-hidden");

    if (nouvelEtat === "CARET_GEM") {
      arreterDrag();
      desactiverModeFantomeFrappe();
      actualiserLibelleGoutte();
      if (boutonGoutte) boutonGoutte.classList.remove("mvs-hidden");
      if (vueCapsule) {
        vueCapsule.classList.add("mvs-hidden");
        vueCapsule.setAttribute("data-state", "idle");
      }
      if (banniereErreur) banniereErreur.classList.add("mvs-hidden");
      arreterAnimationOndes();
      arreterChrono();
      arreterKeepAlive();
      return;
    }

    // Dans tous les autres états, la capsule est visible
    desactiverModeFantomeFrappe();
    if (boutonGoutte) boutonGoutte.classList.add("mvs-hidden");
    if (vueCapsule) {
      vueCapsule.classList.remove("mvs-hidden");
      vueCapsule.setAttribute("data-state", nouvelEtat.toLowerCase());
    }

    if (nouvelEtat === "STARTING") {
      if (btnOndeRouge) {
        btnOndeRouge.classList.remove("mvs-hidden", "paused");
        btnOndeRouge.classList.add("thinking");
        btnOndeRouge.disabled = true;
      }
      if (btnPause) btnPause.classList.add("mvs-hidden");
      if (btnAnnuler) btnAnnuler.classList.remove("mvs-hidden");
      if (timerEl) {
        timerEl.classList.remove("mvs-hidden");
        timerEl.textContent = "…";
      }
      if (tickerLiveEl) {
        tickerLiveEl.classList.add("mvs-hidden");
        tickerLiveEl.textContent = "";
      }
      if (banniereErreur) banniereErreur.classList.add("mvs-hidden");
      arreterAnimationOndes();
      arreterChrono();
    } else if (nouvelEtat === "RECORDING") {
      if (btnOndeRouge) {
        btnOndeRouge.classList.remove("mvs-hidden", "paused", "thinking");
        btnOndeRouge.disabled = false;
      }
      if (btnPause) btnPause.classList.remove("mvs-hidden");
      if (btnAnnuler) btnAnnuler.classList.remove("mvs-hidden");
      if (timerEl) timerEl.classList.remove("mvs-hidden");
      synchroniserBoutonPause(false);
      if (banniereErreur) banniereErreur.classList.add("mvs-hidden");
      demarrerAnimationOndes();
      demarrerChrono();
      demarrerKeepAlive();
      annoncerA11y(t("statusRecording") || "Enregistrement vocal en cours");
    } else if (nouvelEtat === "PAUSED") {
      if (btnOndeRouge) {
        btnOndeRouge.classList.remove("mvs-hidden", "thinking");
        btnOndeRouge.classList.add("paused");
        btnOndeRouge.disabled = false;
      }
      if (btnPause) btnPause.classList.remove("mvs-hidden");
      if (btnAnnuler) btnAnnuler.classList.remove("mvs-hidden");
      if (timerEl) timerEl.classList.remove("mvs-hidden");
      synchroniserBoutonPause(true);
      arreterAnimationOndes();
      arreterChrono();
      annoncerA11y(t("statusPaused") || "Enregistrement en pause");
    } else if (nouvelEtat === "THINKING") {
      arreterAnimationOndes();
      arreterChrono();
      if (btnOndeRouge) {
        btnOndeRouge.classList.remove("mvs-hidden", "paused");
        btnOndeRouge.classList.add("thinking");
        btnOndeRouge.disabled = true;
      }
      if (btnPause) btnPause.classList.add("mvs-hidden");
      if (btnAnnuler) btnAnnuler.classList.remove("mvs-hidden");
      if (banniereErreur) banniereErreur.classList.add("mvs-hidden");
      if (timerEl) {
        timerEl.classList.remove("mvs-hidden");
        timerEl.textContent = "…";
      }
      if (tickerLiveEl) {
        tickerLiveEl.classList.remove("mvs-hidden");
        tickerLiveEl.textContent = t("statusTranscribing") || "Transcription…";
      }
      annoncerA11y(t("statusTranscribing") || "Transcription en cours");
    } else if (nouvelEtat === "DONE") {
      arreterAnimationOndes();
      arreterChrono();
      arreterKeepAlive();
      if (btnOndeRouge) btnOndeRouge.classList.add("mvs-hidden");
      if (btnPause) btnPause.classList.add("mvs-hidden");
      if (btnAnnuler) btnAnnuler.classList.add("mvs-hidden");
      if (banniereErreur) banniereErreur.classList.add("mvs-hidden");
      if (timerEl) timerEl.classList.add("mvs-hidden");
      if (tickerLiveEl) {
        tickerLiveEl.classList.remove("mvs-hidden");
      }
    } else if (nouvelEtat === "ERROR") {
      arreterAnimationOndes();
      arreterChrono();
      arreterKeepAlive();
      if (btnOndeRouge) btnOndeRouge.classList.add("mvs-hidden");
      if (btnPause) btnPause.classList.add("mvs-hidden");
      if (btnAnnuler) btnAnnuler.classList.remove("mvs-hidden");
      if (timerEl) timerEl.classList.add("mvs-hidden");
      if (tickerLiveEl) tickerLiveEl.classList.add("mvs-hidden");
      if (banniereErreur) banniereErreur.classList.remove("mvs-hidden");
    }
  }

  // ── Utilitaires de capture, timeout borné et libération audio locale ──────
  function libererAudioLocal() {
    // Ordre sûr (m-11) : arrêter MediaRecorder avant de couper les pistes micro
    if (mediaRecorderLocal) {
      const rec = mediaRecorderLocal;
      mediaRecorderLocal = null;
      try {
        if (rec.state !== "inactive") {
          rec.stop();
        }
      } catch {
        /* Ignorer */
      }
    }
    if (fluxMediaLocal) {
      const flux = fluxMediaLocal;
      fluxMediaLocal = null;
      flux.getTracks().forEach((piste) => {
        try {
          piste.stop();
        } catch {
          /* Ignorer */
        }
      });
    }
    if (noeudSourceLocal) {
      try {
        noeudSourceLocal.disconnect();
      } catch {
        /* Ignorer */
      }
      noeudSourceLocal = null;
    }
    if (contexteAudioLocal && contexteAudioLocal.state !== "closed") {
      const ctx = contexteAudioLocal;
      contexteAudioLocal = null;
      ctx.close().catch(() => {});
    } else {
      contexteAudioLocal = null;
    }
    analyseurLocal = null;
    donneesFreqLocales = null;
    donneesTempsLocales = null;
  }

  /**
   * Reprend un AudioContext suspendu avec un timeout borné (M-20).
   * @param {AudioContext|null} ctx
   * @param {number} [timeoutMs=1500]
   * @returns {Promise<void>}
   */
  async function reprendreAudioContextAvecTimeout(ctx, timeoutMs = TIMEOUT_RESUME_AUDIO_MS) {
    if (!ctx || ctx.state !== "suspended" || typeof ctx.resume !== "function") return;
    let idTimer = null;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((resolve) => {
          idTimer = setTimeout(resolve, timeoutMs);
        })
      ]);
    } catch {
      /* Continuer sans bloquer la capture */
    } finally {
      if (idTimer) clearTimeout(idTimer);
    }
  }

  /**
   * Arrête un MediaRecorder avec timeout borné afin de ne jamais bloquer en THINKING (M-20).
   * @param {MediaRecorder|null} rec
   * @param {Blob[]} tranches
   * @param {string} mime
   * @param {number} [timeoutMs=3000]
   * @returns {Promise<Blob>}
   */
  function arreterMediaRecorderAvecTimeout(rec, tranches, mime, timeoutMs = TIMEOUT_STOP_RECORDER_MS) {
    const tranchesCopie = Array.isArray(tranches) ? tranches : [];
    if (!rec || rec.state === "inactive") {
      return Promise.resolve(new Blob(tranchesCopie, { type: mime }));
    }
    let idTimer = null;
    const promesseStop = new Promise((resolve) => {
      const terminer = () => resolve(new Blob(tranchesCopie, { type: mime }));
      rec.addEventListener("stop", terminer, { once: true });
      try {
        if (typeof rec.requestData === "function" && rec.state === "recording") {
          rec.requestData();
        }
        rec.stop();
      } catch {
        terminer();
      }
    });
    const promesseTimeout = new Promise((resolve) => {
      idTimer = setTimeout(() => {
        resolve(new Blob(tranchesCopie, { type: mime }));
      }, timeoutMs);
    });
    return Promise.race([promesseStop, promesseTimeout]).finally(() => {
      if (idTimer) clearTimeout(idTimer);
    });
  }

  function blobVersBase64Local(blob) {
    return new Promise((resolve, reject) => {
      const lecteur = new FileReader();
      lecteur.onloadend = () => {
        const res = lecteur.result;
        if (typeof res === "string") {
          const b64 = res.includes(",") ? res.split(",")[1].trim() : res.trim();
          resolve(b64);
        } else {
          reject(new Error("EMPTY_RECORDING"));
        }
      };
      lecteur.onerror = () => reject(new Error("EMPTY_RECORDING"));
      lecteur.readAsDataURL(blob);
    });
  }

  function calculerCinqBarresVocalesLocales() {
    if (!analyseurLocal || !donneesFreqLocales || !donneesTempsLocales) {
      return [0.22, 0.35, 0.5, 0.35, 0.22];
    }
    analyseurLocal.getByteFrequencyData(donneesFreqLocales);
    analyseurLocal.getByteTimeDomainData(donneesTempsLocales);

    let sommeCarres = 0;
    for (let i = 0; i < donneesTempsLocales.length; i++) {
      const norm = (donneesTempsLocales[i] - 128) / 128;
      sommeCarres += norm * norm;
    }
    const energieRms = Math.sqrt(sommeCarres / donneesTempsLocales.length);

    const plages = [
      [1, 4],
      [4, 9],
      [9, 18],
      [18, 32],
      [32, 52]
    ];
    const profilSymetrique = [0.65, 0.9, 1.15, 0.9, 0.65];
    const coefficientsFreq = [2.2, 3.0, 3.6, 3.0, 2.2];

    return plages.map(([debut, fin], idx) => {
      let somme = 0;
      const limite = Math.min(fin, donneesFreqLocales.length);
      const nb = Math.max(1, limite - debut);
      for (let i = debut; i < limite; i++) {
        somme += donneesFreqLocales[i];
      }
      const moyenneFreq = somme / (nb * 255);
      const composanteFreq = moyenneFreq * coefficientsFreq[idx];
      const composanteRms = energieRms * profilSymetrique[idx];
      const valeur = 0.18 + Math.max(composanteFreq, composanteRms);
      return Number(Math.min(1, Math.max(0.18, valeur)).toFixed(2));
    });
  }

  // ── Animation des 5 barres blanches d'ondes vocales (suspendue si document.hidden) ──
  function demarrerAnimationOndes() {
    if (idBoucleAnimation) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (typeof requestAnimationFrame !== "function") return;
    const animer = () => {
      if (etatCourant !== "RECORDING" || (typeof document !== "undefined" && document.hidden)) {
        idBoucleAnimation = null;
        return;
      }
      ciblesBarres = calculerCinqBarresVocalesLocales();
      for (let i = 0; i < 5; i++) {
        hauteursBarres[i] += (ciblesBarres[i] - hauteursBarres[i]) * 0.35;
        const echelle = Math.max(0.18, Math.min(1.0, hauteursBarres[i]));
        if (barresBlanchesEls[i]) {
          barresBlanchesEls[i].style.transform = `scaleY(${echelle})`;
        }
      }
      idBoucleAnimation = requestAnimationFrame(animer);
    };
    idBoucleAnimation = requestAnimationFrame(animer);
  }

  function arreterAnimationOndes() {
    if (idBoucleAnimation) {
      cancelAnimationFrame(idBoucleAnimation);
      idBoucleAnimation = null;
    }
    for (let i = 0; i < 5; i++) {
      if (barresBlanchesEls[i]) {
        barresBlanchesEls[i].style.transform = "scaleY(0.25)";
      }
    }
  }

  // ── Gestion du chronomètre ──
  function demarrerChrono() {
    if (idIntervalleChrono) return;
    idIntervalleChrono = setInterval(() => {
      secondesEcoulees++;
      if (timerEl) timerEl.textContent = formaterDuree(secondesEcoulees);
      if (secondesEcoulees >= DUREE_OPTIMALE_MAX_SEC) {
        arreterEtTranscrire();
      }
    }, 1000);
  }

  function arreterChrono() {
    if (idIntervalleChrono) {
      clearInterval(idIntervalleChrono);
      idIntervalleChrono = null;
    }
  }

  // ── Maintien de l'Event Page MV3 en vie ──
  function demarrerKeepAlive() {
    if (idIntervalleKeepAlive) return;
    idIntervalleKeepAlive = setInterval(() => {
      if (etatCourant === "RECORDING" || etatCourant === "PAUSED" || etatCourant === "THINKING") {
        if (api && api.runtime && typeof api.runtime.sendMessage === "function") {
          api.runtime.sendMessage({ action: "keepAliveAudioSession" }).catch(() => {});
        }
      }
    }, 8000);
  }

  function arreterKeepAlive() {
    if (idIntervalleKeepAlive) {
      clearInterval(idIntervalleKeepAlive);
      idIntervalleKeepAlive = null;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. ACTIONS VOCALES IN-SITU & COMMUNICATION BACKGROUND
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Démarre la session d'enregistrement vocal in-situ dans l'onglet actif.
   * Le verrou logique multi-onglets est acquis auprès du background AVANT getUserMedia (F-02).
   */
  async function demarrerDictée() {
    if (
      demarrageEnCours ||
      etatCourant === "STARTING" ||
      etatCourant === "THINKING" ||
      estDomaineExclu()
    ) {
      return;
    }
    demarrageEnCours = true;
    const maSession = ++idSessionLocale;
    let fluxAcquis = null;
    let sessionDemarree = false;

    try {
      purgerBlobLocal();
      demanderPurgeBackupBackground();
      // Capturer une éventuelle sélection éditable AVANT de modifier l'état ou le focus (Option C)
      capturerSelectionRetouche();
      secondesEcoulees = 0;
      dernierTexteLive = "";
      if (timerEl) timerEl.textContent = "00:00";
      if (tickerLiveEl) {
        tickerLiveEl.textContent = "";
        tickerLiveEl.classList.add("mvs-hidden");
      }

      definirEtat("STARTING");

      // 1. Vérification de la configuration active et des permissions d'origines
      let configRep;
      try {
        configRep = await api.runtime.sendMessage({ action: "getConfig" });
      } catch {
        if (maSession === idSessionLocale && etatCourant === "STARTING") {
          afficherErreur("SERVICE_UNAVAILABLE");
        }
        return;
      }

      if (maSession !== idSessionLocale || etatCourant !== "STARTING") return;

      if (!configRep || !configRep.isConfigured) {
        api.runtime.sendMessage({ action: "openSetup" }).catch(() => {});
        reinitialiserApresAction();
        return;
      }
      if (configRep.hasPermission === false) {
        afficherErreur("PERMISSION_REQUIRED");
        return;
      }
      fournisseurActif = configRep.provider || "gemini";
      // La retouche vocale sourceText est réservée à Google Gemini (plafond 64 KiB REST)
      if (fournisseurActif !== "gemini") {
        purgerSelectionRetouche();
      } else if (texteSelectionRetouche && mesurerOctetsUtf8Local(texteSelectionRetouche) > MAX_OCTETS_SOURCE_TEXT_REST) {
        purgerSelectionRetouche();
        afficherErreur("SELECTION_TOO_LONG");
        return;
      }

      // 2. Acquisition du verrou logique multi-onglets AVANT getUserMedia (F-02)
      let verrouRep;
      try {
        verrouRep = await api.runtime.sendMessage({ action: "startAudioSession" });
      } catch {
        if (maSession === idSessionLocale && etatCourant === "STARTING") {
          afficherErreur("SERVICE_UNAVAILABLE");
        }
        return;
      }

      if (!verrouRep || !verrouRep.success) {
        if (maSession === idSessionLocale && etatCourant === "STARTING") {
          if (verrouRep && verrouRep.error === "NOT_CONFIGURED") {
            api.runtime.sendMessage({ action: "openSetup" }).catch(() => {});
            reinitialiserApresAction();
          } else {
            afficherErreur((verrouRep && verrouRep.error) || "BUSY");
          }
        }
        return;
      }

      verrouBackgroundActif = true;

      if (maSession !== idSessionLocale || etatCourant !== "STARTING") {
        libererVerrouBackground();
        return;
      }

      // 3. Capture physique in-situ du microphone (Gecko User-Gesture)
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
        libererVerrouBackground();
        afficherErreur("MIC_DENIED");
        return;
      }

      try {
        fluxAcquis = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch (errMicro) {
        if (DEBUG) console.error("[MagicVoiceScriber] Erreur getUserMedia in-situ :", errMicro);
        libererVerrouBackground();
        if (maSession === idSessionLocale && etatCourant === "STARTING") {
          afficherErreur("MIC_DENIED");
        }
        return;
      }

      if (maSession !== idSessionLocale || etatCourant !== "STARTING") {
        fluxAcquis.getTracks().forEach((p) => {
          try {
            p.stop();
          } catch {
            /* Ignorer */
          }
        });
        fluxAcquis = null;
        libererVerrouBackground();
        return;
      }

      fluxMediaLocal = fluxAcquis;
      fluxAcquis = null;

      // 4. AudioContext & AnalyserNode locaux pour animation des 5 barres
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          contexteAudioLocal = new AudioCtx();
          await reprendreAudioContextAvecTimeout(contexteAudioLocal, TIMEOUT_RESUME_AUDIO_MS);
          if (maSession !== idSessionLocale || etatCourant !== "STARTING") {
            libererAudioLocal();
            libererVerrouBackground();
            return;
          }
          if (contexteAudioLocal && fluxMediaLocal) {
            noeudSourceLocal = contexteAudioLocal.createMediaStreamSource(fluxMediaLocal);
            analyseurLocal = contexteAudioLocal.createAnalyser();
            analyseurLocal.fftSize = 128;
            analyseurLocal.smoothingTimeConstant = 0.65;
            noeudSourceLocal.connect(analyseurLocal);
            donneesFreqLocales = new Uint8Array(analyseurLocal.frequencyBinCount);
            donneesTempsLocales = new Uint8Array(analyseurLocal.fftSize);
          }
        }
      } catch (errCtx) {
        if (DEBUG) console.warn("[MagicVoiceScriber] Analyseur audio non initialisé :", errCtx);
      }

      // 5. MediaRecorder local (négociation MIME + try/catch intégral)
      tranchesAudioLocales = [];
      const candidatsMime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
      let mimeChoisi = "";
      if (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function") {
        for (const m of candidatsMime) {
          if (MediaRecorder.isTypeSupported(m)) {
            mimeChoisi = m;
            break;
          }
        }
      }

      try {
        mediaRecorderLocal = mimeChoisi
          ? new MediaRecorder(fluxMediaLocal, { mimeType: mimeChoisi })
          : new MediaRecorder(fluxMediaLocal);
      } catch {
        try {
          mediaRecorderLocal = new MediaRecorder(fluxMediaLocal);
        } catch (errRec) {
          if (DEBUG) console.error("[MagicVoiceScriber] Impossible de créer MediaRecorder :", errRec);
          libererAudioLocal();
          libererVerrouBackground();
          if (maSession === idSessionLocale && etatCourant === "STARTING") {
            afficherErreur("SERVICE_UNAVAILABLE");
          }
          return;
        }
      }

      if (!mediaRecorderLocal) {
        libererAudioLocal();
        libererVerrouBackground();
        return;
      }

      mediaRecorderLocal.addEventListener("dataavailable", (e) => {
        if (e.data && e.data.size > 0) {
          tranchesAudioLocales.push(e.data);
        }
      });

      try {
        mediaRecorderLocal.start(100);
      } catch (errStart) {
        if (DEBUG) console.error("[MagicVoiceScriber] Échec MediaRecorder.start :", errStart);
        libererAudioLocal();
        libererVerrouBackground();
        if (maSession === idSessionLocale && etatCourant === "STARTING") {
          afficherErreur("SERVICE_UNAVAILABLE");
        }
        return;
      }

      sessionDemarree = true;
      definirEtat("RECORDING");
      if (texteSelectionRetouche && tickerLiveEl) {
        const msgRetouche = t("statusEditingSelection") || "Retouche sélection…";
        tickerLiveEl.textContent = msgRetouche;
        tickerLiveEl.classList.remove("mvs-hidden");
        annoncerA11y(msgRetouche);
      }
    } catch (errInattendue) {
      if (DEBUG) console.error("[MagicVoiceScriber] Erreur inattendue demarrerDictée :", errInattendue);
      if (fluxAcquis) {
        fluxAcquis.getTracks().forEach((p) => {
          try {
            p.stop();
          } catch {
            /* Ignorer */
          }
        });
      }
      libererAudioLocal();
      libererVerrouBackground();
      if (maSession === idSessionLocale) {
        afficherErreur("SERVICE_UNAVAILABLE");
      }
    } finally {
      if (!sessionDemarree && fluxAcquis) {
        fluxAcquis.getTracks().forEach((p) => {
          try {
            p.stop();
          } catch {
            /* Ignorer */
          }
        });
      }
      demarrageEnCours = false;
    }
  }

  /**
   * Met en pause ou reprend l'enregistrement audio in-situ.
   */
  function basculerPause() {
    if (!mediaRecorderLocal) return;
    if (etatCourant === "RECORDING" && mediaRecorderLocal.state === "recording") {
      try {
        mediaRecorderLocal.pause();
        definirEtat("PAUSED");
      } catch {
        /* Ignorer */
      }
    } else if (etatCourant === "PAUSED" && mediaRecorderLocal.state === "paused") {
      try {
        mediaRecorderLocal.resume();
        definirEtat("RECORDING");
      } catch {
        /* Ignorer */
      }
    }
  }

  /**
   * Affiche brièvement la confirmation verte d'insertion réussie avant retour au repos.
   */
  function afficherSuccesInsertion() {
    const msg = t("statusInserted") || "Texte inséré au curseur ✓";
    definirEtat("DONE");
    if (tickerLiveEl) {
      tickerLiveEl.textContent = msg;
      tickerLiveEl.classList.remove("mvs-hidden");
    }
    annoncerA11y(msg);
    idTimerTransitoire = setTimeout(() => {
      idTimerTransitoire = null;
      if (etatCourant === "DONE") {
        reinitialiserApresAction();
      }
    }, 1200);
  }

  /**
   * Affiche une notice non bloquante en cas de silence HTTP 200 (M-19).
   */
  function afficherNoticeSilence() {
    const msg = t("statusNoSpeech") || "Aucune parole détectée.";
    definirEtat("THINKING");
    if (btnOndeRouge) btnOndeRouge.classList.add("mvs-hidden");
    if (timerEl) timerEl.classList.add("mvs-hidden");
    if (tickerLiveEl) {
      tickerLiveEl.textContent = msg;
      tickerLiveEl.classList.remove("mvs-hidden");
    }
    arreterKeepAlive();
    annoncerA11y(msg);
    idTimerTransitoire = setTimeout(() => {
      idTimerTransitoire = null;
      if (etatCourant === "THINKING") {
        reinitialiserApresAction();
      }
    }, 2200);
  }

  /**
   * Arrête l'enregistrement, finalise la transcription et insère le texte propre au curseur.
   */
  async function arreterEtTranscrire() {
    if (etatCourant !== "RECORDING" && etatCourant !== "PAUSED") return;
    const maSession = idSessionLocale;
    definirEtat("THINKING");

    const rec = mediaRecorderLocal;
    const tranches = tranchesAudioLocales;
    const mime = (rec && rec.mimeType) || "audio/webm";

    const blobFinal = await arreterMediaRecorderAvecTimeout(rec, tranches, mime, TIMEOUT_STOP_RECORDER_MS);
    libererAudioLocal();

    // Garde d'état post-await : ignorer toute suite si Échap/annulation a été déclenché (F-03)
    if (idSessionLocale !== maSession || etatCourant !== "THINKING") {
      purgerBlobLocal();
      libererVerrouBackground();
      return;
    }

    if (!blobFinal || blobFinal.size < 100) {
      purgerBlobLocal();
      purgerSelectionRetouche();
      libererVerrouBackground();
      afficherErreur("EMPTY_RECORDING");
      return;
    }

    dernierBlobLocal = blobFinal;
    dernierMimeTypeLocal = blobFinal.type || mime;

    let audioBase64;
    try {
      audioBase64 = await blobVersBase64Local(blobFinal);
    } catch {
      purgerBlobLocal();
      libererVerrouBackground();
      if (idSessionLocale === maSession && etatCourant === "THINKING") {
        afficherErreur("EMPTY_RECORDING");
      }
      return;
    }

    if (idSessionLocale !== maSession || etatCourant !== "THINKING") {
      purgerBlobLocal();
      libererVerrouBackground();
      return;
    }

    try {
      const payloadTranscrire = {
        action: "transcribeAudio",
        audioBase64,
        mimeType: dernierMimeTypeLocal
      };
      if (fournisseurActif === "gemini" && texteSelectionRetouche) {
        payloadTranscrire.sourceText = texteSelectionRetouche;
      }
      const rep = await api.runtime.sendMessage(payloadTranscrire);
      verrouBackgroundActif = false;

      // Garde critique : ne jamais insérer de texte après annulation Échap ou changement de session
      if (idSessionLocale !== maSession || etatCourant !== "THINKING") {
        purgerBlobLocal();
        purgerSelectionRetouche();
        demanderPurgeBackupBackground();
        return;
      }

      if (rep && rep.success) {
        purgerBlobLocal();
        const etaitRetouche = Boolean(texteSelectionRetouche && selectionRetoucheLocale);
        if (rep.text && rep.text.trim()) {
          const insere = insererTexteAuCurseur(rep.text, etaitRetouche);
          purgerSelectionRetouche();
          if (insere) {
            afficherSuccesInsertion();
          } else {
            afficherErreur("INSERT_FAILED");
          }
        } else {
          // Silence HTTP 200 (Zero Data Loss : conserver la sélection intacte si retouche)
          purgerSelectionRetouche();
          afficherNoticeSilence();
        }
      } else {
        const err = rep && rep.error ? rep.error : "SERVICE_UNAVAILABLE";
        if (!ERREURS_RECUPERABLES_RETRY.has(err)) {
          purgerBlobLocal();
          purgerSelectionRetouche();
          demanderPurgeBackupBackground();
        }
        afficherErreur(err);
      }
    } catch (err) {
      verrouBackgroundActif = false;
      libererVerrouBackground();
      if (DEBUG) console.error("[MagicVoiceScriber] Échec transcription :", err);
      if (idSessionLocale === maSession && etatCourant === "THINKING") {
        afficherErreur("SERVICE_UNAVAILABLE");
      }
    }
  }

  /**
   * Annule l'enregistrement in-situ, ferme la bannière erreur et purge intégralement l'audio en RAM.
   */
  function annulerDictée() {
    idSessionLocale += 1;
    annulerTimerTransitoire();
    libererAudioLocal();
    purgerBlobLocal();
    purgerSelectionRetouche();
    verrouBackgroundActif = false;
    if (api && api.runtime && typeof api.runtime.sendMessage === "function") {
      api.runtime.sendMessage({ action: "cancelAudioSession" }).catch(() => {});
    }
    reinitialiserApresAction();
  }

  /**
   * Réessaie la transcription sur le dernier audio capturé sans ré-enregistrer.
   */
  async function reessayerTranscription() {
    if (etatCourant !== "ERROR") return;
    if (!dernierBlobLocal || dernierBlobLocal.size < 100) {
      purgerBlobLocal();
      afficherErreur("EMPTY_RECORDING");
      return;
    }

    const maSession = ++idSessionLocale;
    definirEtat("THINKING");

    try {
      const audioBase64 = await blobVersBase64Local(dernierBlobLocal);
      if (idSessionLocale !== maSession || etatCourant !== "THINKING") {
        purgerBlobLocal();
        return;
      }

      const payloadRetry = {
        action: "transcribeAudio",
        audioBase64,
        mimeType: dernierMimeTypeLocal || "audio/webm"
      };
      if (fournisseurActif === "gemini" && texteSelectionRetouche) {
        payloadRetry.sourceText = texteSelectionRetouche;
      }
      const rep = await api.runtime.sendMessage(payloadRetry);
      verrouBackgroundActif = false;

      if (idSessionLocale !== maSession || etatCourant !== "THINKING") {
        purgerBlobLocal();
        purgerSelectionRetouche();
        demanderPurgeBackupBackground();
        return;
      }

      if (rep && rep.success) {
        purgerBlobLocal();
        const etaitRetouche = Boolean(texteSelectionRetouche && selectionRetoucheLocale);
        if (rep.text && rep.text.trim()) {
          const insere = insererTexteAuCurseur(rep.text, etaitRetouche);
          purgerSelectionRetouche();
          if (insere) {
            afficherSuccesInsertion();
          } else {
            afficherErreur("INSERT_FAILED");
          }
        } else {
          purgerSelectionRetouche();
          afficherNoticeSilence();
        }
      } else {
        const err = rep && rep.error ? rep.error : "SERVICE_UNAVAILABLE";
        if (!ERREURS_RECUPERABLES_RETRY.has(err)) {
          purgerBlobLocal();
          purgerSelectionRetouche();
          demanderPurgeBackupBackground();
        }
        afficherErreur(err);
      }
    } catch {
      verrouBackgroundActif = false;
      if (idSessionLocale === maSession && etatCourant === "THINKING") {
        afficherErreur("SERVICE_UNAVAILABLE");
      }
    }
  }

  /**
   * Affiche un message d'erreur traduit (bannière role="alert") avec bouton Réessayer si pertinent.
   * @param {string} codeErreur
   */
  function afficherErreur(codeErreur) {
    definirEtat("ERROR");
    let msg = t("errorGeneric") || "Erreur de transcription";
    if (codeErreur === "MIC_DENIED") {
      msg = t("errorMicDenied") || "Microphone non autorisé";
    } else if (codeErreur === "EMPTY_RECORDING" || codeErreur === "NO_AUDIO") {
      msg = t("errorNoAudio") || "Aucun son détecté";
    } else if (codeErreur === "UNAUTHORIZED") {
      msg = t("errorUnauthorized") || "Clé API invalide ou manquante.";
    } else if (codeErreur === "RATE_LIMITED") {
      msg = t("errorRateLimited") || "Limite d'appels atteinte";
    } else if (codeErreur === "TIMEOUT") {
      msg = t("errorTimeout") || "Délai d'attente dépassé.";
    } else if (codeErreur === "NETWORK") {
      msg = t("errorNetwork") || "Erreur réseau";
    } else if (codeErreur === "SESSION_LOST") {
      msg = t("errorSessionLost") || "Session interrompue.";
    } else if (codeErreur === "PERMISSION_REQUIRED") {
      msg = t("errorPermissionRequired") || "Autorisation réseau requise.";
    } else if (codeErreur === "INSERT_FAILED") {
      msg = t("errorInsertFailed") || "Impossible d'insérer le texte.";
    } else if (codeErreur === "SELECTION_TOO_LONG") {
      msg = t("errorSelectionTooLong") || "Sélection trop longue pour la retouche vocale.";
    } else if (codeErreur === "BUSY") {
      msg = t("errorSessionLost") || "Une autre dictée est déjà en cours.";
    }

    if (texteErreurEl) {
      texteErreurEl.textContent = msg;
    }
    if (btnReessayer) {
      const peutReessayer =
        Boolean(dernierBlobLocal && dernierBlobLocal.size >= 100) &&
        ERREURS_RECUPERABLES_RETRY.has(codeErreur);
      if (peutReessayer) {
        btnReessayer.classList.remove("mvs-hidden");
      } else {
        btnReessayer.classList.add("mvs-hidden");
      }
    }
  }

  /**
   * Réinitialise l'affichage après insertion, notice silence ou annulation.
   */
  function reinitialiserApresAction() {
    const cibleValide = estElementConnecte(elementCibleActif) ? elementCibleActif : null;
    if (!cibleValide) {
      elementCibleActif = null;
    } else if (typeof cibleValide.focus === "function") {
      try {
        cibleValide.focus();
      } catch {
        /* Ignorer */
      }
    }

    if (configLocale.caretGemEnabled && cibleValide && !estDomaineExclu()) {
      definirEtat("CARET_GEM");
    } else {
      definirEtat("HIDDEN");
    }
  }

  let dernierDeclenchementClavierMs = 0;
  let dernierBasculeDictéeMs = 0;

  /**
   * Bascule entre l'état inactif et l'enregistrement (raccourci clavier).
   * Ignore les déclenchements pendant STARTING ou THINKING (F-03).
   */
  function basculerDictéeVocale() {
    const maintenant = Date.now();
    if (maintenant - dernierBasculeDictéeMs < 350) return;
    dernierBasculeDictéeMs = maintenant;

    if (estDomaineExclu()) return;
    if (etatCourant === "STARTING" || etatCourant === "THINKING") {
      return;
    }
    if (etatCourant === "RECORDING" || etatCourant === "PAUSED") {
      arreterEtTranscrire();
    } else {
      const el = obtenirElementActifProfond() || document.activeElement;
      if (estElementEligible(el)) {
        elementCibleActif = el;
      }
      demarrerDictée();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. ÉCOUTEURS D'ÉVÉNEMENTS WEB & NAVIGATION
  // ═══════════════════════════════════════════════════════════════════════════

  let ecouteurDocsIframeAttache = false;

  /**
   * Attache le gestionnaire de raccourci clavier dans l'iframe proxy de Google Docs.
   */
  function attacherEcouteurGoogleDocs() {
    if (window.location.hostname !== "docs.google.com" || ecouteurDocsIframeAttache) return;
    try {
      const iframeProxy = document.querySelector(".docs-texteventtarget-iframe");
      if (iframeProxy) {
        const docIframe = iframeProxy.contentDocument || iframeProxy.contentWindow?.document;
        if (docIframe) {
          docIframe.addEventListener("keydown", gererRaccourciClavier, true);
          ecouteurDocsIframeAttache = true;
        }
      }
    } catch {
      /* Ignorer */
    }
  }

  /**
   * Indique si l'événement clavier provient d'un bouton interne au Shadow DOM (F-05).
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  function estCibleBoutonInterneShadow(e) {
    const chemin = typeof e.composedPath === "function" ? e.composedPath() : [];
    const boutonsInternes = [boutonGoutte, btnOndeRouge, btnPause, btnAnnuler, btnReessayer].filter(Boolean);
    for (const noeud of chemin) {
      if (!noeud) continue;
      if (boutonsInternes.includes(noeud)) return true;
      if (
        noeud.tagName === "BUTTON" &&
        racineShadow &&
        typeof racineShadow.contains === "function" &&
        racineShadow.contains(noeud)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Gestionnaire centralisé des raccourcis clavier en phase de capture (Window uniquement — M-25).
   * @param {KeyboardEvent} e
   */
  function gererRaccourciClavier(e) {
    if (!e) return;

    // 1. Vérifier la touche configurée et exclure le domaine AVANT preventDefault/stopPropagation (M-08, M-16)
    const codeAttendu = configLocale.shortcutKey === "KeyD" ? "KeyD" : "KeyS";
    // Sur macOS, utiliser exclusivement Control+Shift (MacCtrl+Shift) pour libérer Option+Shift+S (Σ).
    // Sur Windows/Linux, conserver Alt+Shift.
    const modificateurValide = estPlateformeMac()
      ? (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey)
      : (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey);

    if (modificateurValide && e.code === codeAttendu) {
      if (estDomaineExclu()) return;
      e.preventDefault();
      e.stopPropagation();
      dernierDeclenchementClavierMs = Date.now();
      basculerDictéeVocale();
      return;
    }

    // 2. Contrôles pendant la session vocale active ou erreur (F-05)
    if (e.key === "Escape") {
      if (
        etatCourant === "STARTING" ||
        etatCourant === "RECORDING" ||
        etatCourant === "PAUSED" ||
        etatCourant === "ERROR" ||
        etatCourant === "DONE"
      ) {
        e.preventDefault();
        e.stopPropagation();
        annulerDictée();
        return;
      }
    }

    if (etatCourant === "RECORDING" || etatCourant === "PAUSED") {
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Ne jamais intercepter Entrée sur un bouton interne du Shadow DOM (btnPause, btnAnnuler, etc.)
        if (estCibleBoutonInterneShadow(e)) {
          return;
        }
        // Alignement garde de frappe manuelle (parité Thunderbird)
        const saisieEnCours = Date.now() - timestampDerniereFrappeTexte < DELAI_GARDE_FRAPPE_MS;
        if (saisieEnCours) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        arreterEtTranscrire();
        return;
      }
    }

    // 3. Suivi de frappe manuelle (Ghost Mode + garde Entrée) sur champ externe
    if (
      !estCibleBoutonInterneShadow(e) &&
      typeof e.key === "string" &&
      ((e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) ||
        e.key === "Backspace" ||
        e.key === "Delete")
    ) {
      const cibleFrappe =
        (typeof e.composedPath === "function" && e.composedPath()[0]) || e.target;
      if (estElementEligible(cibleFrappe)) {
        timestampDerniereFrappeTexte = Date.now();
        if (etatCourant === "CARET_GEM") {
          activerModeFantomeFrappe();
        }
      }
    }
  }

  // Écouteur unique en capture sur window (suppression du doublon document — M-25)
  window.addEventListener("keydown", gererRaccourciClavier, true);

  // Focus sur les éléments de saisie du Web (avec résilience Shadow DOM & Google Docs)
  document.addEventListener(
    "focusin",
    (e) => {
      attacherEcouteurGoogleDocs();
      const cible = e.target;
      if (estElementEligible(cible) && !estDomaineExclu()) {
        elementCibleActif = cible;
        if (configLocale.caretGemEnabled && etatCourant === "HIDDEN") {
          definirEtat("CARET_GEM");
        }
        return;
      }

      // Repli asynchrone annulable pour les composants Shadow DOM / Angular
      if (idTimerFocusIn) clearTimeout(idTimerFocusIn);
      idTimerFocusIn = setTimeout(() => {
        idTimerFocusIn = null;
        const profond = obtenirElementActifProfond();
        if (profond && profond !== cible && estElementEligible(profond) && !estDomaineExclu()) {
          elementCibleActif = profond;
          if (configLocale.caretGemEnabled && etatCourant === "HIDDEN") {
            definirEtat("CARET_GEM");
          }
        }
      }, 50);
    },
    true
  );

  document.addEventListener(
    "focusout",
    () => {
      if (
        etatCourant === "STARTING" ||
        etatCourant === "RECORDING" ||
        etatCourant === "PAUSED" ||
        etatCourant === "THINKING" ||
        etatCourant === "ERROR"
      ) {
        return;
      }
      if (idTimerFocusOut) clearTimeout(idTimerFocusOut);
      idTimerFocusOut = setTimeout(() => {
        idTimerFocusOut = null;
        const nouveauFocus = obtenirElementActifProfond() || document.activeElement;
        if (!estElementEligible(nouveauFocus)) {
          elementCibleActif = null;
          if (etatCourant === "CARET_GEM") {
            definirEtat("HIDDEN");
          }
        }
      }, 120);
    },
    true
  );

  // Mise à jour throttlée via RAF sur scroll / redimensionnement (M-25)
  window.addEventListener("scroll", planifierPositionCSS, { passive: true });
  window.addEventListener("resize", planifierPositionCSS, { passive: true });

  // Arrêt de l'animation RAF dès que l'onglet devient masqué (M-25)
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        arreterAnimationOndes();
      } else if (etatCourant === "RECORDING") {
        demarrerAnimationOndes();
      }
    });
  }

  // Nettoyage complet en cas de fermeture ou navigation d'onglet (F-02, M-12, m-15)
  window.addEventListener("pagehide", () => {
    idSessionLocale += 1;
    if (idTimerA11y) {
      clearTimeout(idTimerA11y);
      idTimerA11y = null;
    }
    if (idTimerFocusIn) {
      clearTimeout(idTimerFocusIn);
      idTimerFocusIn = null;
    }
    if (idTimerFocusOut) {
      clearTimeout(idTimerFocusOut);
      idTimerFocusOut = null;
    }
    if (idTimerGhostTyping) {
      clearTimeout(idTimerGhostTyping);
      idTimerGhostTyping = null;
    }
    if (idRafPosition !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(idRafPosition);
      idRafPosition = null;
    }
    annulerTimerTransitoire();
    arreterDrag();
    arreterAnimationOndes();
    arreterChrono();
    arreterKeepAlive();
    libererAudioLocal();
    purgerBlobLocal();
    purgerSelectionRetouche();
    verrouBackgroundActif = false;
    if (api && api.runtime && typeof api.runtime.sendMessage === "function") {
      api.runtime.sendMessage({ action: "cancelAudioSession" }).catch(() => {});
      api.runtime.sendMessage({ action: "clearAudioBackup" }).catch(() => {});
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. ÉCOUTEURS DE MESSAGES DU SCRIPT D'ARRIÈRE-PLAN & DU STOCKAGE
  // ═══════════════════════════════════════════════════════════════════════════

  if (api && api.runtime && api.runtime.onMessage) {
    api.runtime.onMessage.addListener((message, expediteur) => {
      // Défense en profondeur (m-03)
      if (!api.runtime.id || !expediteur || expediteur.id !== api.runtime.id) return;
      if (!message || typeof message.action !== "string") return;

      if (message.action === "toggleVoicePill") {
        // Déduplication : ignorer le message redondant si keydown DOM vient de déclencher (< 700 ms)
        if (Date.now() - dernierDeclenchementClavierMs < 700) {
          return;
        }
        basculerDictéeVocale();
        return;
      }

      if (message.action === "configUpdated") {
        rechargerConfiguration();
        return;
      }

      if (message.action === "updateVoiceBars" && Array.isArray(message.bars)) {
        ciblesBarres = message.bars;
        return;
      }

      if (message.action === "updateLiveTranscript") {
        dernierTexteLive = message.fullLiveText || message.committedText || "";
        if (tickerLiveEl && dernierTexteLive) {
          tickerLiveEl.classList.remove("mvs-hidden");
          tickerLiveEl.textContent = dernierTexteLive;
        }
      }
    });
  }

  // Écouteur filtré des modifications pertinentes de storage.local (M-25)
  if (api && api.storage && api.storage.onChanged) {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes) return;
      const pertinent = Object.keys(changes).some((cle) => CLES_CONFIG_SURVEILLEES.has(cle));
      if (pertinent) {
        rechargerConfiguration();
      }
    });
  }

  /**
   * Recharge les paramètres depuis le background.
   */
  async function rechargerConfiguration() {
    try {
      const rep = await api.runtime.sendMessage({ action: "getConfig" });
      if (rep && rep.success) {
        configLocale.caretGemEnabled = Boolean(rep.caretGemEnabled);
        configLocale.sitesExclus = Array.isArray(rep.sitesExclus) ? rep.sitesExclus : [];
        configLocale.shortcutKey = rep.shortcutKey === "KeyD" ? "KeyD" : "KeyS";
        configLocale.provider = rep.provider || "gemini";
        configLocale.geminiModel = rep.geminiModel || "gemini-transcribe-1";
        fournisseurActif = configLocale.provider;
        actualiserLibelleGoutte();

        if (estDomaineExclu()) {
          if (etatCourant === "RECORDING" || etatCourant === "PAUSED" || etatCourant === "STARTING") {
            annulerDictée();
          } else {
            purgerBlobLocal();
            definirEtat("HIDDEN");
          }
        } else if (configLocale.caretGemEnabled && estElementConnecte(elementCibleActif) && etatCourant === "HIDDEN") {
          definirEtat("CARET_GEM");
        } else if (!configLocale.caretGemEnabled && etatCourant === "CARET_GEM") {
          definirEtat("HIDDEN");
        }
      }
    } catch {
      /* Ignorer */
    }
  }

  // Initialisation automatique au chargement en contexte WebExtension
  if (typeof document !== "undefined" && typeof document.createElement === "function" && typeof module === "undefined") {
    creerStructureShadowDOM();
    rechargerConfiguration();
    attacherEcouteurGoogleDocs();
    setTimeout(attacherEcouteurGoogleDocs, 500);
    setTimeout(attacherEcouteurGoogleDocs, 1500);
  }

  // Export pour les tests unitaires automatisés Node.js
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      estElementEligible,
      insererTexteAuCurseur,
      estDomaineExclu,
      obtenirElementActifProfond,
      calculerPositionWidget,
      actualiserPositionCSS,
      gererRaccourciClavier,
      definirEtat,
      creerStructureShadowDOM,
      obtenirBoutonsInternesTest: () => ({
        boutonGoutte,
        btnOndeRouge,
        btnPause,
        btnAnnuler,
        btnReessayer
      }),
      configLocale
    };
  }
})();
