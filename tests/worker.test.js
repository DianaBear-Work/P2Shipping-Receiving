import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/worker.js";

test("does not serve assets without a verified Cloudflare Access identity", async () => {
  let assetsRequested = false;
  const response = await worker.fetch(new Request("https://packages.example.com/"), {
    ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
    ACCESS_AUD: "test-audience",
    ASSETS: {
      fetch() {
        assetsRequested = true;
        return new Response("unexpected");
      }
    }
  });

  assert.equal(response.status, 401);
  assert.equal(assetsRequested, false);
});

test("fails closed when Cloudflare Access is not configured", async () => {
  const response = await worker.fetch(new Request("https://packages.example.com/api/me"), {
    ASSETS: { fetch: () => new Response("unexpected") }
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Cloudflare Access is not configured for this application."
  });
});
