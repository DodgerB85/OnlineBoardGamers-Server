/** Framework-free SVG composition. All image URLs point to separate WebP art. */
const NS = 'http://www.w3.org/2000/svg';
let sequence = 0;
const node = (tag, attrs = {}, children = []) => {
  const result = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined) result.setAttribute(key, value);
  }
  result.append(...children);
  return result;
};
const text = (x, y, value, size, color, extra = {}) => {
  const result = node('text', {x, y, 'font-size': size, fill: color, 'text-anchor': 'middle', ...extra});
  result.textContent = value ?? '';
  return result;
};

export async function createComposer(catalogURL = new URL('./catalog.json', import.meta.url)) {
  catalogURL = new URL(catalogURL, document.baseURI);
  const response = await fetch(catalogURL);
  if (!response.ok) throw new Error(`Cannot load catalog: ${response.status}`);
  const catalog = await response.json();
  const url = relative => new URL(relative, catalogURL).href;
  const spriteResponse = await fetch(url('components/symbols.svg'));
  if (!spriteResponse.ok) throw new Error('Cannot load component symbols');
  const sprite = new DOMParser().parseFromString(await spriteResponse.text(), 'image/svg+xml');
  if (sprite.querySelector('parsererror')) throw new Error('Invalid component symbols');
  await Promise.all(catalog.fonts.map(async font => {
    const face = new FontFace(catalog.theme.fontFamily, `url("${url(font.src)}")`, {weight: String(font.weight), style: font.style});
    document.fonts.add(await face.load());
  }));
  const theme = structuredClone(catalog.theme);
  const context = document.createElement('canvas').getContext('2d');
  const indexes = Object.fromEntries(['cards', 'tiles', 'units', 'markers'].map(key => [key, new Map(catalog[key].map(record => [record.id, record]))]));
  const get = (kind, id) => {
    const record = indexes[kind].get(id);
    if (!record) throw new Error(`Unknown ${kind} ID: ${id}`);
    return record;
  };
  const svg = (width, height) => node('svg', {xmlns: NS, width, height, viewBox: `0 0 ${width} ${height}`, 'font-family': theme.fontFamily});
  const rect = (x, y, width, height, fill, extra = {}) => node('rect', {x, y, width, height, fill, ...extra});
  const line = (d, color, width = 4) => node('path', {d, fill: 'none', stroke: color, 'stroke-width': width});
  const group = (root, name, options, draw) => {
    if (options.layers?.[name] === false || (options.onlyArt && !['background', 'art'].includes(name))) return;
    const result = node('g', {'data-layer': name});
    draw(result); root.append(result);
  };
  const colorFor = faction => {
    if (!theme.factions[faction]) throw new Error(`Unknown faction: ${faction}`);
    return theme.factions[faction].color;
  };

  function component(name, {x = 0, y = 0, width, height, color = theme.ink} = {}) {
    const spec = catalog.components[name];
    const source = sprite.getElementById(name);
    if (!source || !spec) throw new Error(`Unknown component: ${name}`);
    const result = node('svg', {x, y, width: width ?? spec.viewBox[2], height: height ?? spec.viewBox[3], viewBox: spec.viewBox.join(' '), preserveAspectRatio: 'none', color, 'data-component': name});
    result.append(...[...source.children].map(child => child.cloneNode(true)));
    // Components containing masks can appear many times on the same page.
    const prefix = `component-${++sequence}-`;
    for (const element of result.querySelectorAll('*')) {
      for (const attr of [...element.attributes]) {
        element.setAttribute(attr.name, attr.name === 'id' ? prefix + attr.value : attr.value.replace(/url\(#([^)]*)\)/g, (_, id) => `url(#${prefix}${id})`));
      }
    }
    return result;
  }

  function badge(value, {x = 0, y = 0, width = 72, height = 105, shape = 'shield', color = theme.ink, foreground = theme.paper, outline = theme.paper, outlineWidth = 3, options = {}} = {}) {
    const result = node('g', {'data-component': 'badge'});
    if (options.layers?.badges !== false) {
      const base = component(shape, {x, y, width, height, color});
      const geometry = base.querySelector('path,circle');
      geometry.setAttribute('stroke', outline);
      geometry.setAttribute('stroke-width', outlineWidth);
      geometry.setAttribute('vector-effect', 'non-scaling-stroke');
      result.append(base);
    }
    if (options.layers?.values !== false) result.append(text(x + width / 2, y + height * (shape === 'circle' ? 0.77 : 0.68), value, height * (shape === 'circle' ? 0.8 : 0.62), foreground, {'font-weight': '700'}));
    return result;
  }
  function squadBadge(letter, x, y, radius, options = {}) {
    const color = theme.squads[letter];
    if (!color) throw new Error(`Unknown squad: ${letter}`);
    return badge(letter, {x: x - radius, y: y - radius, width: radius * 2, height: radius * 2, shape: 'circle', color: theme.paper, foreground: color, outline: color, outlineWidth: 2, options});
  }
  function illustration(root, artId, bounds) {
    const art = catalog.artworks[artId];
    if (!art) throw new Error(`Unknown artwork: ${artId}`);
    root.append(node('image', {...bounds, href: url(art.src), preserveAspectRatio: 'none', 'data-art-id': artId}));
  }
  function action(actionData, x, baseline, color, options = {}) {
    context.font = `27px "${theme.fontFamily}"`;
    const measured = context.measureText(actionData.label).width;
    const width = measured + (actionData.value !== null && actionData.value !== undefined ? 41 : 0) + (actionData.squad ? 35 : 0);
    let left = x - width / 2;
    const result = node('g', {'data-component': 'action', 'data-action': actionData.code ?? actionData.label});
    result.append(text(left, baseline, actionData.label, 27, theme.ink, {'text-anchor': 'start'}));
    left += measured + 22;
    if (actionData.value !== null && actionData.value !== undefined) {
      result.append(badge(actionData.value, {x: left - 16, y: baseline - 26, width: 32, height: 32, shape: 'circle', color, outline: color, outlineWidth: 0, options}));
      left += 35;
    }
    if (actionData.squad) result.append(squadBadge(actionData.squad, left, baseline - 10, 15, options));
    return result;
  }

  function card(id, options = {}) {
    const data = {...get('cards', id), ...options.data};
    const layout = {...catalog.layouts.card, ...options.layout};
    const result = svg(layout.width, layout.height), color = colorFor(data.faction);
    group(result, 'background', options, g => g.append(rect(0, 0, 455, 631, theme.paper, {rx: 12})));
    group(result, 'art', options, g => {
      illustration(g, options.artId ?? data.artId, {...layout.art, opacity: data.fog ? 0.35 : 1});
      const gradientId = `fade-${++sequence}`;
      g.append(node('defs', {}, [node('linearGradient', {id: gradientId, x1: 0, y1: 0, x2: 0, y2: 1}, [node('stop', {'stop-color': theme.paper, 'stop-opacity': 0}), node('stop', {offset: 1, 'stop-color': theme.paper})])]));
      g.append(rect(0, 367, 455, 34, `url(#${gradientId})`));
    });
    group(result, 'initiative', options, g => {
      g.append(badge(data.command ? '' : data.initiative, {x: 20, y: 12, color, options}));
      if (data.command) {
        if (options.layers?.values !== false) g.append(text(56, 76, data.initiative, 60, theme.paper, {'font-weight': '700'}));
        if (options.layers?.symbols !== false) {
          for (let index = 0; index < (data.initiative === 9 ? 2 : 1); index++) g.append(component('chevron', {x: 23, y: 95 - index * 12, width: 66, height: 14, color: theme.paper}));
        }
      }
      g.append(text(56, 136, 'INITIATIVE', 12, color, {'font-weight': '700'}));
    });
    group(result, 'faction', options, g => g.append(text(428, 22, data.faction, 13, color, {'text-anchor': 'end', 'font-weight': '700', 'letter-spacing': 2})));
    group(result, 'name', options, g => {
      if (data.name) g.append(text(layout.name.x, layout.name.y, data.name, Math.min(23, 760 / data.name.length), color, {'font-style': 'italic'}));
    });
    group(result, 'title', options, g => {
      g.append(rect(...['x', 'y', 'width', 'height'].map(key => layout.titleBand[key]), color));
      g.append(text(data.squad ? 266 : 227, 469, data.role.toUpperCase(), data.role.length < 17 ? 27 : 25, theme.paper, {'font-weight': '700'}));
    });
    group(result, 'squad', options, g => { if (data.squad) g.append(squadBadge(data.squad, 49, 460, 24, options)); });
    group(result, 'actions', options, g => {
      if (!data.actions.length) { g.append(text(227, 556, 'NO ACTIONS', 22, color, {'letter-spacing': 2})); return; }
      g.append(line(`M${data.command ? 112 : 24},562 H${data.command ? 343 : 431}`, color));
      if (!data.command) g.append(line('M227,501 V618', color));
      for (const item of data.actions) {
        const position = layout.actionPositions[item.area];
        if (!position) throw new Error(`Unknown action position: ${item.area}`);
        g.append(action(item, ...position, color, options));
      }
    });
    group(result, 'symbols', options, g => {
      if (data.command) for (const x of [36, 369]) g.append(component('star', {x, y: 537, width: 50, height: 50, color}));
    });
    return result;
  }

  function unit(id, options = {}) {
    const data = {...get('units', id), ...options.data};
    const layout = {...catalog.layouts.unit, ...options.layout};
    const result = svg(layout.width, layout.height), color = colorFor(data.faction);
    const clipId = `disc-${++sequence}`, content = node('g', {'clip-path': `url(#${clipId})`});
    result.append(node('defs', {}, [node('clipPath', {id: clipId}, [node('circle', {cx: layout.disc.cx, cy: layout.disc.cy, r: layout.disc.radius})])]), content);
    group(content, 'background', options, g => g.append(rect(0, 0, 344, 344, theme.paper)));
    group(content, 'art', options, g => illustration(g, options.artId ?? data.artId, layout.art));
    group(content, 'title', options, g => {
      g.append(rect(0, 201, 344, 143, color));
      g.append(text(172, 238, data.label, 30, theme.paper, {'font-weight': '700'}));
    });
    if (options.suppressed) group(content, 'suppression', options, g => {
      const patternId = `stripes-${++sequence}`;
      g.append(node('defs', {}, [node('pattern', {id: patternId, width: 14, height: 14, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(40)'}, [rect(0, 0, 5, 14, color, {opacity: 0.5})])]));
      g.append(rect(0, 0, 344, 201, `url(#${patternId})`));
    });
    group(content, 'defence', options, g => g.append(badge(data.defence, {x: data.squad ? 119 : 148, y: 256, width: 45, height: 50, color: theme.paper, foreground: color, options})));
    group(content, 'squad', options, g => { if (data.squad) g.append(squadBadge(data.squad, 211, 281, 24, options)); });
    group(content, 'faction', options, g => g.append(text(172, 327, data.faction, 13, theme.paper, {'font-weight': '700', 'letter-spacing': 2})));
    group(result, 'frame', options, g => g.append(node('circle', {cx: 172, cy: 172, r: 168, fill: 'none', stroke: color, 'stroke-width': 5})));
    return result;
  }

  function terrain(id, options = {}) {
    const data = {...get('tiles', id), ...options.data};
    const result = svg(819, 819);
    group(result, 'art', options, g => illustration(g, options.artId ?? data.artId, {width: 819, height: 819}));
    group(result, 'shade', options, g => {
      const gradientId = `shade-${++sequence}`;
      g.append(node('defs', {}, [node('linearGradient', {id: gradientId, x1: 0, y1: 0, x2: 0, y2: 1}, [node('stop', {'stop-color': '#101811', 'stop-opacity': 0}), node('stop', {offset: 1, 'stop-color': '#101811', 'stop-opacity': 0.65})])]));
      g.append(rect(0, 665, 819, 154, `url(#${gradientId})`));
    });
    group(result, 'defence', options, g => {
      g.append(badge(data.defence, {x: 354, y: 697, width: 98, height: 104, options}));
      if (data.hill) {
        g.append(badge(data.hillDefence, {x: 439, y: 712, width: 79, height: 83, color: theme.paper, foreground: theme.ink, options}));
        g.append(text(478, 697, 'HILL', 17, theme.paper, {'font-weight': '700'}));
      }
    });
    group(result, 'name', options, g => g.append(text(789, 787, data.id, data.id.length <= 3 ? 64 : 46, theme.paper, {'text-anchor': 'end', 'font-weight': '700'})));
    return result;
  }

  function marker(id, options = {}) {
    const data = {...get('markers', id), ...options.data};
    const result = svg(...data.size), content = node('g', {transform: `scale(${data.size[0] / 240} ${data.size[1] / 240})`});
    result.append(content);
    if (data.type === 'victory') {
      group(content, 'background', options, g => g.append(component('victory-flag', {width: 240, height: 240, color: theme.gold})));
      group(content, 'symbols', options, g => {
        for (let index = 0; index < (data.value === null ? 3 : Math.min(data.value, 5)); index++) g.append(node('circle', {cx: 100, cy: 120, r: 75 - index * 6, fill: 'none', stroke: theme.paper, 'stroke-width': 2}));
      });
      group(content, 'values', options, g => { if (data.value !== null) g.append(text(100, 142, data.value, String(data.value).length === 1 ? 68 : 54, theme.paper, {'font-weight': '700'})); });
    } else {
      const color = colorFor(data.faction), foreground = data.faction === 'USA' ? color : theme.paper;
      group(content, 'background', options, g => g.append(rect(3, 3, 234, 234, data.faction === 'USA' ? theme.paper : color, {rx: 8, stroke: color, 'stroke-width': 6})));
      group(content, 'symbols', options, g => {
        if (data.type === 'reinforcement') {
          const positions = {A: [[120, 120]], B: [[120, 120]], C: [[120, 120]], AB: [[74, 120], [166, 120]], ABC: [[74, 79], [166, 79], [120, 168]]};
          if (positions[data.scope]) {
            [...data.scope].forEach((letter, index) => g.append(squadBadge(letter, ...positions[data.scope][index], data.scope.length === 1 ? 47 : 37, options)));
          } else {
            const labels = data.scope === 'SniperMortar' ? ['SNIPER', 'MORTAR'] : [data.scope.toUpperCase()];
            labels.forEach((label, index) => g.append(text(120, labels.length === 1 ? 138 : 96 + index * 76, label, 39, foreground, {'font-weight': '700'})));
          }
        } else if (['controlled', 'initiative'].includes(data.type)) {
          const radius = data.type === 'controlled' ? 78 : 55;
          g.append(component(`${data.faction.toLowerCase()}-emblem`, {x: 120 - radius, y: 120 - radius, width: radius * 2, height: radius * 2, color: foreground}));
          if (data.type === 'initiative') g.append(component('laurel', {width: 240, height: 240, color: foreground}));
        } else {
          const symbol = {scouted: 'binoculars', mortarTarget: 'mortar-target', radio: 'radio'}[data.type];
          if (!symbol) throw new Error(`Unknown marker type: ${data.type}`);
          g.append(component(symbol, {width: 240, height: 240, color: foreground}));
        }
      });
    }
    return result;
  }

  function back(faction, options = {}) {
    const result = svg(732, 1028), color = colorFor(faction);
    group(result, 'background', options, g => g.append(rect(0, 0, 732, 1028, color)));
    group(result, 'frame', options, g => {
      for (const [inset, stroke, width] of [[25, theme.paper, 3], [38, theme.gold, 2], [54, theme.paper, 1]]) g.append(rect(inset, inset, 732 - inset * 2, 1028 - inset * 2, 'none', {rx: 12, stroke, 'stroke-width': width}));
      g.append(line('M213,760 H519 M266,777 H466', theme.gold, 3));
    });
    group(result, 'title', options, g => {
      g.append(text(366, 199, options.data?.title ?? 'UNDAUNTED', 77, theme.paper, {'font-weight': '700'}));
      g.append(text(366, 252, options.data?.subtitle ?? 'NORMANDY', 32, theme.paper, {'letter-spacing': 9}));
    });
    group(result, 'symbols', options, g => g.append(component(`${faction.toLowerCase()}-emblem`, {x: 211, y: 355, width: 310, height: 310, color: theme.paper})));
    group(result, 'faction', options, g => g.append(text(366, 851, faction, 56, theme.paper, {'font-weight': '700'})));
    return result;
  }

  function compose(recipe) {
    const renderers = {card, terrain, unit, marker, back};
    return recipe.kind === 'component' ? component(recipe.id, recipe) : renderers[recipe.kind](recipe.id, recipe);
  }
  const asDataURL = blob => new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob);
  });
  async function exportSVG(element) {
    const clone = element.cloneNode(true);
    await Promise.all([...clone.querySelectorAll('image')].map(async image => {
      const imageResponse = await fetch(image.getAttribute('href'));
      if (!imageResponse.ok) throw new Error('Unable to embed artwork');
      image.setAttribute('href', await asDataURL(await imageResponse.blob()));
    }));
    const css = await Promise.all(catalog.fonts.map(async font => {
      const fontResponse = await fetch(url(font.src));
      if (!fontResponse.ok) throw new Error('Unable to embed font');
      return `@font-face{font-family:"${theme.fontFamily}";font-weight:${font.weight};font-style:${font.style};src:url("${await asDataURL(await fontResponse.blob())}")}`;
    }));
    const style = node('style'); style.textContent = css.join('\n'); clone.prepend(style);
    return new Blob([new XMLSerializer().serializeToString(clone)], {type: 'image/svg+xml'});
  }
  async function exportWebP(element, {scale = 1, quality = 0.95} = {}) {
    const blob = await exportSVG(element), source = URL.createObjectURL(blob);
    try {
      const image = new Image(); image.src = source; await image.decode();
      const canvas = document.createElement('canvas');
      const bounds = element.viewBox.baseVal;
      canvas.width = Math.round(bounds.width * scale); canvas.height = Math.round(bounds.height * scale);
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('WebP export failed')), 'image/webp', quality));
    } finally { URL.revokeObjectURL(source); }
  }
  return {catalog, theme, url, card, unit, terrain, marker, back, component, badge, action, compose, exportSVG, exportWebP};
}
