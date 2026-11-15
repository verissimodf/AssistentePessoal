// P2-A remediação — TTS local: cold-start, chamada morna, timeout real, cancelamento,
// indisponibilidade e concorrência limitada. NENHUMA rede real: fetch é injetado.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-voice-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
process.env.JARVIS_TTS_TIMEOUT_MS = "120";
process.env.JARVIS_TTS_COLD_START_MS = "900";

const { tts, formatForSpeech, getVoiceState, setVoiceFetch, resetVoiceState, VoiceError } =
  await import("../server/voice.js");

const admin = async () => "admin-teste";
const audioResponse = () =>
  new Response(new Uint8Array([82, 73, 70, 70]), {
    status: 200,
    headers: { "content-type": "audio/wav" },
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

after(() => resetVoiceState());

test("voice: primeira chamada (fria) tolera o carregamento do modelo", async () => {
  resetVoiceState();
  let sawSignal = false;
  setVoiceFetch(async (_url, init) => {
    sawSignal = !!init?.signal;
    await sleep(300); // > warm timeout (120 ms), < cold timeout (900 ms)
    return audioResponse();
  });
  const r = await tts("teste frio", "pt-BR", await admin());
  assert.equal(r.type, "audio/wav");
  assert.equal(sawSignal, true, "a chamada sempre tem timeout por signal");
  assert.equal(getVoiceState().warm, true, "após sucesso o serviço é marcado como morno");
});

test("voice: chamada morna usa o timeout curto (não espera eternamente)", async () => {
  assert.equal(getVoiceState().warm, true);
  setVoiceFetch(
    async (_u, init) =>
      await new Promise((_res, rej) => {
        const t = setTimeout(() => rej(new Error("lento demais")), 4000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(t);
          rej(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      }),
  );
  await assert.rejects(
    () => tts("teste morno lento", "pt-BR", "admin-teste"),
    (e) => e instanceof VoiceError && e.code === "voice_timeout",
  );
});

test("voice: estado de aquecimento é explícito e recuperável (nunca 500 genérico)", async () => {
  resetVoiceState();
  setVoiceFetch(async (_u, init) => {
    // Simula o XTTS demorando mais que o timeout frio.
    return await new Promise((_res, rej) => {
      init?.signal?.addEventListener("abort", () =>
        rej(Object.assign(new Error("aborted"), { name: "TimeoutError" })),
      );
    });
  });
  await assert.rejects(
    () => tts("cold muito lento", "pt-BR", "admin-teste"),
    (e) =>
      e instanceof VoiceError &&
      e.code === "voice_warming_up" &&
      e.state === "warming_up" &&
      e.retryAfter >= 1,
  );
});

test("voice: serviço indisponível é classificado (sem stack nem URL secreta na mensagem)", async () => {
  resetVoiceState();
  setVoiceFetch(async () => {
    throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  });
  await assert.rejects(
    () => tts("teste", "pt-BR", "admin-teste"),
    (e) => e instanceof VoiceError && e.code === "voice_unavailable",
  );
});

test("voice: concorrência limitada — excesso recebe voice_busy com retryAfter", async () => {
  resetVoiceState();
  let release;
  const gate = new Promise((r) => (release = r));
  setVoiceFetch(async () => {
    await gate;
    return audioResponse();
  });
  const calls = [];
  for (let i = 0; i < 6; i++)
    calls.push(
      tts(`texto ${i}`, "pt-BR", "admin-teste").then(
        (v) => ({ ok: true, v }),
        (e) => ({ ok: false, e }),
      ),
    );
  await sleep(20);
  release(); // libera a síntese em andamento
  const results = await Promise.all(calls);
  const busy = results.filter(
    (x) => !x.ok && x.e instanceof VoiceError && x.e.code === "voice_busy",
  );
  assert.ok(busy.length >= 1, "requisições acima do limite são recusadas com estado explícito");
  assert.ok(busy.every((x) => x.e.retryAfter >= 1));
  await sleep(30);
  assert.equal(getVoiceState().inflight, 0, "a fila é drenada (sem vazamento)");
});

test("voice: cancelamento do cliente interrompe a síntese (sem síntese órfã)", async () => {
  resetVoiceState();
  const ctrl = new AbortController();
  setVoiceFetch(
    async (_u, init) =>
      await new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () =>
          rej(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
      }),
  );
  const p = tts("cancelar", "pt-BR", "admin-teste", { signal: ctrl.signal });
  await sleep(20);
  ctrl.abort();
  await assert.rejects(
    () => p,
    (e) => e instanceof VoiceError && e.code === "voice_cancelled",
  );
  await sleep(30);
  assert.equal(getVoiceState().inflight, 0, "nada fica preso após cancelar");
});

test("voice: timeouts configuráveis têm piso, teto e defaults sãos", async () => {
  const { resolveTtsTimeouts } = await import("../server/voice.js");
  const def = resolveTtsTimeouts({});
  assert.equal(def.timeoutMs, 20_000, "default morno");
  assert.equal(def.coldTimeoutMs, 120_000, "default cold-start (cobre ~39 s de carga)");
  const huge = resolveTtsTimeouts({
    JARVIS_TTS_TIMEOUT_MS: "999999999",
    JARVIS_TTS_COLD_START_MS: "999999999",
  });
  assert.equal(huge.timeoutMs, 60_000, "teto do morno");
  assert.equal(huge.coldTimeoutMs, 300_000, "teto absoluto do cold-start");
  const tiny = resolveTtsTimeouts({ JARVIS_TTS_TIMEOUT_MS: "1", JARVIS_TTS_COLD_START_MS: "1" });
  assert.ok(tiny.timeoutMs >= 50 && tiny.coldTimeoutMs >= tiny.timeoutMs, "piso respeitado");
  const inv = resolveTtsTimeouts({ JARVIS_TTS_TIMEOUT_MS: "abc", JARVIS_TTS_COLD_START_MS: "-5" });
  assert.equal(inv.timeoutMs, 20_000, "valor inválido cai no default");
  const st = getVoiceState();
  assert.ok(st.timeoutMs >= 50 && st.coldTimeoutMs >= st.timeoutMs);
});

// ---------- rota ----------

test("voice: /api/tts devolve 503 estruturado com estado de aquecimento (nunca 500 genérico)", async () => {
  process.env.JARVIS_TTS_COLD_START_MS = "80";
  const { createApp } = await import("../server/index.js");
  const { auth } = await import("../server/db.js");
  const server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    auth.setupFirstAdmin({
      token: auth.ensureBootstrap().token,
      username: "ana",
      password: "senha-muito-forte-1",
    });
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { origin: "http://localhost:8080", "content-type": "application/json" },
      body: JSON.stringify({ username: "ana", password: "senha-muito-forte-1" }),
    });
    const j = await login.json();
    const cookie = login.headers.get("set-cookie").split(";")[0];
    resetVoiceState();
    setVoiceFetch(
      async (_u, init) =>
        await new Promise((_res, rej) => {
          init?.signal?.addEventListener("abort", () =>
            rej(Object.assign(new Error("aborted"), { name: "TimeoutError" })),
          );
        }),
    );
    const r = await fetch(`${base}/api/tts`, {
      method: "POST",
      headers: {
        origin: "http://localhost:8080",
        "content-type": "application/json",
        cookie,
        "x-jarvis-csrf": j.csrf,
      },
      body: JSON.stringify({ text: "teste de aquecimento" }),
    });
    assert.equal(r.status, 503);
    const body = await r.json();
    assert.equal(body.error, "voice_warming_up");
    assert.equal(body.state, "warming_up");
    assert.ok(Number(r.headers.get("retry-after")) >= 1);
  } finally {
    resetVoiceState();
    server.close();
    process.env.JARVIS_TTS_COLD_START_MS = "900";
  }
});

