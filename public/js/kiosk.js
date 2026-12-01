(() => {
  "use strict";

  const $ = selector => document.querySelector(selector);
  const searchForm = $("#search-form");
  const checkoutForm = $("#checkout-form");
  const searchPanel = $("#search-panel");
  const checkoutPanel = $("#checkout-panel");
  const successPanel = $("#success-panel");
  const searchResults = $("#search-results");
  const statusMessage = $("#kiosk-status");
  const queryInput = $("#package-query");
  const signatureCanvas = $("#signature-canvas");
  const signatureContext = signatureCanvas.getContext("2d");
  let selectedPackage = null;
  let isDrawing = false;
  let hasSignature = false;
  let inactivityTimer;
  let successTimer;

  async function apiRequest(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: options.body
        ? { "Content-Type": "application/json", ...options.headers }
        : options.headers
    });
    const contentType = response.headers.get("content-type") || "";
    const body = contentType.includes("application/json") ? await response.json() : null;
    if (!response.ok) throw new Error(body?.error || `Request failed (${response.status}).`);
    return body;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function showStatus(message, kind = "error") {
    statusMessage.textContent = message;
    statusMessage.className = `kiosk-status is-${kind}`;
    statusMessage.hidden = false;
  }

  function clearStatus() {
    statusMessage.textContent = "";
    statusMessage.hidden = true;
  }

  function packageIdentifiers(record) {
    return [
      record.trackingNumber && `Tracking: ${record.trackingNumber}`,
      record.purchaseOrderNumber && `PO: ${record.purchaseOrderNumber}`,
      record.serialNumber && `Serial: ${record.serialNumber}`
    ].filter(Boolean);
  }

  function renderSearchResults(records) {
    if (records.length === 0) {
      searchResults.innerHTML = '<p class="kiosk-empty">No available packages matched. Check the details and search again.</p>';
      return;
    }
    searchResults.innerHTML = records.map(record => `
      <article class="kiosk-result-card">
        <div>
          <h3>${escapeHtml(record.recipientName)}</h3>
          <p class="kiosk-package-id">${escapeHtml(record.packageId)}</p>
          ${record.description ? `<p>${escapeHtml(record.description)}</p>` : ""}
          ${packageIdentifiers(record).map(item => `<small>${escapeHtml(item)}</small>`).join("")}
          <small>Quantity: ${escapeHtml(record.quantity)}</small>
        </div>
        <button class="button button-primary" type="button" data-select-package="${escapeHtml(record.packageId)}">Select package</button>
      </article>
    `).join("");
  }

  function showCheckout(record) {
    selectedPackage = record;
    const identifiers = packageIdentifiers(record);
    $("#selected-package").innerHTML = `
      <strong>${escapeHtml(record.recipientName)}</strong>
      <span>${escapeHtml(record.packageId)}</span>
      ${record.description ? `<span>${escapeHtml(record.description)}</span>` : ""}
      ${identifiers.map(item => `<span>${escapeHtml(item)}</span>`).join("")}
      <span>Quantity: ${escapeHtml(record.quantity)}</span>
    `;
    searchPanel.hidden = true;
    checkoutPanel.hidden = false;
    clearStatus();
    $("#collector-email").focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function clearSignature() {
    signatureContext.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
    hasSignature = false;
  }

  function resetKiosk() {
    window.clearTimeout(successTimer);
    selectedPackage = null;
    searchForm.reset();
    checkoutForm.reset();
    searchResults.innerHTML = "";
    clearSignature();
    clearStatus();
    successPanel.hidden = true;
    checkoutPanel.hidden = true;
    searchPanel.hidden = false;
    queryInput.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetAfterInactivity() {
    window.clearTimeout(inactivityTimer);
    inactivityTimer = window.setTimeout(resetKiosk, 120000);
  }

  searchForm.addEventListener("submit", async event => {
    event.preventDefault();
    clearStatus();
    const query = queryInput.value.trim();
    if (query.length < 3) {
      showStatus("Enter at least 3 characters to search.");
      return;
    }
    const button = searchForm.querySelector('button[type="submit"]');
    button.disabled = true;
    searchResults.innerHTML = '<p class="kiosk-empty">Searching available packages…</p>';
    try {
      const records = await apiRequest(`/api/kiosk/packages?q=${encodeURIComponent(query)}`);
      renderSearchResults(records);
    } catch (error) {
      searchResults.innerHTML = "";
      showStatus(`Package search failed: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  });

  searchResults.addEventListener("click", async event => {
    const button = event.target.closest("[data-select-package]");
    if (!button) return;
    button.disabled = true;
    try {
      const query = queryInput.value.trim();
      const records = await apiRequest(`/api/kiosk/packages?q=${encodeURIComponent(query)}`);
      const record = records.find(item => item.packageId === button.dataset.selectPackage);
      if (!record) {
        showStatus("That package is no longer available. Search again.");
        searchResults.innerHTML = "";
        return;
      }
      showCheckout(record);
    } catch (error) {
      showStatus(`Package selection failed: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  });

  $("#back-to-search").addEventListener("click", () => {
    checkoutPanel.hidden = true;
    searchPanel.hidden = false;
    clearStatus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  $("#clear-signature").addEventListener("click", clearSignature);

  signatureCanvas.addEventListener("pointerdown", event => {
    const bounds = signatureCanvas.getBoundingClientRect();
    const scaleX = signatureCanvas.width / bounds.width;
    const scaleY = signatureCanvas.height / bounds.height;
    signatureCanvas.setPointerCapture(event.pointerId);
    signatureContext.beginPath();
    signatureContext.moveTo((event.clientX - bounds.left) * scaleX, (event.clientY - bounds.top) * scaleY);
    isDrawing = true;
  });

  signatureCanvas.addEventListener("pointermove", event => {
    if (!isDrawing) return;
    const bounds = signatureCanvas.getBoundingClientRect();
    const scaleX = signatureCanvas.width / bounds.width;
    const scaleY = signatureCanvas.height / bounds.height;
    signatureContext.lineWidth = 5;
    signatureContext.lineCap = "round";
    signatureContext.lineJoin = "round";
    signatureContext.strokeStyle = "#17191c";
    signatureContext.lineTo((event.clientX - bounds.left) * scaleX, (event.clientY - bounds.top) * scaleY);
    signatureContext.stroke();
    signatureContext.beginPath();
    signatureContext.moveTo((event.clientX - bounds.left) * scaleX, (event.clientY - bounds.top) * scaleY);
    hasSignature = true;
  });

  signatureCanvas.addEventListener("pointerup", () => { isDrawing = false; });
  signatureCanvas.addEventListener("pointercancel", () => { isDrawing = false; });

  checkoutForm.addEventListener("submit", async event => {
    event.preventDefault();
    clearStatus();
    if (!selectedPackage) {
      showStatus("Select a package before checking out.");
      return;
    }
    if (!checkoutForm.reportValidity()) return;
    if (!hasSignature) {
      showStatus("Draw your signature before signing out the package.");
      return;
    }

    const button = checkoutForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const email = $("#collector-email").value.trim();
      const result = await apiRequest(`/api/kiosk/packages/${encodeURIComponent(selectedPackage.packageId)}/checkout`, {
        method: "POST",
        body: JSON.stringify({ email, signature: signatureCanvas.toDataURL("image/png") })
      });
      $("#success-message").textContent = `${result.packageId} was checked out for ${result.email}.`;
      checkoutPanel.hidden = true;
      successPanel.hidden = false;
      window.scrollTo({ top: 0, behavior: "smooth" });
      successTimer = window.setTimeout(resetKiosk, 15000);
    } catch (error) {
      showStatus(`Checkout failed: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  });

  $("#new-checkout").addEventListener("click", resetKiosk);

  ["pointerdown", "keydown", "input", "touchstart"].forEach(eventName => {
    document.addEventListener(eventName, resetAfterInactivity, { passive: true });
  });

  apiRequest("/api/kiosk/me")
    .then(() => {
      resetAfterInactivity();
      queryInput.focus();
    })
    .catch(error => {
      showStatus(`Kiosk sign-in is unavailable: ${error.message}. Contact Shipping & Receiving.`);
      searchForm.querySelectorAll("input, button").forEach(control => { control.disabled = true; });
    });
})();
