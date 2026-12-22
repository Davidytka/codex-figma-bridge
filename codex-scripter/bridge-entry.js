// This entry runs in the same scope as the local bridge runner.
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
let editorOpen = false;
let state = { type: "status", state: "waiting", text: "Подключаю локальный мост…" };

function display(nextState, text, pageName) {
  state = { type: "status", state: nextState, text, page: pageName };
  if (!editorOpen) figma.ui.postMessage(state);
}

function showEditor() {
  editorOpen = true;
  try {
    openEditor();
  } catch (error) {
    editorOpen = false;
    figma.notify("Codex Scripter: " + String(error.message || error), { error: true });
    showPanel();
  }
}

function showPanel() {
  figma.showUI(BRIDGE_PANEL, { width: 310, height: 142, themeColors: true });
  figma.ui.onmessage = (message) => {
    if (message?.type === "panel-ready") figma.ui.postMessage(state);
    if (message?.type === "open-editor") showEditor();
  };
}

async function connect() {
  while (true) {
    try {
      await runBridge({
        wait,
        connected: () => display("ready", "Мост подключён", page.name),
        client: "codex-scripter",
      });
    } catch (error) {
      display("waiting", "Жду локальный мост", String(error.message || error));
      await wait(1500);
    }
  }
}

if (figma.command === "loadScript") {
  showEditor();
} else {
  showPanel();
}
await connect();
