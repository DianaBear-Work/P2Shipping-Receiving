const statuses = new Set([
  "Expected", "Received", "Needs Sorting", "Stored", "Ready for Pickup",
  "Out for Delivery", "Delivered", "Picked Up", "Returned", "Exception"
]);
const locations = new Set([
  "Shipping & Receiving", "Warehouse", "IT Department", "HR Office",
  "Front Office", "Maintenance", "Quality", "Production", "Other",
  "Unknown / Needs Sorting"
]);
const carriers = new Set(["UPS", "FedEx", "USPS", "DHL", "Other"]);
let cachedAccessKeys;
let cachedAccessKeysUntil = 0;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), character => character.charCodeAt(0));
}

function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function getAccessKeys(teamDomain, forceRefresh = false) {
  if (!forceRefresh && cachedAccessKeys && Date.now() < cachedAccessKeysUntil) {
    return cachedAccessKeys;
  }
  let response;
  try {
    response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  } catch (error) {
    console.error("Cloudflare Access signing-key request failed.", error);
    throw new HttpError(503, "Could not reach Cloudflare Access to validate sign-in.");
  }
  if (!response.ok) throw new HttpError(503, "Could not load Cloudflare Access signing keys.");
  let keys;
  try {
    keys = await response.json();
  } catch (error) {
    console.error("Cloudflare Access returned invalid signing-key JSON.", error);
    throw new HttpError(503, "Cloudflare Access returned invalid signing keys.");
  }
  if (!Array.isArray(keys.keys)) throw new HttpError(503, "Cloudflare Access returned an invalid signing-key set.");
  cachedAccessKeys = keys.keys;
  cachedAccessKeysUntil = Date.now() + 10 * 60 * 1000;
  return cachedAccessKeys;
}

async function verifyAccessToken(request, env) {
  const teamDomain = String(env.ACCESS_TEAM_DOMAIN || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const audience = String(env.ACCESS_AUD || "").trim();
  if (!/^[a-z0-9.-]+$/.test(teamDomain) || !audience) {
    throw new HttpError(503, "Cloudflare Access is not configured for this application.");
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new HttpError(401, "Sign in with your approved Cloudflare Access account.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpError(401, "The sign-in token is invalid.");

  let header;
  let claims;
  try {
    header = decodeJsonPart(parts[0]);
    claims = decodeJsonPart(parts[1]);
  } catch {
    throw new HttpError(401, "The sign-in token is invalid.");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    throw new HttpError(401, "The sign-in token uses an unsupported signature.");
  }

  let key = (await getAccessKeys(teamDomain)).find(candidate => candidate.kid === header.kid);
  if (!key) key = (await getAccessKeys(teamDomain, true)).find(candidate => candidate.kid === header.kid);
  if (!key || key.kty !== "RSA") throw new HttpError(401, "The sign-in token key is not recognized.");

  let validSignature = false;
  try {
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      key,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    validSignature = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    throw new HttpError(401, "The sign-in token signature could not be verified.");
  }

  const now = Math.floor(Date.now() / 1000);
  const tokenAudiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !validSignature ||
    claims.iss !== `https://${teamDomain}` ||
    !tokenAudiences.includes(audience) ||
    !Number.isFinite(claims.exp) ||
    claims.exp < now - 60 ||
    (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 60)) ||
    typeof claims.email !== "string" ||
    !claims.email.includes("@")
  ) {
    throw new HttpError(401, "Your sign-in token is invalid or expired.");
  }
  return { email: claims.email.toLowerCase(), subject: String(claims.sub || "") };
}

function requireMethod(request, expected) {
  if (request.method !== expected) throw new HttpError(405, "Method not allowed.");
}

function requiredText(value, label, maxLength, optional = false) {
  if (typeof value !== "string") {
    if (optional && (value === undefined || value === null)) return "";
    throw new HttpError(400, `${label} must be text.`);
  }
  const result = value.trim();
  if (!optional && !result) throw new HttpError(400, `${label} is required.`);
  if (result.length > maxLength) throw new HttpError(400, `${label} must be ${maxLength} characters or fewer.`);
  return result;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, "A valid received date is required.");
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "A valid received date is required.");
  }
  return value;
}

