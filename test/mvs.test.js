/**
 * Magic Voice Scriber — Suite de Tests Unitaires et d'Intégrité
 * ═════════════════════════════════════════════════════════════
 *
 * Vérifie :
 *   1. L'orchestrateur MVSProviders (Gemini Transcribe 1 REST/Live SMART, OpenAI/Mistral, Local Ollama/Whisper)
 *   2. Les 3 modes de voix (natural, pro, bullets) et le nettoyage des réponses
 *   3. La parité stricte des 6 locales (en, fr, es, pt, de, vi) et la couverture de tous les attributs data-i18n*
 *   4. La conformité de sécurité (Zéro innerHTML, eval, alert, DEBUG = true)
 */

"use strict";

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

require("../mvs-providers.js");
const MVSProviders = globalThis.MVSProviders;

const RACINE = path.resolve(__dirname, "..");

describe("1. MVSProviders — Utilitaires & Modes de Voix", () => {
  it("expose les 3 modes de voix (natural, pro, bullets) et génère des prompts distincts", () => {
    const pNatural = MVSProviders.construirePromptSysteme("natural");
    const pPro = MVSProviders.construirePromptSysteme("pro");
    const pBullets = MVSProviders.construirePromptSysteme("bullets");

    assert.ok(pNatural.includes("exact vocabulary"));
    assert.ok(pPro.includes("professional email"));
    assert.ok(pBullets.includes("bulleted list"));
  });

  it("nettoie les blocs markdown et guillemets parasites dans nettoyerReponseLLM", () => {
    assert.equal(MVSProviders.nettoyerReponseLLM("```text\nBonjour à tous.\n```"), "Bonjour à tous.");
    assert.equal(MVSProviders.nettoyerReponseLLM('"Rendez-vous demain à 14h."'), "Rendez-vous demain à 14h.");
    assert.equal(MVSProviders.nettoyerReponseLLM("« Texte propre »"), "Texte propre");
    // Préserver les guillemets français internes
    assert.equal(
      MVSProviders.nettoyerReponseLLM("« Bonjour » et « merci »"),
      "« Bonjour » et « merci »"
    );
  });

  it("normalise correctement les endpoints STT et Chat OpenAI", () => {
    assert.equal(
      MVSProviders.construireEndpointSTT("https://api.openai.com"),
      "https://api.openai.com/v1/audio/transcriptions"
    );
    assert.equal(
      MVSProviders.construireEndpointSTT("http://localhost:8000/v1/"),
      "http://localhost:8000/v1/audio/transcriptions"
    );
    assert.equal(
      MVSProviders.construireEndpointChat("https://api.mistral.ai"),
      "https://api.mistral.ai/v1/chat/completions"
    );
    assert.equal(
      MVSProviders.construireEndpointChat("http://localhost:11434/v1"),
      "http://localhost:11434/v1/chat/completions"
    );
  });

  it("calcule des patterns d'origine WebExtension valides sans numéro de port", () => {
    assert.equal(
      MVSProviders.obtenirPatternOrigine("mistral"),
      "https://api.mistral.ai/*"
    );
    assert.equal(
      MVSProviders.obtenirPatternOrigine("gemini"),
      "https://generativelanguage.googleapis.com/*"
    );
    assert.equal(
      MVSProviders.obtenirPatternOrigine("openai", { openaiPreset: "mistral" }),
      "https://api.mistral.ai/*"
    );
    assert.equal(
      MVSProviders.obtenirPatternOrigine("local", { localLlmUrl: "http://localhost:11434" }),
      "http://localhost/*"
    );
    assert.deepEqual(
      MVSProviders.obtenirPatternsOrigines("mistral"),
      ["https://api.mistral.ai/*"]
    );
    assert.deepEqual(
      MVSProviders.obtenirPatternsOrigines("openai", { openaiPreset: "mistral" }),
      ["https://api.mistral.ai/*"]
    );
    assert.equal(
      MVSProviders.obtenirPatternOrigine("openai", { openaiPreset: "groq" }).includes("groq.com"),
      false
    );
    assert.deepEqual(
      MVSProviders.obtenirPatternsOrigines("local", { localSttUrl: "http://localhost:8000" }),
      ["http://localhost/*"]
    );
  });

  it("valide strictement les URLs d'endpoint (anti-SSRF et bypass loopback)", () => {
    assert.equal(MVSProviders.validerUrlEndpoint("https://api.openai.com").valide, true);
    assert.equal(MVSProviders.validerUrlEndpoint("http://localhost:8000").valide, true);
    assert.equal(MVSProviders.validerUrlEndpoint("http://127.0.0.1:8000").valide, true);
    assert.equal(MVSProviders.validerUrlEndpoint("http://[::1]:8000").valide, true);
    assert.equal(MVSProviders.estUrlLoopback("http://localhost:8000"), true);
    assert.equal(MVSProviders.estUrlLoopback("https://localhost.evil.com"), false);
    assert.equal(MVSProviders.estUrlLoopback("https://127.0.0.1.evil.com"), false);
    assert.equal(MVSProviders.validerUrlEndpoint("http://example.com").valide, false);
    assert.equal(MVSProviders.validerUrlEndpoint("http://user:pass@localhost:8000").valide, false);
    assert.equal(MVSProviders.validerUrlEndpoint("http://169.254.169.254/latest/meta-data").valide, false);
    assert.equal(MVSProviders.validerUrlEndpoint("https://169.254.169.254").valide, false);
    assert.equal(MVSProviders.validerUrlEndpoint("http://[::ffff:169.254.169.254]").valide, false);
    assert.equal(MVSProviders.validerUrlEndpoint("http://metadata.google.internal").valide, false);
    assert.equal(MVSProviders.validerUrlEndpoint("file:///etc/passwd").valide, false);
  });

  it("rejette proprement un Base64 corrompu dans base64VersUint8Array", () => {
    assert.throws(() => MVSProviders.base64VersUint8Array("!!!invalide!!!"), /INVALID_PAYLOAD/);
  });

  it("valide estConfigure pour le Trio (Gemini par défaut, Mistral, Local)", () => {
    assert.equal(MVSProviders.estConfigure({ geminiApiKey: "AIzaKey" }), true);
    assert.equal(MVSProviders.estConfigure({}), false);
    assert.equal(MVSProviders.estConfigure({ provider: "gemini", geminiApiKey: "AIzaKey" }), true);
    assert.equal(MVSProviders.estConfigure({ provider: "gemini", geminiApiKey: "" }), false);
    assert.equal(MVSProviders.estConfigure({ provider: "mistral", mistralApiKey: "key" }), true);
    assert.equal(MVSProviders.estConfigure({ provider: "mistral", mistralApiKey: "" }), false);
    // Isolation stricte : les clés d'autres fournisseurs ne valident jamais Mistral
    assert.equal(MVSProviders.estConfigure({ provider: "mistral", sttApiKey: "gsk_x", llmApiKey: "sk_y", apiKey: "legacy" }), false);
    assert.equal(MVSProviders.estConfigure({ provider: "local", localSttUrl: "http://localhost:8000" }), true);
    assert.equal(MVSProviders.estConfigure({ provider: "local", localSttUrl: "" }), false);
    assert.equal(MVSProviders.estConfigure({ provider: "local", localSttUrl: "http://169.254.169.254" }), false);
  });

  it("construit la configuration WebSocket Gemini Transcribe Live 1 (v1beta) en mode SMART sans systemInstruction", () => {
    const urlWs = MVSProviders.obtenirUrlWebSocketGeminiLive("CLE_TEST");
    assert.ok(urlWs.startsWith("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta."));
    assert.ok(urlWs.includes("key=CLE_TEST"));

    const setup = MVSProviders.construireSetupGeminiLive();
    assert.equal(setup.setup.model, "models/gemini-transcribe-live-1");
    assert.equal(setup.setup.inputAudioTranscription.mode, "SMART");
    assert.equal(setup.setup.inputAudioTranscription.customVocabulary, undefined);
    assert.equal(setup.setup.realtimeInputConfig.automaticActivityDetection.disabled, true);
    assert.equal(setup.setup.systemInstruction, undefined);

    // Injection conditionnelle du vocabulaire personnalisé (nettoyé et dédupliqué)
    const setupVocab = MVSProviders.construireSetupGeminiLive({
      customVocabulary: ["MTFK", "mtfk", "Qualiopi"]
    });
    assert.deepEqual(setupVocab.setup.inputAudioTranscription.customVocabulary, ["MTFK", "Qualiopi"]);
  });

  it("concatène proprement les segments de dictée en direct dans assemblerSegmentsLive", () => {
    assert.equal(MVSProviders.assemblerSegmentsLive("", "Bonjour"), "Bonjour");
    assert.equal(MVSProviders.assemblerSegmentsLive("Bonjour", ""), "Bonjour");
    assert.equal(
      MVSProviders.assemblerSegmentsLive("Bonjour", "tout le monde"),
      "Bonjour tout le monde"
    );
    assert.equal(
      MVSProviders.assemblerSegmentsLive("Bonjour", ", comment allez-vous ?"),
      "Bonjour, comment allez-vous ?"
    );
    assert.equal(
      MVSProviders.assemblerSegmentsLive("Test", ". Suite de phrase"),
      "Test. Suite de phrase"
    );
  });

  it("gère les retours cumulatifs et incrémentaux sans duplication dans fusionnerSegmentFinal", () => {
    // 1. Initialisation
    assert.equal(MVSProviders.fusionnerSegmentFinal("", "Bonjour Fred"), "Bonjour Fred");
    assert.equal(MVSProviders.fusionnerSegmentFinal("Bonjour Fred", ""), "Bonjour Fred");

    // 2. Mode cumulatif de l'API (le nouveau segment englobe le texte précédent)
    assert.equal(
      MVSProviders.fusionnerSegmentFinal("Bonjour", "Bonjour Fred, voici les documents."),
      "Bonjour Fred, voici les documents."
    );

    // 3. Écho tardif d'une fin de phrase (frontière de mot + ponctuation forte)
    assert.equal(
      MVSProviders.fusionnerSegmentFinal("Bonjour Fred, voici les documents.", "documents."),
      "Bonjour Fred, voici les documents."
    );

    // 3bis. Redites orales légitimes ou suffixes lexicaux préservés (m-10)
    assert.equal(MVSProviders.fusionnerSegmentFinal("Oui", "oui"), "Oui oui");
    assert.equal(MVSProviders.fusionnerSegmentFinal("Nous partons", "tons"), "Nous partons tons");

    // 4. Incrémental pur avec espace ou ponctuation
    assert.equal(
      MVSProviders.fusionnerSegmentFinal("Bonjour Fred", "voici les documents."),
      "Bonjour Fred voici les documents."
    );
    assert.equal(
      MVSProviders.fusionnerSegmentFinal("Bonjour Fred", ", voici les documents."),
      "Bonjour Fred, voici les documents."
    );
  });

  it("normalise correctement les identifiants de modèles Mistral Voxtral 3", () => {
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-small-transcribe-3-0"),
      "voxtral-small-transcribe-3-0"
    );
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-mini-transcribe-3-0"),
      "voxtral-mini-transcribe-3-0"
    );
    // Rétro-compatibilité et conversion transparente des alias
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-small-transcribe-latest"),
      "voxtral-small-transcribe-3-0"
    );
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-small-transcribe-3"),
      "voxtral-small-transcribe-3-0"
    );
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-mini-transcribe-latest"),
      "voxtral-mini-transcribe-3-0"
    );
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-mini-latest"),
      "voxtral-mini-transcribe-3-0"
    );
    assert.equal(
      MVSProviders.normaliserModeleMistral("voxtral-mini-transcribe-3"),
      "voxtral-mini-transcribe-3-0"
    );
    assert.equal(MVSProviders.normaliserModeleMistral(""), "voxtral-small-transcribe-3-0");
    assert.equal(MVSProviders.normaliserModeleMistral(undefined), "voxtral-small-transcribe-3-0");
    assert.equal(MVSProviders.normaliserModeleMistral("modele-inconnu"), "voxtral-small-transcribe-3-0");
  });

  it("normalise correctement les identifiants Gemini Transcribe 1 et migre les anciens 3.5", () => {
    assert.equal(MVSProviders.normaliserModeleGemini("gemini-transcribe-1"), "gemini-transcribe-1");
    assert.equal(MVSProviders.normaliserModeleGemini("gemini-transcribe-live-1"), "gemini-transcribe-live-1");
    assert.equal(MVSProviders.normaliserModeleGemini("models/gemini-transcribe-1"), "gemini-transcribe-1");
    assert.equal(MVSProviders.normaliserModeleGemini("gemini-3.5-transcribe"), "gemini-transcribe-1");
    assert.equal(MVSProviders.normaliserModeleGemini("gemini-3.5-transcribe-live"), "gemini-transcribe-live-1");
    assert.equal(MVSProviders.normaliserModeleGemini("", "gemini-transcribe-1"), "gemini-transcribe-1");
    assert.equal(MVSProviders.normaliserModeleGemini("inconnu", "gemini-transcribe-live-1"), "gemini-transcribe-live-1");
  });

  it("normalise, déduplique (casse préservée) et plafonne à 1 000 le vocabulaire Gemini", () => {
    assert.deepEqual(MVSProviders.normaliserVocabulaireGemini(""), []);
    assert.deepEqual(MVSProviders.normaliserVocabulaireGemini(null), []);
    assert.deepEqual(
      MVSProviders.normaliserVocabulaireGemini(" MTFK , mtfk ; Qualiopi\nOdoo\r\nqualiopi \n "),
      ["MTFK", "Qualiopi", "Odoo"]
    );
    assert.deepEqual(
      MVSProviders.normaliserVocabulaireGemini(["Kubernetes", "kubernetes", "  BigQuery  ", ""]),
      ["Kubernetes", "BigQuery"]
    );

    const tropDeTermes = Array.from({ length: 1050 }, (_, i) => `Terme_${i + 1}`);
    const borne = MVSProviders.normaliserVocabulaireGemini(tropDeTermes);
    assert.equal(borne.length, 1000);
    assert.equal(borne[0], "Terme_1");
    assert.equal(borne[999], "Terme_1000");
  });
});

