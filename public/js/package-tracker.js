(() => {
  "use strict";

  const statuses = [
    "Expected",
    "Received",
    "Needs Sorting",
    "Stored",
    "Ready for Pickup",
    "Out for Delivery",
    "Delivered",
    "Picked Up",
    "Returned",
    "Exception"
  ];

  const locations = [
    "Shipping & Receiving",
    "Warehouse",
    "IT Department",
    "HR Office",
    "Front Office",
    "Maintenance",
    "Quality",
    "Production",
    "Other",
    "Unknown / Needs Sorting"
  ];

  const packages = [];
  let selectedPackageId = "";
  let activeDetailForm = "";
  let signedInEmail = "";
  let apiReady = false;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  async function apiRequest(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: options.body instanceof FormData
        ? options.headers
        : { "Content-Type": "application/json", ...options.headers }
    });
    const contentType = response.headers.get("content-type") || "";
    const body = contentType.includes("application/json") ? await response.json() : null;
    if (!response.ok) {
      throw new Error(body?.error || `Request failed (${response.status}).`);
    }
    return body;
  }

  async function refreshPackages() {
    const records = await apiRequest("/api/packages");
    packages.splice(0, packages.length, ...records);
    renderDashboard();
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

  function localDateValue(date = new Date()) {
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 10);
  }

  function makePackageId() {
    if (typeof crypto === "undefined") throw new Error("Secure random IDs are not available in this browser.");
    const value = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").toUpperCase()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
    return `WIL-PKG-${value}`;
  }

  function formatDate(value, options = { year: "numeric", month: "short", day: "numeric" }) {
    if (!value) return "—";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, options).format(date);
  }

  function formatTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
  }

  function normalize(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }

  function navigate(viewName) {
    const view = $(`#view-${viewName}`);
    if (!view) return;

    $$(".view").forEach(section => {
      const active = section === view;
      section.classList.toggle("is-visible", active);
      section.hidden = !active;
    });

    $$(".nav-item").forEach(button => {
      const active = button.dataset.view === viewName ||
        (viewName === "detail" && button.dataset.view === "packages");
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });

    if (viewName === "packages") renderPackages();
    if (viewName === "find") renderSearchResults();
    if (viewName === "dashboard") renderDashboard();
    if (viewName === "detail") renderDetail();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function toast(message, kind = "success") {
    const region = $("#toast-region");
    const item = document.createElement("div");
    item.className = `toast ${kind}`;
    item.textContent = message;
    region.append(item);
    window.setTimeout(() => item.remove(), 3600);
  }

  function setMessage(element, message, kind = "") {
    element.textContent = message;
    element.classList.toggle("is-error", kind === "error");
    element.classList.toggle("is-success", kind === "success");
  }

  function locationText(record) {
    return record.locationDetails
      ? `${record.location}, ${record.locationDetails}`
      : record.location || "Unknown / Needs Sorting";
  }

  function statusPill(status) {
    return `<span class="status-pill status-${normalize(status)}">${escapeHtml(status)}</span>`;
  }

  function renderDashboard() {
    const today = localDateValue();
    const active = packages.filter(record => !["Picked Up", "Returned"].includes(record.status));
    const metrics = [
      { label: "Total packages", value: packages.length, caption: "Shared package records", icon: "▤", style: "" },
      { label: "Received today", value: packages.filter(record => record.dateReceived === today).length, caption: "At this facility", icon: "↓", style: "green" },
      { label: "Awaiting pickup", value: packages.filter(record => record.status === "Ready for Pickup").length, caption: "Ready for the recipient", icon: "◷", style: "yellow" },
      { label: "Currently in storage", value: packages.filter(record => ["Stored", "Received"].includes(record.status)).length, caption: "Received and not picked up", icon: "▣", style: "gray" },
      { label: "Delivered", value: packages.filter(record => record.status === "Delivered").length, caption: "Marked delivered", icon: "✓", style: "green" },
      { label: "Unknown location", value: active.filter(record => record.location === "Unknown / Needs Sorting").length, caption: "Needs a location update", icon: "?", style: "yellow" },
      { label: "Needs attention", value: active.filter(record => ["Exception", "Needs Sorting"].includes(record.status) || !record.location).length, caption: "Exceptions or sorting needed", icon: "!", style: "gray" }
    ];

    $("#metric-grid").innerHTML = metrics.map(metric => `
      <article class="metric-card">
        <div class="metric-top">
          <span class="metric-label">${escapeHtml(metric.label)}</span>
          <span class="metric-icon ${metric.style}" aria-hidden="true">${escapeHtml(metric.icon)}</span>
        </div>
        <div class="metric-value">${metric.value}</div>
        <div class="metric-caption">${escapeHtml(metric.caption)}</div>
      </article>
    `).join("");

    const events = packages.flatMap(record => record.history.map(event => ({ ...event, record })))
      .sort((left, right) => new Date(right.time) - new Date(left.time))
      .slice(0, 6);

    const activity = $("#recent-activity");
    if (events.length === 0) {
      activity.innerHTML = `
        <div class="empty-activity">
          <span class="empty-symbol" aria-hidden="true">◷</span>
          <strong>No package activity yet</strong>
          <p>Register a package to see activity here.</p>
        </div>`;
      return;
    }

    activity.innerHTML = events.map(event => `
      <div class="activity-row">
        <span class="activity-marker" aria-hidden="true">${escapeHtml(activityIcon(event.action))}</span>
        <div class="activity-copy">
          <strong>${escapeHtml(event.action)} · ${escapeHtml(event.record.packageId)}</strong>
          <small>${escapeHtml(event.detail || event.record.recipientName)}</small>
        </div>
        <time class="activity-time" datetime="${escapeHtml(event.time)}">${escapeHtml(formatTime(event.time))}</time>
      </div>
    `).join("");
  }

  function activityIcon(action) {
    if (action.includes("Moved")) return "↗";
    if (action.includes("Picked")) return "✓";
    if (action.includes("Status")) return "↻";
    return "+";
  }

  function matches(record, query) {
    if (!query) return true;
    const text = [
      record.packageId, record.carrier, record.trackingNumber,
      record.recipientName, record.recipientEmail, record.department,
      record.facility, record.location, record.locationDetails,
      record.description, record.purchaseOrderNumber, record.serialNumber, record.status
    ].join(" ").toLowerCase();
    return text.includes(query.toLowerCase());
  }

  function filteredPackages(query, status = "") {
    return packages.filter(record => matches(record, query) && (!status || record.status === status))
      .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt));
  }

  function renderPackages() {
    const input = $("#management-search");
    const filter = $("#status-filter");
    const selectedStatus = filter.value;
    if (filter.options.length === 1) {
      statuses.forEach(status => filter.add(new Option(status, status)));
      filter.value = selectedStatus;
    }

    const records = filteredPackages(input.value.trim(), filter.value);
    $("#management-count").textContent = `${records.length} ${records.length === 1 ? "package" : "packages"}`;
    $("#package-rows").innerHTML = records.map(record => `
      <tr>
        <td>
          <button type="button" class="package-link" data-open-id="${escapeHtml(record.packageId)}">${escapeHtml(record.packageId)}</button>
          <span class="package-secondary">${escapeHtml(record.carrier)}${record.trackingNumber ? ` · ${escapeHtml(record.trackingNumber)}` : ""}</span>
        </td>
        <td class="recipient-cell">${escapeHtml(record.recipientName)}<span class="package-secondary">${escapeHtml(record.department)}</span></td>
        <td class="location-cell">${escapeHtml(record.location || "Unknown / Needs Sorting")}<small>${escapeHtml(record.locationDetails || "No additional details")}</small></td>
        <td>${statusPill(record.status)}</td>
        <td>${escapeHtml(formatDate(record.dateReceived))}</td>
      </tr>
    `).join("");
    $("#management-empty").hidden = records.length > 0;
    $(".table-wrap").hidden = records.length === 0;
  }

  function renderSearchResults() {
    const query = $("#find-search").value.trim();
    const container = $("#find-results");
    if (!query) {
      container.innerHTML = "";
      return;
    }
    const records = filteredPackages(query);
    if (records.length === 0) {
      container.innerHTML = `<div class="empty-state"><span class="empty-symbol" aria-hidden="true">⌕</span><strong>No matching packages</strong><p>Check the spelling or try a package ID or tracking number.</p></div>`;
      return;
    }
    container.innerHTML = records.map(record => `
      <article class="result-card">
        <div class="result-top">
          <div><h2>${escapeHtml(record.recipientName)}</h2><p>${escapeHtml(record.packageId)} · ${escapeHtml(record.department)}</p></div>
          ${statusPill(record.status)}
        </div>
        <div class="result-location"><strong>Current physical location</strong><span>${escapeHtml(locationText(record))}</span></div>
        <div class="result-footer">
          <small>${escapeHtml(record.carrier)}${record.trackingNumber ? ` · ${escapeHtml(record.trackingNumber)}` : ""}</small>
          <button class="button button-outline" type="button" data-open-id="${escapeHtml(record.packageId)}">View package</button>
        </div>
      </article>
    `).join("");
  }

  function renderDetail() {
    const record = packages.find(item => item.packageId === selectedPackageId);
    if (!record) {
      navigate("packages");
      return;
    }

    const actionForm = activeDetailForm === "move" ? renderMoveForm(record)
      : activeDetailForm === "status" ? renderStatusForm(record)
        : activeDetailForm === "pickup" ? renderPickupForm()
        : "";
    const canPickUp = !["Picked Up", "Returned"].includes(record.status);

    $("#detail-content").innerHTML = `
      <div class="detail-heading">
        <div>
          <p class="eyebrow">PACKAGE DETAILS</p>
          <div class="detail-title-line"><h1 id="detail-title">${escapeHtml(record.packageId)}</h1>${statusPill(record.status)}</div>
          <p class="detail-subtitle">Registered ${escapeHtml(formatDate(record.dateReceived))} · ${escapeHtml(record.carrier)}</p>
        </div>
      </div>
      <div class="detail-layout">
        <div>
          <section class="panel detail-card">
            <h2>Package information</h2>
            <p>Recipient and shipment details</p>
            <div class="detail-location">
              <small>Current physical location</small>
              <strong>${escapeHtml(record.location || "Unknown / Needs Sorting")}</strong>
              <span>${escapeHtml(record.locationDetails || "No additional directions recorded")}</span>
            </div>
            <div class="detail-fields">
              ${detailField("Recipient", record.recipientName)}
              ${detailField("Email", record.recipientEmail)}
              ${detailField("Department", record.department)}
              ${detailField("Facility", record.facility)}
              ${detailField("Carrier", record.carrier)}
              ${detailField("Tracking number", record.trackingNumber)}
              ${detailField("Description", record.description)}
              ${detailField("PO #", record.purchaseOrderNumber)}
              ${detailField("Serial #", record.serialNumber)}
              ${detailField("Quantity", record.quantity)}
              ${detailField("Received by", record.receivedBy)}
              ${record.pickedUpAt ? detailField("Picked up by", record.pickedUpBy) : ""}
              ${record.pickedUpAt ? detailField("Checkout recorded by", record.pickedUpRecordedBy) : ""}
              ${record.pickedUpAt ? detailField("Checkout time", formatTime(record.pickedUpAt)) : ""}
              ${record.hasPickupSignature ? `<div class="detail-field detail-signature"><small>Pickup signature</small><img src="/api/packages/${encodeURIComponent(record.packageId)}/pickup-signature" alt="Signature captured at kiosk" loading="lazy"></div>` : ""}
              ${detailField("Additional notes", record.notes)}
            </div>
          </section>
          <section class="panel history-card">
            <h2>Package history</h2>
            <div class="history-list">
              ${record.history.map(event => `
                <div class="history-entry">
                  <span class="history-dot" aria-hidden="true"></span>
                  <div class="history-copy">
                    <strong>${escapeHtml(event.action)}</strong>
                    <p>${escapeHtml(event.detail)}${event.employee ? ` · ${escapeHtml(event.employee)}` : ""} · ${escapeHtml(formatTime(event.time))}</p>
                  </div>
                </div>
              `).join("")}
            </div>
          </section>
        </div>
        <div>
          <section class="panel detail-actions">
            <h2>Package actions</h2>
            <p>Actions are saved with your signed-in identity.</p>
            <div class="action-buttons">
              <button class="button button-outline" type="button" data-detail-action="move">Update location</button>
              <button class="button button-outline" type="button" data-detail-action="status">Change status</button>
              ${canPickUp ? `<button class="button button-primary" type="button" data-detail-action="pickup">Mark picked up</button>` : ""}
            </div>
            ${actionForm}
          </section>
        </div>
      </div>
    `;
  }

  function detailField(label, value) {
    return `<div class="detail-field"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value || "—")}</strong></div>`;
  }

  function renderMoveForm(record) {
    return `
      <form class="inline-action-form" id="move-form">
        <label>New location
          <select name="location" required>
            <option value="">Select a location</option>
            ${locations.map(location => `<option value="${escapeHtml(location)}" ${record.location === location ? "selected" : ""}>${escapeHtml(location)}</option>`).join("")}
          </select>
        </label>
        <label>Shelf, row, room, desk, or directions
          <input name="locationDetails" maxlength="180" value="${escapeHtml(record.locationDetails)}" placeholder="e.g. Shelf B, Row 3">
        </label>
        <label>Notes
          <textarea name="notes" rows="2" maxlength="500"></textarea>
        </label>
        <button class="button button-primary" type="submit">Save location</button>
      </form>`;
  }

  function renderStatusForm() {
    return `
      <form class="inline-action-form" id="status-form">
        <label>New status
          <select name="status" required>${statuses.map(status => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`).join("")}</select>
        </label>
        <label>Notes
          <textarea name="notes" rows="2" maxlength="500"></textarea>
        </label>
        <button class="button button-primary" type="submit">Save status</button>
      </form>`;
  }

  function renderPickupForm() {
    return `
      <form class="inline-action-form" id="pickup-form">
        <label>Person collecting package
          <input name="pickedUpBy" maxlength="100" required autocomplete="name" placeholder="Enter the collector's full name">
        </label>
        <label>Notes
          <textarea name="notes" rows="2" maxlength="500"></textarea>
        </label>
        <label class="confirmation-label">
          <span><input name="confirmPickup" type="checkbox" required> Confirm package handoff</span>
        </label>
        <button class="button button-primary" type="submit">Confirm pickup</button>
      </form>`;
  }

  function openPackage(packageId) {
    if (!packages.some(record => record.packageId === packageId)) {
      toast("Package not found. Check the ID and try again.", "error");
      return;
    }
    selectedPackageId = packageId;
    activeDetailForm = "";
    navigate("detail");
  }

  function readForm(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  $("#register-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!apiReady) {
      toast("The Cloudflare connection is not ready. No package data was saved.", "error");
      return;
    }
    if (!form.reportValidity()) return;
    const values = readForm(form);
    const record = {
      packageId: makePackageId(),
      carrier: values.carrier,
      trackingNumber: values.trackingNumber.trim(),
      recipientName: values.recipientName.trim(),
      recipientEmail: values.recipientEmail.trim(),
      department: values.department.trim(),
      facility: values.facility.trim(),
      dateReceived: values.dateReceived || localDateValue(),
      description: values.description.trim(),
      purchaseOrderNumber: values.purchaseOrderNumber.trim(),
      serialNumber: values.serialNumber.trim(),
      quantity: Number(values.quantity),
      notes: values.notes.trim(),
      location: values.location,
      locationDetails: values.locationDetails.trim(),
      status: "Received"
    };

    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
      const created = await apiRequest("/api/packages", {
        method: "POST",
        body: JSON.stringify(record)
      });
      form.reset();
      form.elements.quantity.value = "1";
      form.elements.facility.value = "Williamston, SC";
      form.elements.dateReceived.value = localDateValue();
      $("#signed-in-user").value = signedInEmail;
      await refreshPackages();
      openPackage(created.packageId);
      toast(`Package saved: ${created.packageId}`);
    } catch (error) {
      setMessage($("#register-status"), error.message, "error");
      toast(`Package was not saved: ${error.message}`, "error");
    } finally {
      submitButton.disabled = false;
    }
  });

  $("#dashboard-search").addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    $("#find-search").value = event.currentTarget.value;
    renderSearchResults();
    navigate("find");
  });

  $("#find-search").addEventListener("input", renderSearchResults);
  $("#find-submit").addEventListener("click", renderSearchResults);
  $("#management-search").addEventListener("input", renderPackages);
  $("#status-filter").addEventListener("change", renderPackages);

  document.addEventListener("click", event => {
    const navigationButton = event.target.closest("[data-view], [data-navigate]");
    if (navigationButton) {
      navigate(navigationButton.dataset.view || navigationButton.dataset.navigate);
      return;
    }

    const openButton = event.target.closest("[data-open-id]");
    if (openButton) {
      openPackage(openButton.dataset.openId);
      return;
    }

    const actionButton = event.target.closest("[data-detail-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.detailAction;
    const record = packages.find(item => item.packageId === selectedPackageId);
    if (!record) return;

    if (action === "move" || action === "status") {
      activeDetailForm = activeDetailForm === action ? "" : action;
      renderDetail();
      return;
    }
    if (action === "pickup") {
      activeDetailForm = activeDetailForm === "pickup" ? "" : "pickup";
      renderDetail();
    }
  });

  document.addEventListener("submit", async event => {
    if (!["move-form", "status-form", "pickup-form"].includes(event.target.id)) return;
    event.preventDefault();
    const record = packages.find(item => item.packageId === selectedPackageId);
    if (!record) return;

    const form = event.target;
    if (!form.reportValidity()) return;
    const values = readForm(form);
    const notes = values.notes.trim();
    const action = form.id === "move-form" ? "move"
      : form.id === "status-form" ? "status"
        : "pickup";
    const payload = { action, notes };

    if (form.id === "move-form") {
      const previousLocation = locationText(record);
      const nextDetails = values.locationDetails.trim();
      const nextLocation = nextDetails ? `${values.location}, ${nextDetails}` : values.location;
      if (previousLocation === nextLocation) {
        toast("Choose a different location or update the location details.", "error");
        return;
      }
      payload.location = values.location;
      payload.locationDetails = nextDetails;
    } else if (form.id === "status-form") {
      payload.status = values.status;
    } else {
      payload.pickedUpBy = values.pickedUpBy.trim();
    }

    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
      await apiRequest(`/api/packages/${encodeURIComponent(record.packageId)}/actions`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
      await refreshPackages();
      activeDetailForm = "";
      renderDetail();
      toast("Package updated and history saved.");
    } catch (error) {
      toast(`Package update failed: ${error.message}`, "error");
    } finally {
      submitButton.disabled = false;
    }
  });

  $$(".nav-item").forEach(button => {
    button.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        navigate(button.dataset.view);
      }
    });
  });

  async function initialize() {
    try {
      const identity = await apiRequest("/api/me");
      signedInEmail = identity.email;
      $("#signed-in-user").value = signedInEmail;
      await refreshPackages();
      apiReady = true;
      $("#connection-warning").hidden = true;
    } catch (error) {
      setMessage($("#connection-status"), `Cloudflare is not connected: ${error.message} Sign-in, setup, or network access may be missing.`, "error");
      $("#connection-warning").hidden = false;
    }
    $("#register-form").elements.dateReceived.value = localDateValue();
  }

  initialize();
})();
