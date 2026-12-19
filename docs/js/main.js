// TenkaPlanner: Start-up.
// Plain script, loaded in order by index.html; all files share one global scope.

render();
setView(state.view);
gameJson("chars").then(c => { GAME_CHARS = c; render(); }).catch(err => console.warn("Character names failed:", err))
  .finally(fillMissingCodes);   // page codes newer than codes.js; after the game names, to know which full names are missing
// fetch the other game data once the page is idle, so the saved offline copy follows each new dump
(window.requestIdleCallback || setTimeout)(() => ["events", "items", "meta"].forEach(n => fetch(`data/${n}.json`).catch(() => {})));