describe("2. MVSProviders — Pipelines Gemini, OpenAI/Mistral & Local (Mock Fetch)", () => {
  it("exécute le pipeline Gemini Transcribe 1 en une passe avec mode SMART (sans prompt texte ni temperature)", async () => {
    const fetchOriginal = globalThis.fetch;
    let urlAppelee = "";
    let corpsEnvoye = null;

    globalThis.fetch = async (url, options) => {
      urlAppelee = url;
      corpsEnvoye = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [{ text: "Bonjour, voici le rapport final." }]
                }
              }
            ]
          };
        }
      };
    };

    try {
      const res = await MVSProviders.transcrire(
        {
          provider: "gemini",
          geminiApiKey: "AIzaTestKey",
          geminiModel: "gemini-transcribe-1"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "natural"
      );

      assert.equal(res.success, true);
      assert.equal(res.text, "Bonjour, voici le rapport final.");
      assert.ok(urlAppelee.includes("models/gemini-transcribe-1:generateContent"));
      assert.equal(corpsEnvoye.generationConfig.audioTranscriptionConfig.mode, "SMART");
      assert.equal(corpsEnvoye.generationConfig.audioTranscriptionConfig.customVocabulary, undefined);
      assert.equal(corpsEnvoye.generationConfig.temperature, undefined);
      assert.equal(corpsEnvoye.contents[0].parts.length, 1);
      assert.ok(corpsEnvoye.contents[0].parts[0].inlineData);

      // Rétro-compatibilité : un profil stocké avec gemini-3.5-transcribe est migré vers gemini-transcribe-1
      // et un vocabulaire personnalisé non vide est injecté dans audioTranscriptionConfig.customVocabulary
      await MVSProviders.transcrire(
        {
          provider: "gemini",
          geminiApiKey: "AIzaTestKey",
          geminiModel: "gemini-3.5-transcribe",
          geminiCustomVocabulary: ["Karukera", "karukera", "Odoo"]
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "natural"
      );
      assert.ok(urlAppelee.includes("models/gemini-transcribe-1:generateContent"));
      assert.deepEqual(
        corpsEnvoye.generationConfig.audioTranscriptionConfig.customVocabulary,
        ["Karukera", "Odoo"]
      );
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("parse correctement le format ASR dédié de gemini-transcribe-1 (part.audioTranscription.text)", async () => {
    const fetchOriginal = globalThis.fetch;

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    audioTranscription: {
                      text: "Bonjour, ceci est un test de dictée vocale."
                    }
                  }
                ],
                role: "model"
              },
              finishReason: "STOP",
              index: 0
            }
          ]
        };
      }
    });

    try {
      const res = await MVSProviders.transcrire(
        {
          provider: "gemini",
          geminiApiKey: "AIzaTestKey",
          geminiModel: "gemini-transcribe-1"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );

      assert.equal(res.success, true);
      assert.equal(res.text, "Bonjour, ceci est un test de dictée vocale.");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("préserve les guillemets d'une sortie ASR brute gemini-transcribe-1 (sans nettoyerReponseLLM)", async () => {
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [{ audioTranscription: { text: "« Bonjour Fred »" } }]
              },
              finishReason: "STOP"
            }
          ]
        };
      }
    });
    try {
      const res = await MVSProviders.transcrire(
        { provider: "gemini", geminiApiKey: "AIzaTestKey", geminiModel: "gemini-transcribe-1" },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );
      assert.equal(res.success, true);
      assert.equal(res.text, "« Bonjour Fred »");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("gère gracieusement le silence sans jeter de fausse erreur SERVICE_UNAVAILABLE (finishReason STOP sans content)", async () => {
    const fetchOriginal = globalThis.fetch;

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              finishReason: "STOP",
              index: 0
            }
          ]
        };
      }
    });

    try {
      const res = await MVSProviders.transcrire(
        {
          provider: "gemini",
          geminiApiKey: "AIzaTestKey",
          geminiModel: "gemini-transcribe-1"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );

      assert.equal(res.success, true);
      assert.equal(res.text, "");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("exécute le pipeline en 2 étapes (STT Whisper + LLM Mistral/OpenAI)", async () => {
    const fetchOriginal = globalThis.fetch;
    const appels = [];

    globalThis.fetch = async (url) => {
      appels.push(url);
      if (url.includes("/audio/transcriptions")) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { text: "euh je veux envoyer trois non quatre pommes" };
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: { content: "Je veux envoyer quatre pommes." }
              }
            ]
          };
        }
      };
    };

    try {
      const res = await MVSProviders.transcrire(
        {
          provider: "openai",
          openaiPreset: "mistral",
          sttBaseUrl: "https://api.groq.com/openai",
          sttApiKey: "gsk_test",
          sttModel: "whisper-large-v3-turbo",
          llmBaseUrl: "https://api.mistral.ai",
          llmApiKey: "mistral_test",
          llmModel: "mistral-small-latest"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "pro"
      );

      assert.equal(res.success, true);
      assert.equal(res.text, "Je veux envoyer quatre pommes.");
      assert.equal(appels.length, 2);
      assert.ok(appels[0].includes("/audio/transcriptions"));
      assert.ok(appels[1].includes("/chat/completions"));
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("garantit l'absence de ?key= dans l'URL Gemini et transmet la clé par en-tête x-goog-api-key", async () => {
    const fetchOriginal = globalThis.fetch;
    let urlRequete = "";
    let headersRequete = null;

    globalThis.fetch = async (url, options) => {
      urlRequete = url;
      headersRequete = options && options.headers;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [{ audioTranscription: { text: "Texte test" } }],
                  role: "model"
                },
                finishReason: "STOP",
                index: 0
              }
            ]
          };
        }
      };
    };

    try {
      const res = await MVSProviders.transcrire(
        {
          provider: "gemini",
          geminiApiKey: "AIzaSecretKey123",
          geminiModel: "gemini-transcribe-1"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );

      assert.equal(res.success, true);
      assert.ok(!urlRequete.includes("?key="), "L'URL ne doit jamais contenir ?key=");
      assert.equal(headersRequete["x-goog-api-key"], "AIzaSecretKey123");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("isole strictement les clés STT et LLM en présence d'origines différentes (sécurité cross-domain)", async () => {
    const fetchOriginal = globalThis.fetch;
    const authHeaders = [];

    globalThis.fetch = async (url, options) => {
      authHeaders.push({ url, auth: options && options.headers && options.headers.Authorization });
      if (url.includes("/audio/transcriptions")) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { text: "texte brut" };
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { choices: [{ message: { content: "Texte final." } }] };
        }
      };
    };

    try {
      await MVSProviders.transcrire(
        {
          provider: "openai",
          sttBaseUrl: "https://stt.example.com",
          sttApiKey: "key-stt-only",
          sttModel: "whisper-1",
          llmBaseUrl: "https://llm.other-domain.com",
          llmApiKey: "key-llm-only",
          llmModel: "gpt-4o-mini"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "pro"
      );

      assert.equal(authHeaders[0].auth, "Bearer key-stt-only");
      assert.equal(authHeaders[1].auth, "Bearer key-llm-only");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("exécute le pipeline Mistral Voxtral 3 (session realtime et transcription REST avec sélection de modèle)", async () => {
    const fetchOriginal = globalThis.fetch;
    let dernierModelEnvoye = "";
    let derniereLangueEnvoyee = undefined;

    globalThis.fetch = async (url, options) => {
      if (url.includes("/v1/client/sessions")) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              client_secret: "rt_test_token_123",
              purpose: "realtime"
            };
          }
        };
      }
      if (url.includes("/v1/audio/transcriptions")) {
        if (options && options.body && typeof options.body.get === "function") {
          dernierModelEnvoye = options.body.get("model");
          derniereLangueEnvoyee = options.body.get("language");
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              text: "Bonjour, ceci est une dictée Mistral Voxtral."
            };
          }
        };
      }
      return { ok: false, status: 404 };
    };

    try {
      const token = await MVSProviders.FournisseurMistral.obtenirSessionRealtime("CLE_MISTRAL");
      assert.equal(token, "rt_test_token_123");

      // 2. URL WebSocket
      const wsUrl = MVSProviders.FournisseurMistral.obtenirUrlWebSocketRealtime("rt_test_token_123");
      assert.ok(wsUrl.includes("wss://api.mistral.ai/v1/audio/transcriptions/realtime"));
      assert.ok(wsUrl.includes("client_secret=rt_test_token_123"));

      // 3. Transcription REST par défaut (Voxtral Small SOTA, auto-détection langue)
      const resDefaut = await MVSProviders.transcrire(
        {
          provider: "mistral",
          mistralApiKey: "CLE_MISTRAL"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );
      assert.equal(resDefaut.success, true);
      assert.equal(resDefaut.text, "Bonjour, ceci est une dictée Mistral Voxtral.");
      assert.equal(dernierModelEnvoye, "voxtral-small-transcribe-3-0");
      assert.equal(derniereLangueEnvoyee, null);

      // 3bis. Isolation stricte : refus si seule sttApiKey/llmApiKey est fournie
      await assert.rejects(
        () => MVSProviders.transcrire(
          { provider: "mistral", sttApiKey: "autre_cle", llmApiKey: "autre_cle_2" },
          "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
          "audio/wav",
          "natural"
        ),
        /UNAUTHORIZED/
      );

      // 4. Transcription REST avec option rapide Mini et langue optionnelle explicite
      await MVSProviders.transcrire(
        {
          provider: "mistral",
          mistralApiKey: "CLE_MISTRAL",
          mistralModel: "voxtral-mini-transcribe-3-0",
          mistralLanguage: "en"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );
      assert.equal(dernierModelEnvoye, "voxtral-mini-transcribe-3-0");
      assert.equal(derniereLangueEnvoyee, "en");

      // 5. Rétro-compatibilité avec ancien modèle voxtral-mini-latest
      await MVSProviders.transcrire(
        {
          provider: "mistral",
          mistralApiKey: "CLE_MISTRAL",
          mistralModel: "voxtral-mini-latest"
        },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/wav",
        "natural"
      );
      assert.equal(dernierModelEnvoye, "voxtral-mini-transcribe-3-0");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("exécute le Mode Local en 1 passe par défaut (STT seul, sans appel LLM :11434)", async () => {
    const fetchOriginal = globalThis.fetch;
    const appels = [];

    globalThis.fetch = async (url) => {
      appels.push(url);
      if (url.includes("/audio/transcriptions")) {
        return { ok: true, status: 200, async json() { return { text: "Dictée locale propre." }; } };
      }
      return { ok: true, status: 200, async json() { return { choices: [{ message: { content: "Nettoyé LLM." } }] }; } };
    };

    try {
      const res1Passe = await MVSProviders.transcrire(
        { provider: "local", localSttUrl: "http://localhost:8000", localLlmUrl: "" },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "natural"
      );
      assert.equal(res1Passe.success, true);
      assert.equal(res1Passe.text, "Dictée locale propre.");
      assert.equal(appels.length, 1);
      assert.ok(appels[0].includes("localhost:8000/v1/audio/transcriptions"));

      // LLM optionnel uniquement si localLlmUrl est explicitement renseigné
      appels.length = 0;
      const res2Passes = await MVSProviders.transcrire(
        { provider: "local", localSttUrl: "http://localhost:8000", localLlmUrl: "http://localhost:11434" },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "natural"
      );
      assert.equal(res2Passes.success, true);
      assert.equal(res2Passes.text, "Nettoyé LLM.");
      assert.equal(appels.length, 2);
      assert.ok(appels[1].includes("localhost:11434/v1/chat/completions"));
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("retourne { success: true, text: '' } sur silence HTTP 200 en STT Local", async () => {
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return { text: "" }; } });
    try {
      const res = await MVSProviders.transcrire(
        { provider: "local", localSttUrl: "http://localhost:8000" },
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        "audio/webm",
        "natural"
      );
      assert.deepEqual(res, { success: true, text: "" });
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("valide la méthode testerConnexion pour Mistral (REST), Gemini, OpenAI et Local sans faux positifs", async () => {
    const fetchOriginal = globalThis.fetch;
    const urlsTestees = [];

    globalThis.fetch = async (url) => {
      urlsTestees.push(url);
      if (url.includes("api.mistral.ai")) {
        return { ok: true, status: 200, async json() { return { data: [] }; } };
      }
      if (url.includes("googleapis.com")) {
        return { ok: true, status: 200, async json() { return { models: [] }; } };
      }
      if (url.includes("openai.com")) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: "Bonjour, test de connexion." } }] };
          }
        };
      }
      if (url.includes("localhost:8000")) {
        return { ok: true, status: 200, async json() { return { data: [] }; } };
      }
      if (url.includes("localhost:9999")) {
        return { ok: false, status: 500, async json() { return {}; } };
      }
      throw new TypeError("Failed to fetch");
    };

    try {
      const resMistral = await MVSProviders.testerConnexion({
        provider: "mistral",
        mistralApiKey: "mis_test_key"
      });
      assert.equal(resMistral.success, true);
      assert.ok(urlsTestees.some((u) => u.includes("api.mistral.ai/v1/models")));

      const resMistralSansCle = await MVSProviders.testerConnexion({
        provider: "mistral",
        sttApiKey: "autre_cle"
      });
      assert.equal(resMistralSansCle.success, false);
      assert.equal(resMistralSansCle.message, "UNAUTHORIZED");

      const resGemini = await MVSProviders.testerConnexion({
        provider: "gemini",
        geminiApiKey: "AIzaTestKey"
      });
      assert.equal(resGemini.success, true);

      const resOpenai = await MVSProviders.testerConnexion({
        provider: "openai",
        llmApiKey: "sk-test",
        sttApiKey: "sk-test",
        llmBaseUrl: "https://api.openai.com",
        sttBaseUrl: "https://api.openai.com"
      });
      assert.equal(resOpenai.success, true);

      const resLocal = await MVSProviders.testerConnexion({
        provider: "local",
        localSttUrl: "http://localhost:8000"
      });
      assert.equal(resLocal.success, true);

      const resLocalHttp500 = await MVSProviders.testerConnexion({
        provider: "local",
        localSttUrl: "http://localhost:9999"
      });
      assert.equal(resLocalHttp500.success, false);

      const resLocalCatch = await MVSProviders.testerConnexion({
        provider: "local",
        localSttUrl: "http://localhost:8765"
      });
      assert.equal(resLocalCatch.success, false);
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });
});

