// Paste the output of node figma.mjs bootstrap into Scripter.
const bridgeURL = "BRIDGE_URL";
const bridgeKey = "SCRIPTER_KEY";
const session = Math.random().toString(36).slice(2);
let page = figma.currentPage;

const sceneFields = ["opacity", "visible", "locked", "blendMode", "isMask", "maskType"];
const geometryFields = [
  "strokes", "strokeWeight", "strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight",
  "strokeAlign", "strokeJoin", "dashPattern", "effects", "cornerRadius", "cornerSmoothing",
  "topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius",
];
const textFields = [
  "textAlignHorizontal", "textAlignVertical", "paragraphIndent", "paragraphSpacing",
  "textTruncation", "maxLines",
];
const rangeFields = ["fontName", "fontSize", "letterSpacing", "lineHeight", "textDecoration", "textCase", "fills"];
const defaults = {
  opacity: 1, visible: true, locked: false, blendMode: "PASS_THROUGH", isMask: false, maskType: "ALPHA",
  strokeWeight: 1, strokeTopWeight: 1, strokeRightWeight: 1, strokeBottomWeight: 1, strokeLeftWeight: 1,
  strokeJoin: "MITER", cornerRadius: 0, cornerSmoothing: 0,
  topLeftRadius: 0, topRightRadius: 0, bottomLeftRadius: 0, bottomRightRadius: 0,
  textAlignHorizontal: "LEFT", textAlignVertical: "TOP", paragraphIndent: 0, paragraphSpacing: 0,
  textTruncation: "DISABLED", maxLines: null, textDecoration: "NONE", textCase: "ORIGINAL",
};
const supportedPaints = new Set([
  "SOLID", "IMAGE", "GRADIENT_LINEAR", "GRADIENT_RADIAL", "GRADIENT_ANGULAR", "GRADIENT_DIAMOND",
]);

function pick(source, keys, omit = {}) {
  const result = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && typeof value !== "symbol" && value !== omit[key]) result[key] = value;
  }
  return result;
}

function applyProperties(target, source, fields) {
  for (const field of fields) {
    if (source?.[field] !== undefined && field in target) target[field] = source[field];
  }
}

function resolvedValue(key, value) {
  return key === "boundVariables" ? undefined : value;
}

function withoutBindings(value) {
  return JSON.parse(JSON.stringify(value, resolvedValue));
}

async function exportPaints(paints, node, state) {
  const copies = [];
  for (const source of paints) {
    if (!supportedPaints.has(source.type)) {
      state.notes.add(`${node.name} (${node.id}): skipped ${source.type} paint.`);
      continue;
    }
    if (source.type === "IMAGE" && source.imageHash && !state.images.has(source.imageHash)) {
      const image = figma.getImageByHash(source.imageHash);
      if (!image) throw new Error(`Image data unavailable for ${node.name} (${node.id}).`);
      state.images.set(source.imageHash, figma.base64Encode(await image.getBytesAsync()));
    }
    copies.push(withoutBindings(source));
  }
  return copies;
}

function importPaints(paints, resources) {
  return paints.map(source => {
    if (source.type !== "IMAGE" || !source.imageHash) return source;
    const hash = source.imageHash;
    if (!resources.imageHashes.has(hash)) {
    const data = Object.prototype.hasOwnProperty.call(resources.images, hash) ? resources.images[hash] : undefined;
      const image = data ? figma.createImage(figma.base64Decode(data)) : figma.getImageByHash(hash);
      if (!image) throw new Error(`Missing image data for ${hash}.`);
      resources.imageHashes.set(hash, image.hash);
    }
    return { ...source, imageHash: resources.imageHashes.get(hash) };
  });
}

async function exportText(node, spec, state) {
  const segments = node.characters ? node.getStyledTextSegments(rangeFields) : [];
  const first = segments[0] || node;
  spec.text = node.characters;
  spec.font = first.fontName.family;
  spec.style = first.fontName.style;
  spec.size = first.fontSize;
  spec.textAutoResize = node.textAutoResize;
  const properties = pick(node, textFields, defaults);
  if (segments.length > 1) {
    spec.textRuns = [];
    for (const { start, end, ...segment } of segments) {
      const run = { start, end, ...pick(segment, rangeFields) };
      if (run.fills) run.fills = await exportPaints(run.fills, node, state);
      spec.textRuns.push(run);
    }
  } else {
    Object.assign(properties, pick(first, rangeFields.slice(2, -1), defaults));
    if (properties.letterSpacing?.unit === "PERCENT" && properties.letterSpacing.value === 0) delete properties.letterSpacing;
    if (properties.lineHeight?.unit === "AUTO") delete properties.lineHeight;
  }
  if (Object.keys(properties).length) spec.textProperties = properties;
}

