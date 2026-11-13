// tests/reach.test.mjs
// Testes unitários para o motor Agent Reach integrado ao JARVIS
import { test } from "node:test";
import assert from "node:assert/strict";

const testPrincipal = {
  type: "service",
  adminId: "test-reach-admin",
  scopes: ["web", "media:read", "media:generate"],
};

import {
  SCHEMA_VERSION,
  REACH_CHANNELS,
  createEnvelope,
  youtubeChannel,
  githubChannel,
  redditChannel,
  v2exChannel,
  bilibiliChannel,
  xueqiuChannel,
  webChannel,
  reachRead,
  reachDoctor,
  setReachFetcher,
  setYtdlpRunner,
} from "../server/reach.js";
import { setSearchFetcher } from "../server/research-search.js";

test("reach: schema_version e envelope padronizado v1", () => {
  const env = createEnvelope({
    ok: true,
    channel: "github",
    action: "search",
    backend: "github-public-api",
    items: [{ id: 1, name: "repo" }],
    meta: { query: "test" },
  });

  assert.equal(env.schema_version, SCHEMA_VERSION);
  assert.equal(env.ok, true);
  assert.equal(env.channel, "github");
  assert.equal(env.action, "search");
  assert.equal(env.backend, "github-public-api");
  assert.equal(env.items.length, 1);
  assert.equal(env.meta.total, 1);
  assert.equal(env.error, null);

  const errEnv = createEnvelope({
    ok: false,
    channel: "reddit",
    action: "read",
    error: { code: "RATE_LIMITED", message: "Too many requests" },
  });
  assert.equal(errEnv.ok, false);
  assert.equal(errEnv.error.code, "RATE_LIMITED");
  assert.equal(errEnv.error.message, "Too many requests");
});

test("reach: canal youtube (search, info, transcript)", async () => {
  setYtdlpRunner(async (action, args) => {
    if (action === "search") {
      return [{ id: "abc12345678", title: "Vídeo de Teste", channel: "Canal A" }];
    }
    if (action === "transcript") {
      return { videoId: args.videoId, lang: args.lang, transcript: "Olá mundo do teste" };
    }
    if (action === "info") {
      return { id: args.videoId, title: "Vídeo Info", duration: 120 };
    }
    throw new Error("unknown_action");
  });

  const searchRes = await youtubeChannel.search("inteligência artificial", { limit: 1 });
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.channel, "youtube");
  assert.equal(searchRes.items[0].id, "abc12345678");

  const transRes = await youtubeChannel.transcript("https://www.youtube.com/watch?v=abc12345678");
  assert.equal(transRes.ok, true);
  assert.equal(transRes.items[0].videoId, "abc12345678");

  const infoRes = await youtubeChannel.info("abc12345678");
  assert.equal(infoRes.ok, true);
  assert.equal(infoRes.items[0].title, "Vídeo Info");

  setYtdlpRunner(null);
});

test("reach: canal github (search, repo, issues)", async () => {
  setReachFetcher(async (url) => {
    if (url.includes("/search/repositories")) {
      return {
        total_count: 1,
        items: [
          {
            full_name: "owner/cool-repo",
            name: "cool-repo",
            owner: { login: "owner" },
            stargazers_count: 42,
          },
        ],
      };
    }
    if (url.includes("/repos/owner/cool-repo/readme")) {
      return "# Cool Repo Readme";
    }
    if (url.includes("/repos/owner/cool-repo/issues")) {
      return [{ number: 1, title: "Bug no app", state: "open", comments: 2 }];
    }
    if (url.includes("/repos/owner/cool-repo")) {
      return {
        full_name: "owner/cool-repo",
        stargazers_count: 42,
        default_branch: "main",
      };
    }
    throw new Error("not_found");
  });

  const searchRes = await githubChannel.search("cool-repo");
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.items[0].full_name, "owner/cool-repo");

  const repoRes = await githubChannel.repo("owner", "cool-repo");
  assert.equal(repoRes.ok, true);
  assert.ok(repoRes.items[0].readme.includes("Cool Repo Readme"));

  const issuesRes = await githubChannel.issues("owner", "cool-repo");
  assert.equal(issuesRes.ok, true);
  assert.equal(issuesRes.items[0].number, 1);

  setReachFetcher(null);
});

