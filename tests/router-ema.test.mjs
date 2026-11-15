// Fase 3 — A2b: Migration v35, EMA feedback loop anti-drift e POST /api/router/feedback.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-a2b-ema-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { migrate, MIGRATIONS, targetVersion } = await import("../server/migrations.js");
const { db, auth } = await import("../server/db.js");
const { createApp } = await import("../server/index.js");
const { chatExchange, getConversation } = await import("../server/conversations.js");
const llm = await import("../server/llm.js");

const PW = "senha-muito-forte-a2b";
const ORIGIN = "http://localhost:8080";
let adminA = null;
let adminB = null;
let server = null;
let base = "";

async function loginAs(username, password) {
  const r = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(r.status, 200);
  const { csrf } = await r.json();
  return { cookie: r.headers.get("set-cookie").split(";")[0], csrf };
}

before(async () => {
  const { token } = auth.ensureBootstrap();
  adminA = auth.setupFirstAdmin({ token, username: "ana_a2b", password: PW }).id;
  adminB = auth.createAdmin(
    { adminId: adminA },
    { username: "bia_a2b", password: "outra-senha-bem-forte-a2b", currentPassword: PW },
  ).id;
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server?.close());

test("v34 → v35 cria router_param_profiles e router_feedback_events preservando ownership", () => {
  const mDir = mkdtempSync(join(tmpdir(), "jarvis-mig35-"));
  const mdb = new DatabaseSync(join(mDir, "jarvis.db"));
  try {
    mdb.exec("PRAGMA journal_mode = WAL");
    migrate(mdb, mDir, { migrations: MIGRATIONS.filter((m) => m.version <= 34) });
    const at = new Date().toISOString();
    mdb
      .prepare(
        "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES ('adm-35','adm35','scrypt$00$00',1,?)",
      )
      .run(at);
    mdb
      .prepare(
        "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('memory','m-35','adm-35',?,'created')",
      )
      .run(at);

    const res = migrate(mdb, mDir);
    assert.ok(res.to >= 35);
    assert.equal(res.to, targetVersion());
    for (const table of ["router_param_profiles", "router_feedback_events"]) {
      assert.equal(
        mdb.prepare("SELECT type FROM sqlite_master WHERE name=?").get(table)?.type,
        "table",
        table,
      );
    }
    assert.equal(
      mdb
        .prepare(
          "SELECT owner_admin_id FROM ownership WHERE resource_type='memory' AND resource_id='m-35'",
        )
        .get().owner_admin_id,
      "adm-35",
    );
  } finally {
    mdb.close();
  }
});

test("A2b EMA: exige mínimo 3 amostras, peso <= 50% e respeita tetos rígidos anti-drift", () => {
  assert.equal(typeof llm.recordRouterFeedback, "function");
  assert.equal(typeof llm.getLearnedRouterProfiles, "function");

  // 2 amostras ainda NÃO alteram a baseline de general (temperature 0.4)
  for (let i = 0; i < 2; i++) {
    llm.recordRouterFeedback({
      adminId: adminA,
      subprofile: "general",
      rating: 1,
      temperature: 0.85,
      topP: 0.95,
    });
  }
  const beforeThreshold = llm.resolveTaskSamplingProfile("Explique o que é fotografia.", {
    adminId: adminA,
  });
  assert.equal(beforeThreshold.subProfile, "general");
  assert.equal(beforeThreshold.sampling.temperature, 0.4);

  // 3ª amostra ativa o aprendizado com teto de 50% de peso sobre baseline
  llm.recordRouterFeedback({
    adminId: adminA,
    subprofile: "general",
    rating: 1,
    temperature: 0.85,
    topP: 0.95,
  });
  const afterThreshold = llm.resolveTaskSamplingProfile("Explique o que é fotografia.", {
    adminId: adminA,
  });
  assert.ok(afterThreshold.sampling.temperature > 0.4);
  assert.ok(
    afterThreshold.sampling.temperature <= 0.65,
    `peso <= 50% impede salto total até 0.85: obteve ${afterThreshold.sampling.temperature}`,
  );

  // Sem adminId mantém comportamento estático puro (zero DB)
  const staticOnly = llm.resolveTaskSamplingProfile("Explique o que é fotografia.");
  assert.equal(staticOnly.sampling.temperature, 0.4);

  // Anti-drift absoluto: 10 feedbacks 👍 com temperature alta não rompem teto <= 0.25 com tools/RAG
  for (let i = 0; i < 10; i++) {
    llm.recordRouterFeedback({
      adminId: adminA,
      subprofile: "code_engineering",
      rating: 1,
      temperature: 1.5,
      topP: 1.0,
    });
  }
  const codeWithTools = llm.resolveTaskSamplingProfile("Refatore esta função JS com bug.", {
    adminId: adminA,
    hasTools: true,
    hasRagContext: true,
  });
  assert.ok(codeWithTools.sampling.temperature <= 0.25);
  assert.ok(codeWithTools.sampling.top_p <= 0.85);

  // Feedbacks negativos 👎 reduzem suavemente mas não descem abaixo do piso seguro (0.05)
  for (let i = 0; i < 10; i++) {
    llm.recordRouterFeedback({
      adminId: adminB,
      subprofile: "creative_drafting",
      rating: -1,
      temperature: 0.1,
      topP: 0.7,
    });
  }
  const profB = llm
    .getLearnedRouterProfiles(adminB)
    .find((p) => p.subprofile === "creative_drafting");
  assert.ok(profB.ema_temperature >= 0.05 && profB.ema_temperature <= 0.85);
  assert.ok(profB.ema_top_p >= 0.65 && profB.ema_top_p <= 0.95);
});

test("POST /api/router/feedback exige sessão/CSRF, registra 👍/👎 e isola ownership", async () => {
  const ex = await chatExchange(
    adminA,
    { conversationId: null, message: "Debugar função SQL", clientMsgId: crypto.randomUUID() },
    async () => ({
      reply: "Resposta técnica.",
      reasoning: "",
      tools: [],
      pending: [],
      routing: {
        profile: "code_engineering",
        subProfile: "code_engineering",
        sampling: { temperature: 0.15, top_p: 0.85 },
      },
    }),
  );

  // Sem sessão -> 401
  const unauth = await fetch(`${base}/api/router/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({
      conversationId: ex.conversation.id,
      messageId: ex.assistantMessageId,
      rating: 1,
    }),
  });
  assert.equal(unauth.status, 401);

  const sessA = await loginAs("ana_a2b", PW);
  const sessB = await loginAs("bia_a2b", "outra-senha-bem-forte-a2b");

  // Outro admin tentando avaliar mensagem da ana -> 404 (ownership)
  const crossOwner = await fetch(`${base}/api/router/feedback`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessB.cookie,
      "x-jarvis-csrf": sessB.csrf,
    },
    body: JSON.stringify({
      conversationId: ex.conversation.id,
      messageId: ex.assistantMessageId,
      rating: -1,
    }),
  });
  assert.equal(crossOwner.status, 404);

  // Avaliação inválida -> 400
  const invalidRating = await fetch(`${base}/api/router/feedback`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessA.cookie,
      "x-jarvis-csrf": sessA.csrf,
    },
    body: JSON.stringify({
      conversationId: ex.conversation.id,
      messageId: ex.assistantMessageId,
      rating: 5,
    }),
  });
  assert.equal(invalidRating.status, 400);

  // Dono envia 👍 -> 200 e marca meta.feedback na mensagem
  const okRes = await fetch(`${base}/api/router/feedback`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessA.cookie,
      "x-jarvis-csrf": sessA.csrf,
    },
    body: JSON.stringify({
      conversationId: ex.conversation.id,
      messageId: ex.assistantMessageId,
      rating: 1,
    }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.rating, 1);
  assert.equal(okBody.profile.subprofile, "code_engineering");

  const loaded = getConversation(adminA, ex.conversation.id);
  const astMsg = loaded.messages.find((m) => m.id === ex.assistantMessageId);
  assert.equal(astMsg.meta.feedback, 1);
});
