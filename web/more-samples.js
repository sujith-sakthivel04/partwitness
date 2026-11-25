// Six extra sample labels for the capture page's "More samples" select, taken from the 20 measurement fixtures
// (tools/make_fixtures.py). All values are fictional. `url` is resolved like specimens.js does it, so it works in a
// built app and under plain Node. Ids are the fixture file names without the extension.
const at = file => new URL(`./test/fixtures/measure/${file}`, import.meta.url).href;

export const MORE_SAMPLES = Object.freeze([
  { id: "clear-03-cam-a", label: "Clear: KINETIX CAM-7741-LNS", url: at("clear-03-cam-a.png") },
  { id: "pair-03-5s", label: "Look-alike 5 and S", url: at("pair-03-5s.png") },
  { id: "pair-07-0o", label: "Look-alike 0 and O", url: at("pair-07-0o.png") },
  { id: "degraded-02-rotated", label: "Tilted label", url: at("degraded-02-rotated.png") },
  { id: "degraded-03-scratched", label: "Scratched label", url: at("degraded-03-scratched.png") },
  { id: "unknown-01", label: "Part not in the catalog", url: at("unknown-01.png") },
].map(Object.freeze));
