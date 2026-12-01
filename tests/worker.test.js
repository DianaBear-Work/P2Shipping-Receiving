import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import worker from "../src/worker.js";

const cryptoApi = globalThis.crypto || webcrypto;
let testKeyPair;
let testPublicKey;

async function accessToken(email) {
  if (!testKeyPair) {
    testKeyPair = await cryptoApi.subtle.generateKey({
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256"
    }, true, ["sign", "verify"]);
    testPublicKey = await cryptoApi.subtle.exportKey("jwk", testKeyPair.publicKey);
    testPublicKey.kid = "worker-test-key";
    testPublicKey.alg = "RS256";
    testPublicKey.use = "sig";
  }
  const encode = value => Buffer.from(value).toString("base64url");
  const header = encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid: testPublicKey.kid }));
  const payload = encode(JSON.stringify({
    iss: "https://team.cloudflareaccess.com",
    aud: "test-audience",
    exp: Math.floor(Date.now() / 1000) + 600,
    email
  }));
  const signingInput = `${header}.${payload}`;
  const signature = await cryptoApi.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    testKeyPair.privateKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
}

async function withAccessToken(email, run) {
  const originalFetch = globalThis.fetch;
  const token = await accessToken(email);
  globalThis.fetch = async (input, options) => {
    if (String(input).endsWith("/cdn-cgi/access/certs")) {
      return new Response(JSON.stringify({ keys: [testPublicKey] }), {
        headers: { "Content-Type": "application/json" }
      });
    }
    return originalFetch(input, options);
  };
  try {
    return await run(token);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function mockDatabase({ status = "Ready for Pickup", changes = 1, rows = [] } = {}) {
  const batches = [];
  const db = {
    batches,
    prepare(sql) {
      return {
        sql,
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async first() {
          if (sql.includes("signature_png_base64")) {
            return { signature_png_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB" };
          }
          return { status };
        },
        async all() {
          return { results: rows };
        }
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map((statement, index) => ({
        meta: { changes: index === 0 ? changes : 1 }
      }));
    }
  };
  return db;
}

const accessEnv = {
  ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
  ACCESS_AUD: "test-audience"
};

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

test("kiosk search is limited to available package fields and dedicated Access identity", async () => {
  const db = mockDatabase({
    rows: [{
      package_id: "WIL-PKG-0123456789ABCDEF0123456789ABCDEF",
      recipient_name: "Test Recipient",
      description: "Test box",
      purchase_order_number: "PO-123",
      serial_number: "SN-456",
      tracking_number: "TRACK-789",
      quantity: 1,
      status: "Ready for Pickup",
      recipient_email: "private@example.com"
    }]
  });
  const env = { ...accessEnv, KIOSK_ACCESS_EMAIL: "kiosk@vertiv.com", DB: db };

  await withAccessToken("operator@vertiv.com", async token => {
    const denied = await worker.fetch(new Request("https://packages.example.com/api/kiosk/packages?q=PO-123", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }), env);
    assert.equal(denied.status, 403);
  });

  await withAccessToken("kiosk@vertiv.com", async token => {
    const response = await worker.fetch(new Request("https://packages.example.com/api/kiosk/packages?q=PO-123", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [{
      packageId: "WIL-PKG-0123456789ABCDEF0123456789ABCDEF",
      recipientName: "Test Recipient",
      description: "Test box",
      purchaseOrderNumber: "PO-123",
      serialNumber: "SN-456",
      trackingNumber: "TRACK-789",
      quantity: 1,
      status: "Ready for Pickup"
    }]);

    const adminApi = await worker.fetch(new Request("https://packages.example.com/api/packages", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }), env);
    assert.equal(adminApi.status, 403);

    let assetsRequested = false;
    const adminPage = await worker.fetch(new Request("https://packages.example.com/", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }), {
      ...env,
      ASSETS: {
        fetch() {
          assetsRequested = true;
          return new Response("unexpected");
        }
      }
    });
    assert.equal(adminPage.status, 403);
    assert.equal(assetsRequested, false);
  });
});

test("kiosk endpoints remain disabled until a dedicated Access email is configured", async () => {
  const response = await withAccessToken("operator@vertiv.com", async token =>
    worker.fetch(new Request("https://packages.example.com/api/kiosk/me", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }), accessEnv)
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /dedicated Cloudflare Access email/);
});

test("kiosk checkout saves package status, collector email, signature, and audit history", async () => {
  const db = mockDatabase();
  const env = { ...accessEnv, KIOSK_ACCESS_EMAIL: "kiosk@vertiv.com", DB: db };
  const signature = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
  const packageId = "WIL-PKG-0123456789ABCDEF0123456789ABCDEF";

  await withAccessToken("kiosk@vertiv.com", async token => {
    const response = await worker.fetch(new Request(`https://packages.example.com/api/kiosk/packages/${packageId}/checkout`, {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "Collector@Vertiv.com", signature })
    }), env);

    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.packageId, packageId);
    assert.equal(result.status, "Picked Up");
    assert.equal(result.email, "collector@vertiv.com");

    const [update, signatureInsert, historyInsert] = db.batches[0];
    assert.match(update.sql, /status NOT IN \('Picked Up', 'Returned'\)/);
    assert.equal(update.values[0], "collector@vertiv.com");
    assert.equal(update.values[1], "kiosk@vertiv.com");
    assert.equal(signatureInsert.values[1], packageId);
    assert.equal(signatureInsert.values[2], "collector@vertiv.com");
    assert.equal(signatureInsert.values[3], signature.slice("data:image/png;base64,".length));
    assert.match(historyInsert.values[2], /Email entered at kiosk: collector@vertiv\.com/);
    assert.equal(historyInsert.values[3], "kiosk@vertiv.com");
  });
});

test("kiosk checkout rejects an invalid signature and prevents concurrent duplicate pickup", async () => {
  const packageId = "WIL-PKG-0123456789ABCDEF0123456789ABCDEF";
  const env = { ...accessEnv, KIOSK_ACCESS_EMAIL: "kiosk@vertiv.com", DB: mockDatabase() };

  await withAccessToken("kiosk@vertiv.com", async token => {
    const invalid = await worker.fetch(new Request(`https://packages.example.com/api/kiosk/packages/${packageId}/checkout`, {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "collector@vertiv.com", signature: "not-an-image" })
    }), env);
    assert.equal(invalid.status, 400);
    assert.equal(env.DB.batches.length, 0);
  });

  const duplicateEnv = {
    ...accessEnv,
    KIOSK_ACCESS_EMAIL: "kiosk@vertiv.com",
    DB: mockDatabase({ changes: 0 })
  };
  await withAccessToken("kiosk@vertiv.com", async token => {
    const response = await worker.fetch(new Request(`https://packages.example.com/api/kiosk/packages/${packageId}/checkout`, {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "collector@vertiv.com",
        signature: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"
      })
    }), duplicateEnv);
    assert.equal(response.status, 409);
  });
});
