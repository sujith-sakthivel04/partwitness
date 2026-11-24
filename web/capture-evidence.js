// View-only magnifier. Geometry comes exclusively from the existing OCR overlay.
// No coordinates are assumed for user images, and no workflow state is changed.
const tokens = document.getElementById("tokens");
const preview = document.getElementById("preview");
const detail = document.getElementById("capture-detail");
const source = document.getElementById("capture-detail-source");
const label = document.getElementById("capture-detail-label");
const strips = document.getElementById("strips");
let selected = null;

function selectToken(token) {
  if (!token || token.parentElement !== tokens || preview.hidden) return;
  selected = token;
  const index = [...tokens.children].indexOf(token);
  const strip = [...strips.children].find(node => node.getAttribute("data-index") === String(index));
  for (const node of tokens.children) node.setAttribute("aria-pressed", String(node === token));
  for (const node of strips.children) node.toggleAttribute("data-selected", node === strip);
  source.src = preview.currentSrc || preview.src;
  label.textContent = token.textContent;
  detail.hidden = false;
  const frame = document.getElementById("capture-detail-image");
  frame.classList.toggle("is-full", !strip);
  if (!strip) {
    // Missing bounds: keep the entire original visible, with the selected text.
    source.style.width = "100%";
    source.style.left = "0";
    source.style.top = "0";
    source.style.position = "relative";
    return;
  }
  const left = parseFloat(strip.style.left);
  const top = parseFloat(strip.style.top);
  const width = parseFloat(strip.style.width);
  const height = parseFloat(strip.style.height);
  const heightFit = frame.clientHeight * 0.8 /
    (frame.clientWidth * preview.naturalHeight / preview.naturalWidth * Math.max(height, 1) / 100);
  const scale = Math.min(12, 80 / Math.max(width, 1), heightFit);
  const imageWidth = frame.clientWidth * scale;
  const imageHeight = imageWidth * preview.naturalHeight / preview.naturalWidth;
  source.style.position = "absolute";
  source.style.width = `${imageWidth}px`;
  source.style.left = `${frame.clientWidth / 2 - (left + width / 2) / 100 * imageWidth}px`;
  source.style.top = `${frame.clientHeight / 2 - (top + height / 2) / 100 * imageHeight}px`;
}

tokens.addEventListener("click", event => selectToken(event.target.closest("li")));
tokens.addEventListener("focusin", event => selectToken(event.target.closest("li")));
tokens.addEventListener("keydown", event => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  selectToken(event.target.closest("li"));
});
new MutationObserver(() => {
  for (const token of tokens.children) {
    token.setAttribute("role", "button");
    token.setAttribute("aria-pressed", "false");
  }
  selected = null;
  detail.hidden = true;
}).observe(tokens, { childList: true });
preview.addEventListener("load", () => { selected = null; detail.hidden = true; });
window.addEventListener("resize", () => { if (selected?.isConnected) selectToken(selected); });