async function exportLayer(node, state) {
  const types = {
    FRAME: "frame", GROUP: "frame", COMPONENT: "frame", COMPONENT_SET: "frame", INSTANCE: "frame",
    RECTANGLE: "rect", ELLIPSE: "ellipse", TEXT: "text",
  };
  const type = types[node.type] || "svg";
  const spec = {
    type,
    sourceId: node.id,
    name: node.name,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
  };
  const [[a, b], [c, d]] = node.relativeTransform;
  if (a !== 1 || b !== 0 || c !== 0 || d !== 1) spec.transform = node.relativeTransform;
  const properties = pick(node, sceneFields, defaults);
  if (Object.keys(properties).length) spec.properties = properties;
  if ((type === "frame" && node.type !== "FRAME") || type === "svg") spec.sourceType = node.type;
  if (type === "svg") {
    state.notes.add(`${node.name} (${node.id}): exported ${node.type} as SVG.`);
    spec.svg = await node.exportAsync({ format: "SVG_STRING" });
    return spec;
  }
  const { strokes, effects, dashPattern, ...shape } = pick(node, geometryFields, defaults);
  if (typeof node.cornerRadius === "number") {
    for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"]) {
      delete shape[corner];
    }
  }
  if (typeof node.strokeWeight === "number") {
    for (const side of ["strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight"]) {
      delete shape[side];
    }
  }
  if (strokes?.length) {
    spec.strokes = await exportPaints(strokes, node, state);
    if (dashPattern?.length) shape.dashPattern = dashPattern;
  } else {
    delete shape.strokeAlign;
    delete shape.strokeWeight;
    delete shape.strokeJoin;
  }
  if (effects?.length) shape.effects = withoutBindings(effects);
  Object.assign(properties, shape);
  if (Object.keys(properties).length) spec.properties = properties;
  if (Array.isArray(node.fills)) spec.fills = await exportPaints(node.fills, node, state);
  if (type === "text") await exportText(node, spec, state);
  if (type === "ellipse") spec.arcData = node.arcData;
  if (type === "frame") {
    spec.clip = node.clipsContent ?? false;
    if (node.type !== "FRAME") state.notes.add(`${node.name} (${node.id}): saved ${node.type} as a frame.`);
    if (node.layoutMode && node.layoutMode !== "NONE") {
      spec.sourceLayout = pick(node, [
        "layoutMode", "layoutWrap", "itemSpacing", "counterAxisSpacing",
        "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
        "primaryAxisAlignItems", "counterAxisAlignItems", "primaryAxisSizingMode", "counterAxisSizingMode",
      ]);
      state.notes.add(`${node.name} (${node.id}): Auto Layout imports as fixed-position layers.`);
    }
    spec.children = [];
    for (const child of node.children) spec.children.push(await exportLayer(child, state));
  }
  return spec;
}

async function exportFrame(id) {
  if (!id && page.selection.length !== 1) throw new Error("Выберите один фрейм или передайте его ID.");
  const node = id ? await getLayer(id) : page.selection[0];
  if (node.type !== "FRAME") throw new Error("Для экспорта выберите слой типа Frame.");
  const state = { images: new Map(), notes: new Set() };
  const layout = await exportLayer(node, state);
  assertPage();
  layout.sourcePageId = page.id;
  if (state.images.size) layout.images = Object.fromEntries(state.images);
  if (state.notes.size) layout.exportNotes = [...state.notes];
  return layout;
}

