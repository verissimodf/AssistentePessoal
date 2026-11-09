// Contrato do cliente MoneyPrinterTurbo (server/moneyprinter.js) contra a
// API real da imagem ghcr.io/harry0703/moneyprinterturbo (v1.3.10).
// Motivo de existir: o cliente original foi escrito contra uma spec
// inexistente (/v1, /health, video_aspect "portrait", state 2 = concluído),
// o que quebrava a integração em runtime sem nenhum teste reclamar.
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  MoneyPrinterClient,
  generateVideoWithMPT,
  registerTaskOwnership,
  verifyVideoOwnership,
  getDownloadUrl,
  fetchMoneyPrinterFile,
  videoSlashCommand,
} = await import("../server/moneyprinter.js");

function stubFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const result = await handler(String(url), options);
    return {
      ok: result.status ? result.status < 400 : true,
      status: result.status ?? 200,
      json: async () => result.body,
      text: async () => JSON.stringify(result.body),
    };
  };
  t.after(() => {
    globalThis.fetch = original;
  });
}

test("usa o prefixo real /api/v1 e mantém a raiz para /ping", () => {
  const client = new MoneyPrinterClient("http://moneyprinter-turbo:8080/");
  assert.equal(client.root, "http://moneyprinter-turbo:8080");
  assert.equal(client.baseUrl, "http://moneyprinter-turbo:8080/api/v1");
});

test("health consulta /ping na raiz, não /health", async (t) => {
  const seen = [];
  stubFetch(t, (url) => {
    seen.push(url);
    return { body: "pong" };
  });
  const client = new MoneyPrinterClient("http://mpt:8080");
  assert.equal(await client.health(), "pong");
  assert.deepEqual(seen, ["http://mpt:8080/ping"]);
});

test("desembrulha {status,message,data} nas respostas de task", async (t) => {
  stubFetch(t, () => ({
    body: { status: 200, message: "success", data: { task_id: "t1", state: 4, progress: 40 } },
  }));
  const client = new MoneyPrinterClient("http://mpt:8080");
  const task = await client.getTaskStatus("t1");
  assert.equal(task.task_id, "t1");
  assert.equal(task.state, 4);
});

test("generateVideo devolve o data interno (task_id direto)", async (t) => {
  let sentBody;
  stubFetch(t, (_url, options) => {
    sentBody = JSON.parse(options.body);
    return { body: { status: 200, message: "success", data: { task_id: "abc" } } };
  });
  const client = new MoneyPrinterClient("http://mpt:8080");
  const result = await client.generateVideo({ video_subject: "x" });
  assert.equal(result.task_id, "abc");
  assert.equal(sentBody.video_subject, "x");
});

