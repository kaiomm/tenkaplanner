// TenkaPlanner: Start-up.
// Plain script, loaded in order by index.html; all files share one global scope.

render();
setView(state.view);
gameJson("chars").then(c => { GAME_CHARS = c; render(); }).catch(err => console.warn("Character names failed:", err))
  .finally(fillMissingFullNames);   // tkfmdata only for what the game names don't cover
// fetch the other game data once the page is idle, so the saved offline copy follows each new dump
(window.requestIdleCallback || setTimeout)(() => ["events", "items", "meta"].forEach(n => fetch(`data/${n}.json`).catch(() => {})));