test("A4 formatForSpeech: preserva português simples e remove Markdown visual", () => {
  const plain = "Olá! A reunião em São Paulo começa às 14h30, com café e pão de queijo.";
  assert.equal(formatForSpeech(plain), plain);

  const md = [
    "# Resumo Técnico",
    "",
    "Confira os **pontos principais** em _destaque_ e ~~removidos~~:",
    "- Item um com [documentação oficial](https://example.com/docs/v2?token=abc&ref=123).",
    "- Item dois com `npm test` inline.",
    "",
    "| Serviço | Status |",
    "|---|---|",
    "| API | Ativa |",
    "> Observação importante no rodapé.",
  ].join("\n");

  const spoken = formatForSpeech(md);
  assert.ok(!spoken.includes("#"), "Não deve manter cerquilhas Markdown");
  assert.ok(!spoken.includes("**"), "Não deve manter asteriscos de negrito");
  assert.ok(!spoken.includes("~~"), "Não deve manter tachado");
  assert.ok(!spoken.includes("https://"), "Não deve soletrar URL longa de link");
  assert.ok(!spoken.includes("|---|"), "Não deve manter separador de tabela");
  assert.ok(!spoken.includes("`"), "Não deve manter crases inline");
  assert.match(spoken, /Resumo Técnico/);
  assert.match(spoken, /documentação oficial/);
  assert.match(spoken, /npm test/);
  assert.match(spoken, /API.*Ativa/);
  assert.match(spoken, /Observação importante no rodapé/);
});