test("reach: canal reddit (search, read com comentários)", async () => {
  setReachFetcher(async (url) => {
    if (url.includes("/search.json")) {
      return {
        data: {
          children: [
            {
              data: {
                id: "xyz1",
                title: "Discussão sobre IA",
                subreddit: "technology",
                score: 150,
                permalink: "/r/technology/comments/xyz1/discussao",
              },
            },
          ],
        },
      };
    }
    if (url.includes("/comments/xyz1.json")) {
      return [
        {
          data: {
            children: [
              {
                data: {
                  id: "xyz1",
                  title: "Discussão sobre IA",
                  selftext: "Texto principal do post",
                  permalink: "/r/technology/comments/xyz1/discussao",
                },
              },
            ],
          },
        },
        {
          data: {
            children: [
              { data: { author: "user1", score: 25, body: "Primeiro comentário" } },
              { data: { author: "user2", score: 10, body: "Segundo comentário" } },
            ],
          },
        },
      ];
    }
    throw new Error("reddit_404");
  });

  const searchRes = await redditChannel.search("IA");
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.items[0].id, "xyz1");

  const readRes = await redditChannel.read("xyz1");
  assert.equal(readRes.ok, true);
  assert.equal(readRes.items[0].title, "Discussão sobre IA");
  assert.equal(readRes.items[0].comments.length, 2);

  setReachFetcher(null);
});

test("reach: canal v2ex, bilibili e xueqiu", async () => {
  setReachFetcher(async (url) => {
    if (url.includes("v2ex.com/api/topics/hot.json")) {
      return [{ id: 999, title: "Tech Hot Topic", replies: 15, url: "https://v2ex.com/t/999" }];
    }
    if (url.includes("v2ex.com/api/topics/show.json")) {
      return [{ id: 999, title: "Tech Hot Topic", content: "Conteúdo do post" }];
    }
    if (url.includes("v2ex.com/api/replies/show.json")) {
      return [{ member: { username: "dev1" }, content: "Resposta legal" }];
    }
    if (url.includes("bilibili.com")) {
      return {
        code: 0,
        data: { bvid: "BV123456", title: "Vídeo Bilibili", stat: { view: 5000 } },
      };
    }
    if (url.includes("xueqiu.com")) {
      return {
        data: { quote: { symbol: "AAPL", current: 220.5, name: "Apple Inc." } },
      };
    }
    throw new Error("endpoint_not_found");
  });

  const hotV2ex = await v2exChannel.hot();
  assert.equal(hotV2ex.ok, true);
  assert.equal(hotV2ex.items[0].id, 999);

  const topicV2ex = await v2exChannel.topic(999);
  assert.equal(topicV2ex.ok, true);
  assert.equal(topicV2ex.items[0].replies.length, 1);

  const biliRes = await bilibiliChannel.info("BV123456");
  assert.equal(biliRes.ok, true);
  assert.equal(biliRes.items[0].title, "Vídeo Bilibili");

  const xueqiuRes = await xueqiuChannel.quote("AAPL");
  assert.equal(xueqiuRes.ok, true);
  assert.equal(xueqiuRes.items[0].current, 220.5);

  setReachFetcher(null);
});

test("reach: roteamento automático de URLs (reachRead)", async () => {
  setYtdlpRunner(async () => [{ videoId: "dQw4w9WgXcQ", title: "Never Gonna Give You Up" }]);
  setReachFetcher(async (url) => {
    if (url.includes("github.com/torvalds/linux")) {
      return { full_name: "torvalds/linux", stargazers_count: 170000 };
    }
    return {};
  });

  const ytRead = await reachRead("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(ytRead.channel, "youtube");

  const ghRead = await reachRead("https://github.com/torvalds/linux");
  assert.equal(ghRead.channel, "github");

  setYtdlpRunner(null);
  setReachFetcher(null);
});

test("reach: reachDoctor verifica canais", async () => {
  setYtdlpRunner(async () => true);
  const doc = await reachDoctor();
  assert.equal(doc.ok, true);
  assert.equal(doc.channels.youtube.status, "ready");
  assert.equal(doc.channels.github.status, "ready");
  assert.equal(doc.channels.reddit.status, "ready");
  setYtdlpRunner(null);
});

test("reach: execução de ferramentas via callTool (reach_search, reach_read, reach_doctor)", async () => {
  const { callTool } = await import("../server/tools.js");

  setReachFetcher(async (url) => {
    if (url.includes("github.com")) {
      return { total_count: 1, items: [{ full_name: "test/repo" }] };
    }
    return {};
  });

  const searchOut = await callTool(
    "reach_search",
    { channel: "github", query: "test/repo", limit: 1 },
    { principal: testPrincipal },
  );
  const parsedSearch = JSON.parse(searchOut);
  assert.equal(parsedSearch.ok, true);
  assert.equal(parsedSearch.channel, "github");

  const docOut = await callTool("reach_doctor", {}, { principal: testPrincipal });
  const parsedDoc = JSON.parse(docOut);
  assert.equal(parsedDoc.ok, true);

  setReachFetcher(null);
});