function validatePackage(body) {
  const packageId = requiredText(body.packageId, "Package ID", 45);
  if (!/^WIL-PKG-[A-F0-9]{32}$/.test(packageId)) throw new HttpError(400, "Package ID has an invalid format.");
  const carrier = requiredText(body.carrier, "Carrier", 20);
  if (!carriers.has(carrier)) throw new HttpError(400, "Select a supported carrier.");
  const recipientEmail = requiredText(body.recipientEmail, "Recipient email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) throw new HttpError(400, "Enter a valid recipient email.");
  const quantity = Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw new HttpError(400, "Quantity must be a whole number from 1 to 999.");
  const location = requiredText(body.location, "Location", 100);
  if (!locations.has(location)) throw new HttpError(400, "Select a supported package location.");
  const status = "Received";
  return {
    packageId,
    carrier,
    trackingNumber: requiredText(body.trackingNumber, "Tracking number", 120, true),
    recipientName: requiredText(body.recipientName, "Recipient name", 100),
    recipientEmail,
    department: requiredText(body.department, "Department", 100),
    facility: requiredText(body.facility, "Facility", 100),
    dateReceived: validDate(body.dateReceived),
    description: requiredText(body.description, "Description", 160, true),
    purchaseOrderNumber: requiredText(body.purchaseOrderNumber, "PO number", 100, true),
    serialNumber: requiredText(body.serialNumber, "Serial number", 100, true),
    quantity,
    notes: requiredText(body.notes, "Notes", 1000, true),
    location,
    locationDetails: requiredText(body.locationDetails, "Location details", 180, true),
    status
  };
}

function mapPackage(row, history) {
  return {
    packageId: row.package_id,
    carrier: row.carrier,
    trackingNumber: row.tracking_number,
    recipientName: row.recipient_name,
    recipientEmail: row.recipient_email,
    department: row.department,
    facility: row.facility,
    dateReceived: row.date_received,
    receivedBy: row.received_by,
    description: row.description,
    purchaseOrderNumber: row.purchase_order_number,
    serialNumber: row.serial_number,
    quantity: row.quantity,
    notes: row.notes,
    location: row.location,
    locationDetails: row.location_details,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    pickedUpBy: row.picked_up_by,
    pickedUpRecordedBy: row.picked_up_recorded_by,
    pickedUpAt: row.picked_up_at,
    history: history.filter(event => event.package_id === row.package_id).map(event => ({
      action: event.action,
      detail: event.detail,
      employee: event.employee,
      time: event.time
    }))
  };
}

async function listPackages(env) {
  const [packageResult, historyResult] = await Promise.all([
    env.DB.prepare("SELECT * FROM packages ORDER BY created_at DESC").all(),
    env.DB.prepare("SELECT * FROM package_history ORDER BY time DESC").all()
  ]);
  return packageResult.results.map(row => mapPackage(row, historyResult.results));
}

async function createPackage(request, env, identity) {
  if (Number(request.headers.get("Content-Length") || 0) > 32768) {
    throw new HttpError(413, "Package details are too large.");
  }
  let body;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Package details must be a JSON object.");
  const record = validatePackage(body);
  const now = new Date().toISOString();
  const registeredDetail = `${record.carrier} package registered`;
  const receivedDetail = record.locationDetails ? `${record.location}, ${record.locationDetails}` : record.location;

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO packages (
      package_id, carrier, tracking_number, recipient_name, recipient_email, department,
      facility, date_received, received_by, description, purchase_order_number,
      serial_number, quantity, notes, location, location_details, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      record.packageId, record.carrier, record.trackingNumber, record.recipientName,
      record.recipientEmail, record.department, record.facility, record.dateReceived,
      identity.email, record.description, record.purchaseOrderNumber, record.serialNumber,
      record.quantity, record.notes, record.location, record.locationDetails,
      record.status, now, now
    ),
    env.DB.prepare(`INSERT INTO package_history (package_id, action, detail, employee, time)
      VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)`).bind(
      record.packageId, "Package Registered", registeredDetail, identity.email, now,
      record.packageId, "Package Received", receivedDetail, identity.email, now
    )
  ]);
  const created = (await listPackages(env)).find(item => item.packageId === record.packageId);
  return json(created, 201);
}