test("video_aspect usa os valores aceitos pela API (9:16/16:9/1:1)", () => {
  const client = new MoneyPrinterClient("http://mpt:8080");
  const cases = [
    ["portrait", "9:16"],
    ["9:16", "9:16"],
    ["landscape", "16:9"],
    ["square", "1:1"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(
      client.buildVideoPayload({ topic: "t", aspectRatio: input }).video_aspect,
      expected,
    );
  }
  // "portrait" textual é rejeitado pela API real (400) — nunca deve ser enviado
  const payload = client.buildVideoPayload({ topic: "t", aspectRatio: "portrait" });
  assert.notEqual(payload.video_aspect, "portrait");
});

test("payload não envia campos que a API ignora", () => {
  const client = new MoneyPrinterClient("http://mpt:8080");
  const payload = client.buildVideoPayload({ topic: "t", voiceProvider: "edge_tts" });
  assert.equal(payload.video_subject, "t");
  assert.equal(payload.voice_name, "pt-BR-AntonioNeural-Male");
  assert.ok(!("voice_provider" in payload));
  assert.ok(!("llm_provider" in payload));
  assert.ok(!("llm_model" in payload));
});

test("fonte de footage só é enviada quando explícita (sem default pexels escondido)", () => {
  const client = new MoneyPrinterClient("http://mpt:8080");
  assert.ok(!("video_source" in client.buildVideoPayload({ topic: "t" })));
  assert.equal(
    client.buildVideoPayload({ topic: "t", footageSource: "pixabay" }).video_source,
    "pixabay",
  );
  // customParams continua podendo sobrescrever
  assert.equal(
    client.buildVideoPayload({
      topic: "t",
      footageSource: "pexels",
      customParams: { video_source: "local" },
    }).video_source,
    "local",
  );
});

test("custom_params só aceita campos seguros (sem SSRF de mídia)", () => {
  const client = new MoneyPrinterClient("http://mpt:8080");
  const payload = client.buildVideoPayload({
    topic: "t",
    customParams: {
      video_materials: [{ provider: "pexels", url: "http://169.254.169.254/latest" }],
      custom_audio_file: "http://evil.example/a.mp3",
      bgm_file: "/etc/passwd",
      video_clip_duration: 5,
      subtitle_enabled: false,
    },
  });
  assert.ok(!("video_materials" in payload));
  assert.ok(!("custom_audio_file" in payload));
  assert.ok(!("bgm_file" in payload));
  assert.equal(payload.video_clip_duration, 5);
  assert.equal(payload.subtitle_enabled, false);
});

test("generateVideoWithMPT recusa tópico vazio antes de chamar a API", async () => {
  await assert.rejects(
    () => generateVideoWithMPT({ principal: { adminId: 1 }, topic: "   " }),
    /video_subject é obrigatório/,
  );
});

test("generateVideoWithMPT envia contrato TaskVideoRequest e registra ownership", async (t) => {
  let sent;
  stubFetch(t, (_url, options) => {
    sent = JSON.parse(options.body);
    return { body: { status: 200, message: "success", data: { task_id: "task-own-1" } } };
  });
  const principal = { adminId: 42 };
  const out = await generateVideoWithMPT({
    principal,
    topic: "Rotina matinal",
    script: "Acorde cedo.",
    aspectRatio: "portrait",
    footageSource: "pixabay",
    baseUrl: "http://mpt:8080",
  });
  assert.equal(out.task_id, "task-own-1");
  assert.equal(sent.video_subject, "Rotina matinal");
  assert.equal(sent.video_source, "pixabay");
  assert.equal(sent.video_aspect, "9:16");
  assert.ok(!("topic" in sent));
  assert.ok(!("principal" in sent));
  assert.equal(verifyVideoOwnership("task-own-1", principal), true);
  assert.equal(verifyVideoOwnership({ task_id: "task-own-1" }, principal), true);
  assert.equal(verifyVideoOwnership("task-own-1", { adminId: 7 }), false);
});

test("generateVideoBatch envia video_subject por item e registra ownership", async (t) => {
  const bodies = [];
  stubFetch(t, (_url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    return {
      body: { status: 200, message: "success", data: { task_id: `batch-${bodies.length}` } },
    };
  });
  const client = new MoneyPrinterClient("http://mpt:8080");
  const principal = { adminId: 9 };
  const out = await client.generateVideoBatch({
    principal,
    topics: ["um", "dois"],
    commonParams: { footageSource: "pixabay" },
    concurrency: 1,
  });
  assert.equal(out.length, 2);
  assert.deepEqual(
    bodies.map((b) => b.video_subject),
    ["um", "dois"],
  );
  assert.ok(bodies.every((b) => !("topic" in b) && !("principal" in b)));
  assert.equal(verifyVideoOwnership("batch-1", principal), true);
  assert.equal(verifyVideoOwnership("batch-2", principal), true);
});

test("download exige ownership antes de qualquer chamada ao MPT", async () => {
  await assert.rejects(
    () => getDownloadUrl("task-de-outro", "/tasks/x/final-1.mp4", { adminId: 1 }),
    /forbidden/,
  );
  registerTaskOwnership("task-meu", 1);
  const url = await getDownloadUrl("task-meu", "/tasks/task-meu/final-1.mp4", { adminId: 1 });
  assert.equal(url, "http://moneyprinter-turbo:8080/tasks/task-meu/final-1.mp4");
});

test("envia x-api-key quando MPT_API_KEY está definido", async (t) => {
  const previous = process.env.MPT_API_KEY;
  process.env.MPT_API_KEY = "chave-de-teste";
  t.after(() => {
    if (previous === undefined) delete process.env.MPT_API_KEY;
    else process.env.MPT_API_KEY = previous;
  });
  let headersSeen;
  stubFetch(t, (_url, options) => {
    headersSeen = options.headers;
    return { body: { status: 200, message: "success", data: { task_id: "k1" } } };
  });
  const client = new MoneyPrinterClient("http://mpt:8080");
  await client.getTaskStatus("k1");
  assert.equal(headersSeen["x-api-key"], "chave-de-teste");
});

test("não envia x-api-key quando MPT_API_KEY está ausente", async (t) => {
  const previous = process.env.MPT_API_KEY;
  delete process.env.MPT_API_KEY;
  t.after(() => {
    if (previous !== undefined) process.env.MPT_API_KEY = previous;
  });
  let headersSeen;
  stubFetch(t, (_url, options) => {
    headersSeen = options.headers;
    return { body: { status: 200, message: "success", data: { task_id: "k2" } } };
  });
  const client = new MoneyPrinterClient("http://mpt:8080");
  await client.getTaskStatus("k2");
  assert.ok(!("x-api-key" in headersSeen));
});

test("/video: parser determinístico para gerar, status e baixar", () => {
  assert.deepEqual(videoSlashCommand("/video Rotina matinal"), {
    action: "generate",
    topic: "Rotina matinal",
    script: "",
  });
  assert.deepEqual(videoSlashCommand("/video Rotina matinal :: Acorde cedo."), {
    action: "generate",
    topic: "Rotina matinal",
    script: "Acorde cedo.",
  });
  assert.deepEqual(videoSlashCommand("/video status abc-123"), {
    action: "status",
    taskId: "abc-123",
  });
  assert.deepEqual(videoSlashCommand("/video baixar abc-123 2"), {
    action: "download",
    taskId: "abc-123",
    fileIndex: 2,
  });
  assert.deepEqual(videoSlashCommand("/video"), { action: "help" });
  assert.equal(videoSlashCommand("gere um vídeo"), null);
  assert.equal(videoSlashCommand("/videoclube x"), null);
});

test("fetchMoneyPrinterFile repassa Range e x-api-key", async (t) => {
  const previous = process.env.MPT_API_KEY;
  process.env.MPT_API_KEY = "chave-proxy";
  t.after(() => {
    if (previous === undefined) delete process.env.MPT_API_KEY;
    else process.env.MPT_API_KEY = previous;
  });
  let seen;
  stubFetch(t, (url, options) => {
    seen = { url, headers: options.headers };
    return { body: "binario" };
  });
  const response = await fetchMoneyPrinterFile("/tasks/t1/final-1.mp4", {
    range: "bytes=0-1023",
    taskId: "t1",
  });
  assert.equal(response.status, 200);
  assert.equal(seen.url, "http://moneyprinter-turbo:8080/tasks/t1/final-1.mp4");
  assert.equal(seen.headers.Range, "bytes=0-1023");
  assert.equal(seen.headers["x-api-key"], "chave-proxy");
});

test("proxy recusa URL absoluta, path de outra task, traversal e redirect", async (t) => {
  const previous = process.env.MPT_API_KEY;
  process.env.MPT_API_KEY = "nao-vazar";
  t.after(() => {
    if (previous === undefined) delete process.env.MPT_API_KEY;
    else process.env.MPT_API_KEY = previous;
  });
  let calls = 0;
  stubFetch(t, () => {
    calls += 1;
    return { status: 302, body: "redirect" };
  });

  await assert.rejects(
    () => fetchMoneyPrinterFile("https://evil.example/x.mp4", { taskId: "t1" }),
    /invalid file path|does not belong/,
  );
  await assert.rejects(
    () => fetchMoneyPrinterFile("/tasks/outra-task/final-1.mp4", { taskId: "t1" }),
    /does not belong/,
  );
  await assert.rejects(
    () => fetchMoneyPrinterFile("/tasks/t1/../segredo.mp4", { taskId: "t1" }),
    /invalid file path/,
  );
  await assert.rejects(
    () => fetchMoneyPrinterFile("/tasks/t1/%2e%2e%2fsegredo.mp4", { taskId: "t1" }),
    /encoded path/,
  );
  await assert.rejects(
    () => fetchMoneyPrinterFile("/tasks/t1/final-1.mp4", { taskId: "t1" }),
    /redirect not allowed/,
  );
  assert.equal(calls, 1, "só a chamada válida chegou ao fetch");
});

test("proxy recusa base com caminho ou esquema não HTTP", async () => {
  await assert.rejects(
    () =>
      fetchMoneyPrinterFile("/tasks/t1/final-1.mp4", {
        taskId: "t1",
        baseUrl: "http://mpt:8080/outro",
      }),
    /origin/,
  );
  await assert.rejects(
    () =>
      fetchMoneyPrinterFile("/tasks/t1/final-1.mp4", {
        taskId: "t1",
        baseUrl: "file:///etc/passwd",
      }),
    /invalid base/,
  );
  await assert.rejects(
    () =>
      fetchMoneyPrinterFile("/tasks/t1/final-1.mp4", {
        taskId: "t1",
        baseUrl: "https://evil.example",
      }),
    /host not allowed/,
  );
});

test("URLs de download/stream respeitam o formato devolvido por task.videos", async () => {
  const client = new MoneyPrinterClient("http://mpt:8080");
  // caminho publicado pelo mount estático
  assert.equal(
    await client.getDownloadUrl("/tasks/abc/final-1.mp4"),
    "http://mpt:8080/tasks/abc/final-1.mp4",
  );
  // caminho relativo ao diretório da task (endpoint da API)
  assert.equal(
    await client.getDownloadUrl("abc/final-1.mp4"),
    "http://mpt:8080/api/v1/download/abc/final-1.mp4",
  );
  assert.equal(
    await client.getStreamUrl("/tasks/abc/final-1.mp4"),
    "http://mpt:8080/tasks/abc/final-1.mp4",
  );
  // URL absoluta passa intacta
  assert.equal(await client.getDownloadUrl("https://cdn/x.mp4"), "https://cdn/x.mp4");
});