test("A4 formatForSpeech: resume blocos de código, simplifica URLs longas e apara preâmbulo repetitivo", () => {
  const input = [
    "Com certeza! Aqui está a solução solicitada:",
    "",
    "```javascript",
    "export function sum(a, b) {",
    "  return a + b;",
    "}",
    "```",
    "",
    "Veja detalhes em https://github.com/verissimodf/AssistentePessoal/pull/42?utm_source=ci&tab=checks.",
  ].join("\n");

  const spoken = formatForSpeech(input);
  assert.ok(!spoken.startsWith("Com certeza!"), "Deve aparar preâmbulo repetitivo de IA");
  assert.ok(!spoken.includes("export function sum"), "Não deve ler corpo de código em voz alta");
  assert.match(spoken, /código/i);
  assert.ok(!spoken.includes("utm_source="), "Não deve ler query string longa");
  assert.match(spoken, /github\.com/);
});

test("A4 formatForSpeech: respeita limite de 12.000 caracteres e mantém saudação curta intacta", () => {
  assert.equal(formatForSpeech("Com certeza!"), "Com certeza!");
  assert.equal(formatForSpeech("   \n\t "), "");

  const huge = `${"Esta é uma frase completa para síntese de voz. ".repeat(350)}`;
  const spoken = formatForSpeech(huge);
  assert.ok(spoken.length > 0 && spoken.length <= 12_000);
});

test("A4 tts(): envia texto formatado para motor local e ElevenLabs sem alterar resposta escrita", async () => {
  // Imports de db/settings ficam dinâmicos aqui para manter a ordem original de inicialização acima.
  const [{ db }, { updateSettings, getSettings }] = await Promise.all([
    import("../server/db.js"),
    import("../server/settings.js"),
  ]);
  const existing = db.prepare("SELECT id FROM admins WHERE active = 1 LIMIT 1").get();
  const adminId = existing?.id || "admin-voice-a4";
  if (!existing?.id) {
    db.prepare(
      "INSERT OR IGNORE INTO admins (id, username, password_hash, created_at, active) VALUES (?,?,?,?,1)",
    ).run(adminId, `adm_${adminId}`, "hash", new Date().toISOString());
  }
  const prevSettings = getSettings(adminId);
  const seenLocal = [];
  const seenEleven = [];
  const realFetch = globalThis.fetch;

  updateSettings({ voice: { tts: "kokoro" } }, { adminId });
  setVoiceFetch(async (url, init) => {
    seenLocal.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(Uint8Array.from([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "audio/wav" },
    });
  });

  try {
    const rawMarkdown = "Claro! Aqui está:\n\n# Título\n\n```py\nprint(1)\n```\n\n**Pronto**.";
    await tts(rawMarkdown, "pt-BR", adminId);
    assert.equal(seenLocal.length, 1);
    assert.ok(!seenLocal[0].body.text.includes("```"));
    assert.ok(!seenLocal[0].body.text.includes("**"));
    assert.match(seenLocal[0].body.text, /Título/);
    assert.match(seenLocal[0].body.text, /Pronto/);

    updateSettings(
      {
        voice: { tts: "elevenlabs", elevenVoiceId: "voice-test-1" },
        providers: { elevenlabs: { apiKey: "el-test-key" } },
      },
      { adminId },
    );
    globalThis.fetch = async (url, init) => {
      seenEleven.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(Uint8Array.from([4, 5]), { status: 200 });
    };
    await tts("## Relatório\n\nTexto com [link](https://example.org/a/b?x=1).", "pt-BR", adminId);
    assert.equal(seenEleven.length, 1);
    assert.equal(seenEleven[0].body.text, "Relatório\nTexto com link.");
  } finally {
    globalThis.fetch = realFetch;
    updateSettings(prevSettings, { adminId });
    resetVoiceState();
  }
});

