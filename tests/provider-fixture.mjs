import { createServer } from "node:http";

export async function startProviderFixture(handler) {
  const server = createServer(async (req, res) => {
    if (!req.url.endsWith("/chat/completions")) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await handler(`http://fixture${req.url}`, {
        body: Buffer.concat(chunks).toString(),
      });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch (error) {
      res.writeHead(500);
      res.end(String(error.message));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  process.env.JARVIS_TRUSTED_PROVIDER_URLS = base;
  return { base, close: () => new Promise((resolve) => server.close(resolve)) };
}
