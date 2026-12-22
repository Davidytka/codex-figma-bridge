---
name: figma-bridge
description: Read, export, import, and manage live Figma frames through the local Codex Scripter bridge. Use when working from user edits in Figma, round-tripping a frame through JSON, or placing a new editable frame on the canvas.
---

# Figma Bridge

Use the bridge commands for canvas operations. In the bridge workspace, run `node figma.mjs`. From another workspace, use `FIGMA_BRIDGE_ROOT` if set, or find the local bridge checkout in the installed plugin entries from `codex plugin list --json`. Verify that the root contains `figma.mjs`, then invoke it by absolute path. Keep generated JSON in the user's working folder. Read `README.md` in the bridge root for the full command list.

## Find the source

- Check `node figma.mjs status`. When disconnected on macOS, use `node figma.mjs connect [FIGMA_URL]`; use the user's file link when available. Resolve access errors before sending a write command.
- Use `selection` for the user's active frame, or `pages`, `page PAGE_ID` and `layers [PARENT_ID]` to locate a frame. Target the actual Figma ID. Use the title as a search aid.

## Export, edit, and import

- Read the live frame before adapting a design the user edited. Run `node figma.mjs export FILE FRAME_ID`. Omit the frame ID only when the intended frame is the sole selected layer. The resulting JSON includes original IDs as `sourceId`.
- Use the freshly exported JSON as the source for edits. For an import alongside the original, copy the JSON and adjust the root name and coordinates using the current layer bounds.
- Import with `node figma.mjs layout FILE --with-id`. The bridge appends the newly assigned ID to the name as `[ID 3:357]`. Use `rename ID NAME` with that suffix when naming an existing frame.
- Check the returned node ID, name and dimensions, and report a link when the Figma file URL is known. For a requested round trip, export the imported frame again and compare the hierarchy and values while allowing new IDs and intentional root name and position changes.
- Keep the original frame for copy requests. If a command times out after the plugin claimed it, inspect the page for the result before attempting the import again.