async function bridgeCall(route, data) {
  const body = JSON.stringify({ session, ...data });
  if (route === "/result" && data.ok && body.length >= 5 * 1024 * 1024) {
    const bytes = encodeURIComponent(body).replace(/%[0-9a-f]{2}/gi, "x").length;
    if (bytes > 16 * 1024 * 1024) {
      return bridgeCall(route, { id: data.id, ok: false, error: "Frame export exceeds the bridge's 16 MiB limit." });
    }
  }
  const response = await fetch(bridgeURL + route, {
    method: "POST",
    headers: {
      authorization: "Bearer " + bridgeKey,
      "content-type": "application/json",
    },
    body,
  });
  if (route === "/result" && response.status === 409) return {};
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function assertPage() {
  if (figma.currentPage.id !== page.id) {
    throw new Error("Активная страница изменилась. Выберите страницу командой page.");
  }
}

function paint(hex) {
  if (typeof hex !== "string" || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
    throw new Error("Цвет должен иметь формат #RRGGBB или #RRGGBBAA.");
  }
  const channel = (offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return {
    type: "SOLID",
    color: { r: channel(1), g: channel(3), b: channel(5) },
    opacity: hex.length === 9 ? channel(7) : 1,
  };
}

function dimension(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new Error("Неверный размер: " + name);
  return value;
}

function coordinate(value) {
  if (!Number.isFinite(value)) throw new Error("Координата должна быть числом.");
  return value;
}

async function importText(node, spec, resources) {
  if (typeof spec.text !== "string") throw new Error("Текстовый слой требует поле text.");
  const font = { family: spec.font || "Inter", style: spec.style || "Regular" };
  for (const name of [font, ...(spec.textRuns ?? []).map(run => run.fontName).filter(Boolean)]) {
    const key = JSON.stringify(name);
    if (!resources.fonts.has(key)) {
      await figma.loadFontAsync(name);
      resources.fonts.add(key);
    }
  }
  assertPage();
  node.fontName = font;
  node.fontSize = dimension(spec.size ?? 16, "size");
  node.characters = spec.text;
  applyProperties(node, spec.textProperties, [...textFields, ...rangeFields.slice(2, -1)]);
  const mode = spec.textAutoResize || (spec.width === undefined ? "WIDTH_AND_HEIGHT" : "HEIGHT");
  if (spec.width !== undefined && mode !== "WIDTH_AND_HEIGHT") {
    node.resize(dimension(spec.width, "width"), dimension(spec.height ?? node.height, "height"));
  }
  node.textAutoResize = mode;
}

function importTextRuns(node, runs, resources) {
  for (const run of runs ?? []) {
    const start = run.start;
    const end = Math.min(run.end, node.characters.length);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0) throw new Error("Неверный диапазон текста.");
    if (end <= start) continue;
    for (const field of rangeFields) {
      if (run[field] === undefined) continue;
      const setter = `setRange${field[0].toUpperCase()}${field.slice(1)}`;
      const value = field === "fills" ? importPaints(run.fills, resources) : run[field];
      node[setter](start, end, value);
    }
  }
}

async function makeLayer(spec, parent, resources) {
  assertPage();
  let node;
  switch (spec.type) {
    case "frame":
      node = figma.createFrame();
      break;
    case "rect":
      node = figma.createRectangle();
      break;
    case "ellipse":
      node = figma.createEllipse();
      break;
    case "text":
      node = figma.createText();
      break;
    case "svg":
      node = figma.createNodeFromSvg(spec.svg);
      break;
    default:
      throw new Error("Неизвестный тип слоя: " + spec.type);
  }
  try {
    if (parent) parent.appendChild(node);
    if (spec.name !== undefined) node.name = spec.name;
    if (spec.type === "text") {
      await importText(node, spec, resources);
    } else if (spec.type !== "svg") {
      node.resize(dimension(spec.width, "width"), dimension(spec.height, "height"));
      if (spec.radius !== undefined) node.cornerRadius = Math.max(0, coordinate(spec.radius));
      if (spec.arcData !== undefined && spec.type === "ellipse") node.arcData = spec.arcData;
      if (spec.type === "frame") {
        node.clipsContent = spec.clip === true;
        if (spec.children !== undefined && !Array.isArray(spec.children)) {
          throw new Error("Поле children должно содержать массив слоёв.");
        }
        for (const child of spec.children || []) await makeLayer(child, node, resources);
      }
    }
    if (spec.type !== "svg") {
      applyProperties(node, spec.properties, geometryFields.filter(field => field !== "strokes"));
      if (spec.strokes !== undefined) node.strokes = importPaints(spec.strokes, resources);
      if (spec.fills !== undefined) node.fills = importPaints(spec.fills, resources);
      else if (spec.fill !== undefined) node.fills = spec.fill === null ? [] : [paint(spec.fill)];
      if (spec.type === "text") importTextRuns(node, spec.textRuns, resources);
    }
    const x = coordinate(spec.x ?? 0);
    const y = coordinate(spec.y ?? 0);
    if (spec.transform && spec.type !== "svg") {
      const [[a, b], [c, d]] = spec.transform;
      node.relativeTransform = [[a, b, x], [c, d, y]];
    } else {
      node.x = x;
      node.y = y;
    }
    applyProperties(node, spec.properties, sceneFields);
    return node;
  } catch (error) {
    node.remove();
    throw error;
  }
}

function describe(node) {
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    childCount: "children" in node ? node.children.length : 0,
  };
}