describe("3. Internationalisation (Parité des 6 langues & Zéro texte en dur)", () => {
  const LOCALES = ["en", "fr", "es", "pt", "de", "vi"];

  it("possède exactement les mêmes clés dans les 6 locales et aucune chaîne vide", () => {
    const dicEn = JSON.parse(
      fs.readFileSync(path.join(RACINE, "_locales/en/messages.json"), "utf8")
    );
    const clesRef = Object.keys(dicEn).sort();
    assert.ok(clesRef.length >= 60, "Le dictionnaire de référence doit être complet");

    for (const code of LOCALES) {
      const chemin = path.join(RACINE, `_locales/${code}/messages.json`);
      assert.ok(fs.existsSync(chemin), `Fichier manquant pour la locale ${code}`);
      const dic = JSON.parse(fs.readFileSync(chemin, "utf8"));
      const cles = Object.keys(dic).sort();

      assert.deepEqual(cles, clesRef, `Parité des clés rompue dans la locale '${code}'`);

      for (const cle of cles) {
        assert.ok(
          dic[cle] && typeof dic[cle].message === "string" && dic[cle].message.trim().length > 0,
          `Message vide pour la clé '${cle}' dans la locale '${code}'`
        );
      }
    }
  });

  it("couvre tous les attributs data-i18n* utilisés dans options.html, popup.html et setup.html", () => {
    const dicEn = JSON.parse(
      fs.readFileSync(path.join(RACINE, "_locales/en/messages.json"), "utf8")
    );
    const fichiersHtml = [
      path.join(RACINE, "options/options.html"),
      path.join(RACINE, "popup/popup.html"),
      path.join(RACINE, "setup/setup.html")
    ];

    const regexAttr = /data-i18n(?:-[a-z-]+)?="([^"]+)"/g;
    for (const fichier of fichiersHtml) {
      const contenu = fs.readFileSync(fichier, "utf8");
      let match;
      while ((match = regexAttr.exec(contenu)) !== null) {
        const cle = match[1];
        assert.ok(
          Object.prototype.hasOwnProperty.call(dicEn, cle),
          `Clé i18n '${cle}' référencée dans ${path.basename(fichier)} mais absente de messages.json`
        );
      }
    }
  });
});

