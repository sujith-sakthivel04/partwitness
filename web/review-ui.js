// Presentation for the reviewer desk. review-view.js rebuilds the desk with createElement on every render; this file watches
// it and decorates what appears: the header's observation status, optical filters and a circular loupe on the evidence crop,
// magnetic Safety Orange approve buttons, and a Copy and Export action on an issued receipt. It never changes what is
// approved, saved or loaded, and it never logs or sends the label text. Copy and export only use what the receipt already shows.
import { pulse } from "./kinetic-ui.js";

const desk = document.getElementById("desk");
const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const fine = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)");
if (desk) {
  const pillText = document.getElementById("engine-pill-text");
  const dot = document.getElementById("engine-dot");
  const MODES = { original: "", contrast: "contrast(175%) grayscale(100%) brightness(105%)", invert: "invert(92%) hue-rotate(180deg) contrast(130%)" };
  let mode = "original";

  const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const sha256 = async text => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

  function receiptFields(receipt) {
    const fields = {};
    for (const group of receipt.querySelectorAll("dl > div")) {
      const name = group.querySelector("dt")?.textContent?.trim();
      const value = group.querySelector("dd")?.textContent?.trim();
      if (name && value) fields[name] = value;
    }
    return { status: receipt.querySelector(".receipt-status")?.textContent?.trim() ?? "", fields };
  }

  function addReceiptActions(receipt) {
    if (receipt.querySelector(".receipt-actions")) return;
    const { status, fields } = receiptFields(receipt);
    if (receipt.dataset.state !== "approved") return;
    const hashLine = document.createElement("p");
    hashLine.className = "receipt-hash";
    hashLine.textContent = "SHA-256 of the fields above: computing";
    const actions = document.createElement("div");
    actions.className = "receipt-actions";
    const note = document.createElement("span");
    note.className = "sr-only";
    note.setAttribute("role", "status");
    const body = { status, fields };
    let digest = "";
    sha256(JSON.stringify(body)).then(value => { digest = value; hashLine.textContent = `SHA-256 of the fields above: ${value.slice(0, 16)}`; }, () => { hashLine.textContent = "SHA-256 is unavailable in this browser."; });
    const make = (label, onClick) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-secondary";
      button.textContent = label;
      button.addEventListener("click", onClick);
      return button;
    };
    const record = () => ({ ...body, sha256: digest, exportedAt: new Date().toISOString() });
    actions.append(
      make("Copy receipt", async () => {
        const lines = [`Verification receipt: ${status}`, ...Object.entries(fields).map(([name, value]) => `${name}: ${value}`), `SHA-256: ${digest}`];
        try { await navigator.clipboard.writeText(lines.join("\n")); note.textContent = "Receipt copied."; } catch { note.textContent = "Clipboard is unavailable."; }
      }),
      make("Export JSON", () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(record(), null, 2)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "partwitness-receipt.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        note.textContent = "Receipt exported.";
      }),
      note,
    );
    receipt.append(hashLine, actions);
  }

  // Which blocks changed since the last render: the desk is rebuilt every time, so a block is compared by its text, keyed by its
  // place. A changed block pulses; the first time one is seen it does not.
  const seen = new Map();
  function watchChanges() {
    desk.querySelectorAll(".card:not([hidden])").forEach((card, index) => {
      for (const [name, selector] of [["read", ".observed .fields"], ["match", ".proposals"], ["receipt", ".decision-receipt"]]) {
        const node = card.querySelector(selector);
        if (!node) continue;
        const key = `${index}:${name}`;
        const text = node.textContent.replace(/SHA-256 of the fields above:.*$/s, "");
        if (seen.has(key) && seen.get(key) !== text) pulse(name === "read" ? node.closest(".observed") : node);
        seen.set(key, text);
      }
    });
  }

  function decorate() {
    for (const block of desk.querySelectorAll(".card .observed, .card .proposals")) block.classList.add("spot", "tilt");
    for (const stamp of desk.querySelectorAll("button.stamp")) stamp.classList.add("btn-primary");
    for (const crop of desk.querySelectorAll(".crop")) {
      const image = crop.querySelector("img:not(.loupe img)");
      if (!image) continue;
      crop.dataset.light = mode;
      crop.style.setProperty("--enh", MODES[mode] || "none");
      if (!crop.querySelector(".crop-tools")) {
        const tools = document.createElement("div");
        tools.className = "crop-tools";
        const seg = document.createElement("div");
        seg.className = "seg";
        seg.setAttribute("role", "group");
        seg.setAttribute("aria-label", "Lighting mode");
        for (const [key, label] of [["original", "Natural"], ["contrast", "High-Contrast"], ["invert", "Invert"]]) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          button.dataset.light = key;
          button.setAttribute("aria-pressed", String(key === mode));
          button.addEventListener("click", () => { mode = key; apply(); });
          seg.append(button);
        }
        tools.append(seg);
        crop.append(tools);
      }
    }
    for (const receipt of desk.querySelectorAll(".decision-receipt")) {
      const approved = /^approved/i.test(receipt.querySelector(".receipt-status")?.textContent?.trim() ?? "");
      receipt.dataset.state = approved ? "approved" : "awaiting";
      addReceiptActions(receipt);
    }
    watchChanges();
    const open = desk.querySelector(".card:not([hidden])");
    const issued = open?.querySelector(".decision-receipt[data-state='approved']");
    let text = "AWAITING CAPTURE";
    if (issued) text = "RECEIPT ISSUED";
    else if (open) text = "OBSERVATION LOADED";
    else if (desk.classList.contains("has-rows")) text = "SELECT AN OBSERVATION";
    if (pillText && pillText.textContent !== text) pillText.textContent = text;
    dot?.classList.toggle("is-ready", Boolean(open));
  }

  function apply() {
    for (const crop of desk.querySelectorAll(".crop")) {
      crop.dataset.light = mode;
      crop.style.setProperty("--enh", MODES[mode] || "none");
      for (const button of crop.querySelectorAll("[data-light]")) button.setAttribute("aria-pressed", String(button.dataset.light === mode));
    }
  }

  // Decorating adds nodes inside the desk, so stop watching while it runs.
  const observer = new MutationObserver(() => {
    observer.disconnect();
    try { decorate(); } finally { observer.observe(desk, { childList: true, subtree: true, characterData: true }); }
  });
  observer.observe(desk, { childList: true, subtree: true, characterData: true });
  decorate();

  // ---- the loupe: 170 px at 2.4x over the evidence crop --------------------------------------------------------------------
  const ZOOM = 2.4, SIZE = 170;
  function loupeFor(crop, image) {
    let loupe = crop.querySelector(".loupe");
    if (!loupe) {
      loupe = document.createElement("div");
      loupe.className = "loupe";
      loupe.setAttribute("aria-hidden", "true");
      loupe.append(document.createElement("img"));
      crop.append(loupe);
    }
    const inner = loupe.querySelector("img");
    if (inner.src !== image.src) inner.src = image.src;
    return { loupe, inner };
  }
  desk.addEventListener("pointermove", event => {
    if (event.pointerType === "touch" || !fine?.matches || reduced?.matches) return;
    const image = event.target.closest?.(".crop img");
    if (!image || image.closest(".loupe")) return;
    const crop = image.closest(".crop");
    const { loupe, inner } = loupeFor(crop, image);
    const rect = image.getBoundingClientRect();
    const host = crop.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    loupe.style.transform = `translate3d(${event.clientX - host.left - SIZE / 2}px, ${event.clientY - host.top - SIZE / 2}px, 0)`;
    inner.style.width = `${rect.width * ZOOM}px`;
    inner.style.transform = `translate3d(${SIZE / 2 - x * ZOOM}px, ${SIZE / 2 - y * ZOOM}px, 0)`;
    inner.style.filter = MODES[mode] || "none";
    loupe.classList.add("is-on");
  });
  desk.addEventListener("pointerout", event => {
    if (event.target.closest?.(".crop img")) desk.querySelectorAll(".loupe.is-on").forEach(node => node.classList.remove("is-on"));
  });
}