async function getLayer(id) {
  const node = await figma.getNodeByIdAsync(id);
  let ancestor = node?.parent;
  while (ancestor && ancestor.type !== "PAGE") ancestor = ancestor.parent;
  assertPage();
  if (!node || ancestor?.id !== page.id) {
    throw new Error("Слой не найден на подключённой странице: " + id);
  }
  return node;
}

async function execute(task) {
  const payload = task.payload;
  if (task.action === "pages") {
    return {
      currentPageId: figma.currentPage.id,
      bridgePageId: page.id,
      pages: figma.root.children.map(({ id, name }) => ({ id, name })),
    };
  }
  if (task.action === "page") {
    const target = figma.root.children.find(child => child.id === payload.id);
    if (!target) throw new Error("Страница не найдена: " + payload.id);
    if (figma.currentPage.id !== target.id) await figma.setCurrentPageAsync(target);
    page = target;
    return { id: page.id, name: page.name };
  }

  assertPage();
  if (task.action === "selection") {
    return { page: page.name, nodes: page.selection.map(describe) };
  }
  if (task.action === "export") return exportFrame(payload?.id);
  if (task.action === "layers") {
    const parent = payload?.id ? await getLayer(payload.id) : page;
    return { page: page.name, parentId: parent.id, nodes: ("children" in parent ? parent.children : []).map(describe) };
  }
  if (task.action === "select" || task.action === "focus" || task.action === "rename") {
    const target = await getLayer(payload.id);
    if (task.action === "rename") {
      if (typeof payload.name !== "string" || !payload.name.trim()) throw new Error("Укажите имя слоя.");
      if (target.name !== payload.name) {
        target.name = payload.name;
        figma.commitUndo();
      }
    } else {
      page.selection = [target];
      if (task.action === "focus") figma.viewport.scrollAndZoomIntoView([target]);
    }
    return { page: page.name, node: describe(target) };
  }

  const center = figma.viewport.center;
  let node;
  try {
    switch (task.action) {
      case "layout":
        if (payload?.type !== "frame") throw new Error("Корневой слой макета должен быть frame.");
        node = await makeLayer(payload, null, {
          fonts: new Set(),
          images: payload.images ?? {},
          imageHashes: new Map(),
        });
        break;
      case "svg":
        node = figma.createNodeFromSvg(payload.data);
        node.name = payload.name;
        break;
      case "image": {
        const image = figma.createImage(figma.base64Decode(payload.data));
        const size = await image.getSizeAsync();
        assertPage();
        node = figma.createRectangle();
        node.resize(size.width, size.height);
        node.fills = [{ type: "IMAGE", scaleMode: "FIT", imageHash: image.hash }];
        node.name = payload.name;
        break;
      }
      default:
        throw new Error("Неизвестная команда: " + task.action);
    }
    assertPage();
    node.x = coordinate(payload.x ?? Math.round(center.x - node.width / 2));
    node.y = coordinate(payload.y ?? Math.round(center.y - node.height / 2));
    if (task.action === "layout" && payload.nameWithId === true) {
      node.name = `${node.name.replace(/ \[ID \d+:\d+\]$/, "")} [ID ${node.id}]`;
    }
    page.selection = [node];
    figma.commitUndo();
    return { page: page.name, node: describe(node) };
  } catch (error) {
    if (node) node.remove();
    throw error;
  }
}

async function runBridge({
  wait = Timer,
  connected = () => print("Codex подключён. Страница: " + page.name),
  client,
} = {}) {
  const poll = () => bridgeCall("/poll", { page: page.name, pageId: page.id, client });
  let next = await poll();
  connected();
  while (true) {
    if (next.task) {
      const id = next.task.id;
      let result;
      try {
        result = { id, ok: true, result: await execute(next.task) };
      } catch (error) {
        result = { id, ok: false, error: String(error.message || error) };
      }
      await bridgeCall("/result", result);
      if (result.ok && next.task.action === "page") connected();
    }
    await wait(750);
    next = await poll();
  }
}

await runBridge();