async function updatePackage(request, env, identity, packageId) {
  if (Number(request.headers.get("Content-Length") || 0) > 16384) {
    throw new HttpError(413, "Package update is too large.");
  }
  let body;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Package update must be a JSON object.");
  const current = await env.DB.prepare("SELECT * FROM packages WHERE package_id = ?").bind(packageId).first();
  if (!current) throw new HttpError(404, "Package not found.");

  const action = requiredText(body.action, "Action", 20);
  const notes = requiredText(body.notes, "Notes", 500, true);
  const now = new Date().toISOString();
  let detail;
  let update;
  let actionName;
  if (action === "move") {
    const location = requiredText(body.location, "Location", 100);
    if (!locations.has(location)) throw new HttpError(400, "Select a supported package location.");
    const locationDetails = requiredText(body.locationDetails, "Location details", 180, true);
    const before = current.location_details ? `${current.location}, ${current.location_details}` : current.location;
    const after = locationDetails ? `${location}, ${locationDetails}` : location;
    if (before === after) throw new HttpError(400, "Choose a different location or update the location details.");
    actionName = "Package Moved";
    detail = `${before} → ${after}${notes ? ` · ${notes}` : ""}`;
    update = env.DB.prepare("UPDATE packages SET location = ?, location_details = ?, updated_at = ? WHERE package_id = ?")
      .bind(location, locationDetails, now, packageId);
  } else if (action === "status") {
    const status = requiredText(body.status, "Status", 40);
    if (!statuses.has(status)) throw new HttpError(400, "Select a supported package status.");
    if (status === "Picked Up") throw new HttpError(400, "Use the pickup confirmation action to mark a package picked up.");
    actionName = "Status Changed";
    detail = `${current.status} → ${status}${notes ? ` · ${notes}` : ""}`;
    update = env.DB.prepare("UPDATE packages SET status = ?, updated_at = ? WHERE package_id = ?")
      .bind(status, now, packageId);
  } else if (action === "pickup") {
    if (current.status === "Picked Up") throw new HttpError(409, "This package has already been checked out.");
    const pickedUpBy = requiredText(body.pickedUpBy, "Person collecting package", 100);
    actionName = "Package Picked Up";
    detail = `${current.status} → Picked Up · Collected by ${pickedUpBy}${notes ? ` · ${notes}` : ""}`;
    update = env.DB.prepare(`UPDATE packages SET status = 'Picked Up', picked_up_by = ?,
      picked_up_recorded_by = ?, picked_up_at = ?, updated_at = ? WHERE package_id = ?`)
      .bind(pickedUpBy, identity.email, now, now, packageId);
  } else {
    throw new HttpError(400, "Unsupported package action.");
  }

  await env.DB.batch([
    update,
    env.DB.prepare("INSERT INTO package_history (package_id, action, detail, employee, time) VALUES (?, ?, ?, ?, ?)")
      .bind(packageId, actionName, detail, identity.email, now)
  ]);
  return json((await listPackages(env)).find(item => item.packageId === packageId));
}

async function handleApi(request, env, identity) {
  const url = new URL(request.url);
  if (url.pathname === "/api/me") {
    requireMethod(request, "GET");
    return json({ email: identity.email });
  }
  if (url.pathname === "/api/packages") {
    if (request.method === "GET") return json(await listPackages(env));
    if (request.method === "POST") return createPackage(request, env, identity);
    throw new HttpError(405, "Method not allowed.");
  }

  const actionMatch = url.pathname.match(/^\/api\/packages\/([^/]+)\/actions$/);
  if (!actionMatch) throw new HttpError(404, "Not found.");

  let packageId;
  try {
    packageId = decodeURIComponent(actionMatch[1]);
  } catch {
    throw new HttpError(400, "Invalid package ID.");
  }
  if (!/^WIL-PKG-[A-F0-9]{32}$/.test(packageId)) throw new HttpError(400, "Invalid package ID.");

  requireMethod(request, "POST");
  return updatePackage(request, env, identity, packageId);
}

export default {
  async fetch(request, env) {
    try {
      const identity = await verifyAccessToken(request, env);
      const url = new URL(request.url);
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, identity);
      }
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
      headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("X-Frame-Options", "DENY");
      headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error("Package Tracker request failed", error);
      return json({ error: "The request could not be completed. Try again or contact the site administrator." }, 500);
    }
  }
};
