const editor = document.getElementById("iframe0") as HTMLIFrameElement
const editorOrigin = new URL(editor.src).origin

// Relay editor RPCs only between the local editor and the Figma host.
window.addEventListener("message", ev => {
  if (/^https:\/\/(?:[a-z0-9-]+\.)?figma\.com$/i.test(ev.origin)) {
    if (ev.data && ev.data.pluginMessage) {
      editor.contentWindow?.postMessage(ev.data.pluginMessage, editorOrigin)
    }
  } else if (ev.source === editor.contentWindow && ev.origin === editorOrigin) {
    parent.postMessage({ pluginMessage: ev.data }, "*")
  }
})