describe("4. Sécurité DOM, CSP & Garde-fou DEBUG (Règles 11, 12, 14)", () => {
  const fichiersJs = [
    "background.js",
    "mvs-providers.js",
    "content/content-injected.js",
    "popup/popup.js",
    "setup/setup.js",
    "options/options.js"
  ];

  it("n'utilise jamais innerHTML, outerHTML, insertAdjacentHTML, eval, alert, confirm ou prompt", () => {
    const patternsInterdits = [
      /\.\s*innerHTML\b/,
      /\.\s*outerHTML\b/,
      /\.\s*insertAdjacentHTML\b/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
      /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/
    ];

    for (const rel of fichiersJs) {
      const src = fs.readFileSync(path.join(RACINE, rel), "utf8");
      for (const regex of patternsInterdits) {
        assert.equal(
          regex.test(src),
          false,
          `Pattern interdit ${regex} détecté dans ${rel}`
        );
      }
    }
  });

  it("maintient DEBUG = false dans tous les scripts", () => {
    const regexDebugTrue = /(?:const|let|var)?\s*DEBUG\s*=\s*true/;
    for (const rel of fichiersJs) {
      const src = fs.readFileSync(path.join(RACINE, rel), "utf8");
      assert.equal(
        regexDebugTrue.test(src),
        false,
        `DEBUG = true détecté dans ${rel}`
      );
    }
  });

  it("respecte le principe du moindre privilège pour les host_permissions (Trio Champion uniquement)", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(RACINE, "manifest.json"), "utf8"));
    const hosts = manifest.host_permissions || [];
    const optionalHosts = manifest.optional_host_permissions || [];
    const allHosts = [...hosts, ...optionalHosts];
    assert.equal(hosts.includes("https://api.openai.com/*"), false, "api.openai.com ne doit pas figurer dans manifest.json");
    assert.equal(hosts.includes("https://api.groq.com/*"), false, "api.groq.com ne doit pas figurer dans manifest.json");
    assert.equal(hosts.includes("https://generativelanguage.googleapis.com/*"), true, "Gemini doit figurer dans host_permissions");
    assert.equal(hosts.includes("https://api.mistral.ai/*"), true, "Mistral doit figurer dans host_permissions");
    assert.equal(allHosts.includes("http://localhost/*"), true, "Localhost doit figurer dans host_permissions ou optional_host_permissions");
    assert.deepEqual(
      manifest.browser_specific_settings?.gecko?.data_collection_permissions?.required,
      ["personalCommunications"],
      "data_collection_permissions doit refléter la transmission audio BYOK"
    );
    assert.equal(manifest.version, "1.4.0", "La version du manifest doit être 1.4.0");
  });
});