test("A4 formatForSpeech: links e imagens Markdown incompletos têm custo limitado", () => {
  const started = performance.now();
  const malformed = `[link](${"a".repeat(50_000)}`;
  const result = formatForSpeech(malformed);
  assert.ok(performance.now() - started < 500);
  assert.ok(result.length <= 12_000);
  const image = formatForSpeech(`![alt](${"b".repeat(50_000)}`);
  assert.ok(image.length <= 12_000);
});

test("A4 formatForSpeech: varredura linear de links/imagens e casos adversariais", () => {
  assert.equal(formatForSpeech(""), "");
  assert.equal(formatForSpeech("Texto comum, sem Markdown."), "Texto comum, sem Markdown.");

  assert.equal(formatForSpeech("[doc](https://example.com/a)"), "doc");
  assert.equal(formatForSpeech("![diagrama](https://x.test/a.png)"), "diagrama");
  assert.equal(formatForSpeech("[um](https://a.test/1) e [dois](https://b.test/2)"), "um e dois");
  assert.equal(formatForSpeech("[ref](https://x.test/a_(b)_c) fim"), "ref fim");

  // Destinos incompletos ou extensos não podem chegar ao TTS.
  const longDest = `[label](https://example.com/${"a".repeat(50_000)}`;
  const longImageDest = `![alt](https://example.com/${"b".repeat(50_000)}`;
  assert.equal(formatForSpeech(longDest), "label");
  assert.equal(formatForSpeech(longImageDest), "alt");
  assert.ok(!formatForSpeech(longDest).includes("https"), "URL incompleta não vaza para o TTS");
  assert.ok(!formatForSpeech(longImageDest).includes("https"), "URL de imagem não vaza");

  // Rótulo sem fechamento: preserva o texto do rótulo, descarta o marcador.
  assert.equal(formatForSpeech("[label sem fechamento"), "label sem fechamento");

  // Muitos links malformados consecutivos: consome sem reexaminar o mesmo trecho.
  const malformed = "[a](" + "x".repeat(50_000);
  const malformedOut = formatForSpeech(malformed);
  assert.equal(malformedOut, "a");
  assert.ok(!malformedOut.includes("xxxxx"));

  // Prova estrutural de avanço monotônico: 4x a entrada não pode custar ~16x.
  const measure = (n) => {
    const input = "[".repeat(n);
    const started = performance.now();
    const out = formatForSpeech(input);
    return { ms: performance.now() - started, out };
  };
  measure(10_000); // aquecimento
  const small = measure(100_000);
  const large = measure(400_000);
  assert.equal(small.out, "", "marcadores '[' sem rótulo não são pronunciados");
  assert.equal(large.out, "", "marcadores '[' sem rótulo não são pronunciados");
  assert.ok(
    large.ms < small.ms * 8 + 100,
    `crescimento não linear: 100k=${small.ms.toFixed(1)}ms 400k=${large.ms.toFixed(1)}ms`,
  );

  const closings = formatForSpeech("]".repeat(400_000));
  assert.ok(closings.length > 0 && closings.length <= 12_000);
});

test("A4 formatForSpeech: imagem e parênteses aninhados preservam apenas o rótulo", () => {
  // Imagem Markdown: o destino some, o rótulo permanece audível.
  assert.equal(
    formatForSpeech("Veja ![diagrama](https://x.test/a.png) agora."),
    "Veja diagrama agora.",
  );
  // Destino com parênteses aninhados não pode truncar o link nem vazar a URL.
  assert.equal(
    formatForSpeech("Doc em [referência](https://x.test/a_(b)_c) pronta."),
    "Doc em referência pronta.",
  );
  // Múltiplos links na mesma linha.
  assert.equal(formatForSpeech("[um](https://a.test/1) e [dois](https://b.test/2)"), "um e dois");
});
