import assert from "node:assert/strict";

const listeners = {};
const queries = [];
const badgeTexts = [];
const badgeColors = [];
const removals = [];
const event = (name) => ({
  addListener(listener) {
    assert.equal(listeners[name], undefined, `${name} registers once`);
    listeners[name] = listener;
  },
});

// Keep query callbacks pending to exercise the worker's asynchronous API boundary.
globalThis.chrome = {
  tabs: {
    query(options, callback) {
      assert.deepEqual(options, {}, "query includes all windows");
      queries.push(callback);
    },
    remove(ids) { removals.push(ids); },
    onUpdated: event("updated"),
    onRemoved: event("removed"),
    onCreated: event("created"),
  },
  action: {
    setBadgeText(details) { badgeTexts.push(details); },
    setBadgeBackgroundColor(details) { badgeColors.push(details); },
    onClicked: event("clicked"),
  },
};

try {
  await import("./background.mjs");
  assert.deepEqual(Object.keys(listeners).sort(), ["clicked", "created", "removed", "updated"]);
  assert.equal(queries.length, 1, "startup requests a badge refresh");
  assert.deepEqual(badgeTexts, [], "badge waits for query results");

  const searchTabs = [
    { id: 5, url: "https://www.google.com/search?q=worker" },
    { id: 17, url: "https://duckduckgo.com/?q=tests" },
  ];
  const otherTabs = [
    { id: 9, url: "https://example.com/" },
    { id: 23 },
    { id: 31, url: "https://google.evil.com/search?q=keep" },
  ];
  queries.shift()([...searchTabs, ...otherTabs]);
  assert.deepEqual(badgeTexts, [{ text: "2" }], "badge counts only search tabs");
  assert.equal(badgeColors.length, 1, "refresh sets badge background");

  listeners.clicked();
  assert.deepEqual(removals, [], "cleanup waits for query results");
  queries.shift()([...otherTabs, ...searchTabs]);
  assert.deepEqual(removals, [[5, 17]], "cleanup passes only matching tab IDs");
  listeners.clicked();
  queries.shift()(otherTabs);
  listeners.clicked();
  queries.shift()([]);
  assert.deepEqual(removals, [[5, 17]], "no remove call for zero search tabs");

  listeners.updated(5, { title: "New title" });
  listeners.updated(5, { status: "loading" });
  assert.equal(queries.length, 0, "irrelevant updates do not query tabs");

  const refreshEvents = [
    () => listeners.updated(5, { url: "https://example.com/" }),
    () => listeners.updated(5, { status: "complete" }),
    () => listeners.updated(5, { url: "https://example.com/", status: "complete" }),
    () => listeners.created({ id: 5 }),
    () => listeners.removed(5, { isWindowClosing: false }),
  ];
  for (const refresh of refreshEvents) {
    refresh();
    assert.equal(queries.length, 1, "event requests exactly one refresh");
    queries.shift()([]);
    assert.deepEqual(badgeTexts.at(-1), { text: "" }, "empty results clear stale badge");
  }
  assert.equal(badgeTexts.length, 6);
  assert.equal(badgeColors.length, 6);
  assert.deepEqual(removals, [[5, 17]], "badge events never close tabs");
  console.log("validated worker startup, cleanup, badge clearing and five refresh events");
} finally {
  delete globalThis.chrome;
}