describe("5. Injection Universelle, Éligibilité des Champs & Résilience Clavier", () => {
  // Mock léger d'environnement DOM pour tester content-injected.js
  const mockDocument = {
    activeElement: null,
    location: { hostname: "example.com" },
    querySelector: () => null,
    addEventListener: () => {},
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      setAttribute: () => {},
      getAttribute: () => null,
      appendChild: () => {},
      classList: { add: () => {}, remove: () => {} },
      style: {}
    })
  };

  class MockHTMLElement {
    constructor(tagName, attributes = {}) {
      this.tagName = tagName.toUpperCase();
      this.attributes = attributes;
      this.disabled = Boolean(attributes.disabled);
      this.readOnly = Boolean(attributes.readonly);
      this.value = attributes.value || "";
      this.selectionStart = attributes.selectionStart ?? this.value.length;
      this.selectionEnd = attributes.selectionEnd ?? this.selectionStart;
      this.isContentEditable = Boolean(attributes.isContentEditable);
      this.dispatchedEvents = [];
    }

    getAttribute(nom) {
      return this.attributes[nom] || null;
    }

    closest(selecteur) {
      if (this.attributes.inDisabledFieldset && selecteur === "fieldset:disabled") {
        return {};
      }
      return null;
    }

    focus() {}

    dispatchEvent(ev) {
      this.dispatchedEvents.push(ev);
      return true;
    }
  }

  // Configuration de l'environnement global simulé
  const globalDocOriginal = globalThis.document;
  const globalWinOriginal = globalThis.window;
  const globalHTMLInputElementOriginal = globalThis.HTMLInputElement;
  const globalHTMLTextAreaElementOriginal = globalThis.HTMLTextAreaElement;
  const globalInputEventOriginal = globalThis.InputEvent;
  const globalEventOriginal = globalThis.Event;

  globalThis.window = {
    location: { hostname: "example.com" },
    addEventListener: () => {},
    innerWidth: 1024,
    innerHeight: 768
  };
  globalThis.document = mockDocument;
  globalThis.HTMLElement = MockHTMLElement;
  globalThis.HTMLInputElement = class extends MockHTMLElement {};
  globalThis.HTMLTextAreaElement = class extends MockHTMLElement {};
  globalThis.InputEvent = class {
    constructor(type, init = {}) {
      this.type = type;
      this.data = init.data;
      this.inputType = init.inputType;
      this.bubbles = Boolean(init.bubbles);
    }
  };
  globalThis.Event = class {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
    }
  };

  const contentModule = require("../content/content-injected.js");

  it("exclut strictement les champs de mot de passe, readonly, disabled et fieldset désactivé", () => {
    const inputPwd = new globalThis.HTMLInputElement("input", { type: "password" });
    const inputReadonly = new globalThis.HTMLInputElement("input", { type: "text", readonly: true });
    const inputDisabled = new globalThis.HTMLInputElement("input", { type: "text", disabled: true });
    const inputInFieldset = new globalThis.HTMLInputElement("input", { type: "text", inDisabledFieldset: true });
    const divAriaReadonly = new MockHTMLElement("div", { isContentEditable: true, "aria-readonly": "true" });
    const contentEditableFalse = new MockHTMLElement("div", { contenteditable: "false" });

    assert.equal(contentModule.estElementEligible(inputPwd), false);
    assert.equal(contentModule.estElementEligible(inputReadonly), false);
    assert.equal(contentModule.estElementEligible(inputDisabled), false);
    assert.equal(contentModule.estElementEligible(inputInFieldset), false);
    assert.equal(contentModule.estElementEligible(divAriaReadonly), false);
    assert.equal(contentModule.estElementEligible(contentEditableFalse), false);

    // Attributs autocomplete sensibles (carte bancaire, mots de passe, OTP — M-16)
    const champsSensibles = [
      new globalThis.HTMLInputElement("input", { type: "text", autocomplete: "cc-number" }),
      new globalThis.HTMLInputElement("input", { type: "text", autocomplete: "section-billing cc-csc" }),
      new globalThis.HTMLInputElement("input", { type: "text", autocomplete: "cc-exp" }),
      new globalThis.HTMLInputElement("input", { type: "text", autocomplete: "current-password" }),
      new globalThis.HTMLInputElement("input", { type: "text", autocomplete: "new-password" }),
      new globalThis.HTMLInputElement("input", { type: "text", autocomplete: "one-time-code" })
    ];
    for (const champ of champsSensibles) {
      assert.equal(contentModule.estElementEligible(champ), false);
    }
  });

  it("autorise les champs text, search, email, textarea, contenteditable et Google Docs", () => {
    const inputText = new globalThis.HTMLInputElement("input", { type: "text" });
    const inputEmail = new globalThis.HTMLInputElement("input", { type: "email" });
    const inputSearch = new globalThis.HTMLInputElement("input", { type: "search" });
    const textarea = new globalThis.HTMLTextAreaElement("textarea");
    const divEditable = new MockHTMLElement("div", { isContentEditable: true });

    assert.equal(contentModule.estElementEligible(inputText), true);
    assert.equal(contentModule.estElementEligible(inputEmail), true);
    assert.equal(contentModule.estElementEligible(inputSearch), true);
    assert.equal(contentModule.estElementEligible(textarea), true);
    assert.equal(contentModule.estElementEligible(divEditable), true);

    // Google Docs
    const docOriginal = globalThis.window.location.hostname;
    globalThis.window.location.hostname = "docs.google.com";
    assert.equal(contentModule.estElementEligible(new MockHTMLElement("div")), true);
    globalThis.window.location.hostname = docOriginal;
  });

  it("gère l'insertion sincère sur champ email et échoue proprement sur cible déconnectée", () => {
    const inputEmail = new globalThis.HTMLInputElement("input", { type: "email", value: "contact@" });
    // Simuler le comportement standard Gecko : InvalidStateError sur selectionStart pour type email
    Object.defineProperty(inputEmail, "selectionStart", {
      get() { throw new Error("InvalidStateError"); },
      set() { throw new Error("InvalidStateError"); }
    });

    globalThis.document.activeElement = inputEmail;
    let insere = false;
    assert.doesNotThrow(() => {
      insere = contentModule.insererTexteAuCurseur("example.com");
    });
    assert.equal(insere, true);
    assert.equal(inputEmail.value, "contact@example.com");

    const inputDetache = new globalThis.HTMLInputElement("input", { type: "text" });
    inputDetache.isConnected = false;
    globalThis.document.activeElement = inputDetache;
    assert.equal(contentModule.insererTexteAuCurseur("test"), false);
  });

  it("valide la détection d'exclusion des domaines et sous-domaines (sitesExclus)", () => {
    contentModule.configLocale.sitesExclus = ["interdit.fr", "banque.com"];

    globalThis.window.location.hostname = "interdit.fr";
    assert.equal(contentModule.estDomaineExclu(), true);

    globalThis.window.location.hostname = "compte.banque.com";
    assert.equal(contentModule.estDomaineExclu(), true);

    globalThis.window.location.hostname = "autorise.com";
    assert.equal(contentModule.estDomaineExclu(), false);
  });

  it("calcule la position ergonomique de la Goutte Vocale (haut-droit sur textarea, centré sur input)", () => {
    // Champ multi-lignes (textarea: height = 120 >= 50)
    const mockTextarea = new MockHTMLElement("textarea");
    mockTextarea.getBoundingClientRect = () => ({
      top: 100,
      bottom: 220,
      left: 200,
      right: 600,
      width: 400,
      height: 120
    });

    const posMulti = contentModule.calculerPositionWidget(mockTextarea, "CARET_GEM");
    assert.equal(posMulti.y, 110);
    assert.equal(posMulti.x, 572);

    // Champ mono-ligne (input: height = 32 < 50)
    const mockInput = new MockHTMLElement("input");
    mockInput.getBoundingClientRect = () => ({
      top: 100,
      bottom: 132,
      left: 200,
      right: 600,
      width: 400,
      height: 32
    });

    const posMono = contentModule.calculerPositionWidget(mockInput, "CARET_GEM");
    assert.equal(posMono.y, 107);
    assert.equal(posMono.x, 572);
  });

  it("cale la capsule et la goutte en bas à droite sur Google Docs (évite l'icône Gemini Docs)", () => {
    const docOriginal = globalThis.window.location.hostname;
    try {
      globalThis.window.location.hostname = "docs.google.com";

      // Capsule sonore déployée (état RECORDING)
      const posCapsule = contentModule.calculerPositionWidget(null, "RECORDING");
      assert.equal(posCapsule.isCenter, false);
      assert.equal(posCapsule.x, 1024 - 260 - 28); // 736
      assert.equal(posCapsule.y, 768 - 56 - 28);   // 684

      // Goutte vocale (état CARET_GEM)
      const posGoutte = contentModule.calculerPositionWidget(null, "CARET_GEM");
      assert.equal(posGoutte.isCenter, false);
      assert.equal(posGoutte.x, 1024 - 36 - 28);  // 960
      assert.equal(posGoutte.y, 768 - 36 - 28);   // 704
    } finally {
      globalThis.window.location.hostname = docOriginal;
    }
  });

  it("respecte shortcutKey et vérifie estDomaineExclu avant preventDefault/stopPropagation", () => {
    let preventDefaultAppele = false;
    let stopPropagationAppele = false;

    contentModule.configLocale.sitesExclus = ["bloque.fr"];
    contentModule.configLocale.shortcutKey = "KeyS";
    globalThis.window.location.hostname = "bloque.fr";

    const eventSurSiteExclu = {
      ctrlKey: true,
      altKey: false,
      shiftKey: true,
      metaKey: false,
      code: "KeyS",
      preventDefault() { preventDefaultAppele = true; },
      stopPropagation() { stopPropagationAppele = true; }
    };
    contentModule.gererRaccourciClavier(eventSurSiteExclu);
    assert.equal(preventDefaultAppele, false);
    assert.equal(stopPropagationAppele, false);

    // Retour sur domaine autorisé : KeyS capté, KeyD ignoré
    globalThis.window.location.hostname = "autorise.com";
    contentModule.configLocale.sitesExclus = [];

    const eventKeyS = {
      ctrlKey: true,
      altKey: false,
      shiftKey: true,
      metaKey: false,
      code: "KeyS",
      preventDefault() { preventDefaultAppele = true; },
      stopPropagation() { stopPropagationAppele = true; }
    };
    contentModule.gererRaccourciClavier(eventKeyS);
    assert.equal(preventDefaultAppele, true);
    assert.equal(stopPropagationAppele, true);

    preventDefaultAppele = false;
    stopPropagationAppele = false;
    const eventKeyDIgnore = {
      altKey: true,
      ctrlKey: false,
      shiftKey: true,
      metaKey: false,
      code: "KeyD",
      preventDefault() { preventDefaultAppele = true; },
      stopPropagation() { stopPropagationAppele = true; }
    };
    contentModule.gererRaccourciClavier(eventKeyDIgnore);
    assert.equal(preventDefaultAppele, false);

    // Sur macOS, Option+Shift+S (Σ) ne doit JAMAIS être intercepté (libération du caractère système)
    preventDefaultAppele = false;
    stopPropagationAppele = false;
    const estMacTest = /Mac/i.test(process.platform === "darwin" ? "Mac" : "");
    if (estMacTest) {
      contentModule.gererRaccourciClavier({
        altKey: true,
        ctrlKey: false,
        shiftKey: true,
        metaKey: false,
        code: "KeyS",
        preventDefault() { preventDefaultAppele = true; },
        stopPropagation() { stopPropagationAppele = true; }
      });
      assert.equal(preventDefaultAppele, false, "Option+Shift+S (Σ) ne doit pas être intercepté sur macOS");
      assert.equal(stopPropagationAppele, false);
    }

    // Quand shortcutKey === KeyD, la touche configurée est captée (en tenant compte de l'OS courant)
    contentModule.configLocale.shortcutKey = "KeyD";
    preventDefaultAppele = false;
    stopPropagationAppele = false;
    const eventKeyD = {
      altKey: !estMacTest,
      ctrlKey: estMacTest,
      shiftKey: true,
      metaKey: false,
      code: "KeyD",
      preventDefault() { preventDefaultAppele = true; },
      stopPropagation() { stopPropagationAppele = true; }
    };
    contentModule.gererRaccourciClavier(eventKeyD);
    assert.equal(preventDefaultAppele, true);
    assert.equal(stopPropagationAppele, true);
    contentModule.configLocale.shortcutKey = "KeyS";
  });

  it("intercepte Escape en RECORDING et ERROR sans bloquer hors session", () => {
    let preventDefaultAppele = false;
    let stopPropagationAppele = false;

    const eventEchap = {
      key: "Escape",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      preventDefault() { preventDefaultAppele = true; },
      stopPropagation() { stopPropagationAppele = true; }
    };

    // Hors session active, Escape ne doit pas être intercepté
    contentModule.definirEtat("HIDDEN");
    contentModule.gererRaccourciClavier(eventEchap);
    assert.equal(preventDefaultAppele, false);

    // En session active, Escape doit être intercepté
    contentModule.definirEtat("RECORDING");
    contentModule.gererRaccourciClavier(eventEchap);
    assert.equal(preventDefaultAppele, true);
    assert.equal(stopPropagationAppele, true);

    // En état ERROR, Escape doit aussi fermer et purger (F-05)
    preventDefaultAppele = false;
    stopPropagationAppele = false;
    contentModule.definirEtat("ERROR");
    contentModule.gererRaccourciClavier(eventEchap);
    assert.equal(preventDefaultAppele, true);
    assert.equal(stopPropagationAppele, true);

    contentModule.definirEtat("HIDDEN");
  });

  it("n'intercepte pas Entrée quand e.composedPath() contient un bouton interne Shadow DOM (F-05)", () => {
    const mockNode = (tag) => {
      const el = {
        tagName: tag.toUpperCase(),
        children: [],
        attributes: {},
        style: {},
        firstChild: null,
        classList: { add: () => {}, remove: () => {} },
        setAttribute(k, v) { this.attributes[k] = v; },
        getAttribute(k) { return this.attributes[k] || null; },
        removeAttribute(k) { delete this.attributes[k]; },
        appendChild(c) { this.children.push(c); if (!this.firstChild) this.firstChild = c; },
        addEventListener: () => {},
        contains(target) { return target === this || this.children.some((c) => c.contains && c.contains(target)); },
        attachShadow() {
          const shadow = mockNode("#shadow-root");
          return shadow;
        }
      };
      return el;
    };

    const createOrig = globalThis.document.createElement;
    const createNSOrig = globalThis.document.createElementNS;
    const bodyOrig = globalThis.document.body;
    globalThis.document.createElement = mockNode;
    globalThis.document.createElementNS = (_ns, tag) => mockNode(tag);
    globalThis.document.body = mockNode("body");

    try {
      contentModule.creerStructureShadowDOM();
      const { btnPause } = contentModule.obtenirBoutonsInternesTest();

      let preventDefaultAppele = false;
      let stopPropagationAppele = false;
      contentModule.definirEtat("RECORDING");
      contentModule.gererRaccourciClavier({
        key: "Enter",
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        composedPath: () => [btnPause],
        preventDefault() { preventDefaultAppele = true; },
        stopPropagation() { stopPropagationAppele = true; }
      });
      assert.equal(preventDefaultAppele, false);
      assert.equal(stopPropagationAppele, false);

      // Un bouton externe arbitraire (même avec dataset trompeur) ne doit pas être confondu avec la pilule
      const boutonExterneSpoofe = mockNode("button");
      boutonExterneSpoofe.dataset = { mvsInternal: "true" };
      contentModule.gererRaccourciClavier({
        key: "Enter",
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        composedPath: () => [boutonExterneSpoofe],
        preventDefault() { preventDefaultAppele = true; },
        stopPropagation() { stopPropagationAppele = true; }
      });
      assert.equal(preventDefaultAppele, true);
      assert.equal(stopPropagationAppele, true);
      contentModule.definirEtat("HIDDEN");
    } finally {
      globalThis.document.createElement = createOrig;
      globalThis.document.createElementNS = createNSOrig;
      globalThis.document.body = bodyOrig;
    }
  });

  // Nettoyage de l'environnement global simulé
  after(() => {
    globalThis.document = globalDocOriginal;
    globalThis.window = globalWinOriginal;
    globalThis.HTMLInputElement = globalHTMLInputElementOriginal;
    globalThis.HTMLTextAreaElement = globalHTMLTextAreaElementOriginal;
    globalThis.InputEvent = globalInputEventOriginal;
    globalThis.Event = globalEventOriginal;
  });
});

