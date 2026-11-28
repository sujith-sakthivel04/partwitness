const states = {
  checking: { text: "Checking…", canPrepare: false, available: false },
  unavailable: { text: "Unavailable", canPrepare: false, available: false, manual: true },
  downloadable: { text: "Downloadable", canPrepare: true, available: false },
  downloading: { text: "Downloading", canPrepare: true, available: false },
  available: { text: "Available", canPrepare: true, available: true },
  offline: { text: "offline: can't download", canPrepare: false, available: false, manual: true },
};

export function modelReadiness(status, { online = true, progress } = {}) {
  const key = status === "downloadable" && !online ? "offline" : status;
  const known = Object.hasOwn(states, key);
  const state = known ? states[key] : states.unavailable;
  if (key === "downloading" && Number.isFinite(progress)) {
    const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
    return { ...state, text: `Downloading ${percent}%`, name: key };
  }
  // `name` is the state's key, so the page can explain it ("unavailable" and "offline" both have canPrepare false, for different reasons).
  return { ...state, name: known ? key : "unavailable" };
}
