const HINT_KEY = "partwitness-member-hint";

// The last membership this browser saw for a uid. It only lets a signed-in reload save while
// offline; the server's member doc stays the authority. Blocked storage never breaks the page.
export const hints = {
  read(uid, storage = globalThis.localStorage) {
    try {
      const saved = JSON.parse(storage.getItem(HINT_KEY));
      return saved?.uid === uid ? saved.member : undefined;
    } catch { return undefined; }
  },
  write(uid, member, storage = globalThis.localStorage) {
    try { storage.setItem(HINT_KEY, JSON.stringify({ uid, member })); } catch { /* storage blocked */ }
  },
};