describe("6. Retouche Vocale Gemini (sourceText) & Anti-Refus Sans Source", () => {
  it("valide les plafonds UTF-8 REST (64 KiB) et Live (30 KiB) sans troncature silencieuse", () => {
    assert.deepEqual(MVSProviders.normaliserSourceTextGemini(""), { texte: "", tropLong: false });
    assert.deepEqual(MVSProviders.normaliserSourceTextGemini("   \n  "), { texte: "", tropLong: false });
    assert.deepEqual(
      MVSProviders.normaliserSourceTextGemini("  Bonjour.\n\nSuite.  "),
      { texte: "Bonjour.\n\nSuite.", tropLong: false }
    );

    // 15 361 caractères 'é' (2 octets UTF-8 chacun = 30 722 > 30 720 octets Live)
    const tropLongLive = "é".repeat(15361);
    assert.deepEqual(
      MVSProviders.normaliserSourceTextGemini(tropLongLive, MVSProviders.MAX_OCTETS_SOURCE_TEXT_LIVE),
      { texte: "", tropLong: true }
    );
    // 65 537 octets ASCII (> 64 KiB REST)
    const tropLongRest = "a".repeat(65537);
    assert.deepEqual(
      MVSProviders.normaliserSourceTextGemini(tropLongRest, MVSProviders.MAX_OCTETS_SOURCE_TEXT_REST),
      { texte: "", tropLong: true }
    );
  });

  it("injecte conditionnellement sourceText dans construireSetupGeminiLive", () => {
    const sansSource = MVSProviders.construireSetupGeminiLive();
    assert.equal("sourceText" in sansSource.setup.inputAudioTranscription, false);

    const avecSource = MVSProviders.construireSetupGeminiLive({ sourceText: "Texte à reformater." });
    assert.equal(avecSource.setup.inputAudioTranscription.sourceText, "Texte à reformater.");

    const avecTropLong = MVSProviders.construireSetupGeminiLive({ sourceText: "a".repeat(31000) });
    assert.equal("sourceText" in avecTropLong.setup.inputAudioTranscription, false);
  });

  it("détecte le refus conversationnel anglais uniquement hors mode retouche", () => {
    const refus = "I'm sorry, but I don't have any previous text to work with. Please provide the text you would like me to edit or continue.";
    assert.equal(MVSProviders.estRefusConversationnelSansSource(refus, false), true);
    assert.equal(MVSProviders.estRefusConversationnelSansSource(refus, true), false);
    assert.equal(MVSProviders.estRefusConversationnelSansSource("Bonjour Fred.", false), false);
  });

  it("injecte audioTranscriptionConfig.sourceText en REST et lève SELECTION_TOO_LONG au-delà de 64 KiB", async () => {
    const fetchOrig = globalThis.fetch;
    let payloadCapture = null;
    try {
      globalThis.fetch = async (_url, init) => {
        payloadCapture = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{ content: { parts: [{ audioTranscription: { text: "Paragraphe 1.\n\nParagraphe 2." } }] } }]
          })
        };
      };

      const res = await MVSProviders.transcrire(
        { provider: "gemini", geminiApiKey: "AIzaTestKey", geminiModel: "gemini-transcribe-1" },
        "UklGRiQAAABXQVZF",
        "audio/webm",
        "natural",
        { sourceText: "Texte initial à structurer." }
      );
      assert.equal(res.text, "Paragraphe 1.\n\nParagraphe 2.");
      assert.equal(
        payloadCapture.generationConfig.audioTranscriptionConfig.sourceText,
        "Texte initial à structurer."
      );

      await assert.rejects(
        () =>
          MVSProviders.transcrire(
            { provider: "gemini", geminiApiKey: "AIzaTestKey", geminiModel: "gemini-transcribe-1" },
            "UklGRiQAAABXQVZF",
            "audio/webm",
            "natural",
            { sourceText: "x".repeat(65537) }
          ),
        { message: "SELECTION_TOO_LONG" }
      );

      // Refus conversationnel sans sourceText → retour vide non bloquant
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    audioTranscription: {
                      text: "I'm sorry, but I don't have any previous text to work with."
                    }
                  }
                ]
              }
            }
          ]
        })
      });
      const resRefus = await MVSProviders.transcrire(
        { provider: "gemini", geminiApiKey: "AIzaTestKey", geminiModel: "gemini-transcribe-1" },
        "UklGRiQAAABXQVZF",
        "audio/webm",
        "natural"
      );
      assert.deepEqual(resRefus, { success: true, text: "" });
    } finally {
      globalThis.fetch = fetchOrig;
    }
  });
});
