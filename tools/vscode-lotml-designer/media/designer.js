(() => {
  const vscode = acquireVsCodeApi();
  const model = window.lotml;
  const byId = id => document.getElementById(id);
  const create = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const key = path => path.join('.');
  const dragType = 'application/x-lotml-widget';
  let root, schema = [], selection = [], version = 0;
  const captions = { Row: '가로 배치', Column: '세로 배치', Canvas: 'Canvas (자유 배치)', Box: '박스',
    Label: '레이블', Button: '버튼', Checkbox: '체크박스',
    TextField: '입력창', NumericInput: '숫자 입력', Ribbon: '리본',
    RibbonTab: '리본 탭', RibbonGroup: '리본 그룹' };
  const mainProps = new Set(['id', 'text', 'title', 'tabId', 'width', 'height', 'x', 'y',
    'padding', 'spacing', 'fontSize', 'value', 'checked', 'enabled', 'background',
    'normal', 'color', 'textColor', 'openLayout', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight',
    'flex', 'mainAlign', 'crossAlign']);
  const buttonColors = {
    normal: '기본 배경색 (normal)', hovered: '마우스를 올렸을 때 (hovered)',
    pressed: '누르고 있을 때 (pressed)'
  };
  const hexColor = /^#[a-f\d]{6}([a-f\d]{2})?$/i;
  const sequences = new Map();

  const say = text => { byId('status').textContent = text; };
  const postEdit = (kind, options = {}) =>
    vscode.postMessage({ kind: 'edit', version, operation: { kind, path: selection, ...options } });
  const openEvent = (path, event) =>
    vscode.postMessage({ kind: 'openEvent', path, event, version });
  function selectRibbonAncestors(path) {
    let changedTab = false;
    for (let depth = 0; depth < path.length; depth++) {
      const parentPath = path.slice(0, depth);
      const parent = model.at(root, parentPath);
      if (parent?.type !== 'Ribbon') continue;
      const tabId = parent.children[path[depth]].attrs.tabId;
      if (sequences.get(key(parentPath)) !== tabId) {
        sequences.set(key(parentPath), tabId);
        changedTab = true;
      }
    }
    return changedTab;
  }
  const pick = path => {
    selection = path;
    vscode.postMessage({ kind: 'select', path });
    if (selectRibbonAncestors(path)) { paint(); return; }
    markSelection();
    showProperties();
    updatePalette();
  };
  const selectedNode = () => root && model.at(root, selection);
  const canAdd = (node, type) => !!node && model.canInsert(schema, node, type);

  function markSelection() {
    for (const widget of document.querySelectorAll('[data-path]')) {
      widget.classList.toggle('selected', widget.dataset.path === key(selection));
      if (widget.classList.contains('tree-node'))
        widget.setAttribute('aria-pressed', String(widget.classList.contains('selected')));
    }
  }

  function updatePalette() {
    const selected = selectedNode();
    for (const button of byId('palette').querySelectorAll('button')) {
      button.disabled = !canAdd(selected, button.dataset.type);
      button.draggable = !!root;
    }
  }

  function fillPalette() {
    const palette = byId('palette');
    palette.replaceChildren();
    for (const { type } of schema) {
      const item = create('div', 'palette-item');
      item.draggable = true;
      item.addEventListener('dragstart', event => {
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData(dragType, type);
      });
      const button = create('button', '', captions[type] || type);
      button.type = 'button';
      button.dataset.type = type;
      button.title = type;
      button.addEventListener('click', () => postEdit('add', { type }));
      item.append(button);
      palette.append(item);
    }
    updatePalette();
  }

  function treeItem(node, path, depth) {
    const entry = create('button', 'tree-node');
    entry.type = 'button';
    entry.style.paddingInlineStart = (9 + depth * 13) + 'px';
    entry.dataset.path = key(path);
    const caption = node.attrs.id || node.attrs.title || node.attrs.text;
    entry.textContent = node.type + (caption ? ' · ' + caption : '');
    entry.title = entry.textContent;
    entry.addEventListener('click', () => pick(path));
    entry.addEventListener('dblclick', () => openEvent(path));
    byId('tree').append(entry);
    node.children.forEach((child, index) => treeItem(child, [...path, index], depth + 1));
  }

  function px(value) {
    if (value === undefined || value === '') return '';
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(10000, n)) + 'px' : '';
  }

  function inset(value) {
    if (!value) return '';
    const [left, top = left, right = left, bottom = top] = value.split(',').map(px);
    return [top, right, bottom, left].join(' ');
  }

  function applyColors(widget, attrs, bindings) {
    for (const [property, css] of Object.entries(bindings)) {
      const hex = attrs[property];
      if (!hexColor.test(hex ?? '')) continue;
      const [red, green, blue, alpha = 1] =
        hex.slice(1).match(/../g).map(byte => parseInt(byte, 16) / 255);
      // LotML uses linear RGB, as does the native renderer before display conversion.
      widget.style.setProperty(css, `color(srgb-linear ${red} ${green} ${blue} / ${alpha})`);
    }
  }

  function mapColor(hex, convertChannel) {
    const bytes = hex.slice(1, 7).match(/../g);
    return '#' + bytes.map(byte => Math.round(convertChannel(parseInt(byte, 16) / 255) * 255)
      .toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function addColorPicker(row, field, property, label, postProperty) {
    const picker = create('input', 'color-picker');
    picker.type = 'color';
    picker.setAttribute('aria-label', label + ' 색상표');
    picker.title = '색상표 열기';
    const sync = () => {
      const current = hexColor.test(field.value) ? field.value : property.default;
      picker.value = hexColor.test(current || '') ? mapColor(current, channel => channel <= 0.0031308
        ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055) : '#000000';
    };
    field.addEventListener('input', sync);
    picker.addEventListener('change', () => {
      const alpha = hexColor.test(field.value) ? field.value.slice(7) : '';
      field.value = mapColor(picker.value, channel => channel <= 0.04045
        ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) + alpha;
      postProperty();
    });
    sync();
    const fields = create('div', 'color-fields');
    fields.append(picker, field);
    row.append(fields);
  }

  function styles(node, outer) {
    const a = node.attrs;
    const style = outer.style;
    if (a.flex !== undefined) style.flexGrow = String(Math.max(0, Number(a.flex)));
    for (const prop of ['minWidth', 'minHeight', 'maxWidth', 'maxHeight',
      'width', 'height', 'fontSize', 'lineHeight']) {
      if (a[prop] !== undefined) style[prop] = px(a[prop]);
    }
    if (a.fontWeight) style.fontWeight = a.fontWeight;
    if (a.italic === 'true') style.fontStyle = 'italic';
    if (a.cornerRadius) style.borderRadius = px(a.cornerRadius);
    outer.classList.toggle('disabled-widget', a.enabled === 'false');
  }

  function enableManipulation(outer, node, path, placement) {
    const axes = model.canvasSizeAxes(schema, node);
    const axis = placement === 'Row' ? 'x' : placement === 'Column' ? 'y' : undefined;
    const handle = create('span', 'resize-handle');
    handle.title = '크기 조절';
    handle.setAttribute('aria-hidden', 'true');
    if (placement) outer.classList.add('draggable-widget');
    outer.append(handle);
    for (const { name, minimum } of axes) {
      if (outer.style[name] && node.attrs[minimum] === undefined) outer.style[minimum] = '0';
    }

    let gesture;
    outer.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || event.target.closest('.widget') !== outer ||
          event.target.closest('button')) return;
      const resize = event.target === handle;
      if (!resize && !placement) return;
      event.stopPropagation();
      const bounds = outer.getBoundingClientRect();
      gesture = {
        pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
        resize, style: outer.style.cssText, bounds,
        x: Number(node.attrs.x) || 0, y: Number(node.attrs.y) || 0
      };
      if (!resize && axis) {
        const size = axis === 'x' ? 'width' : 'height';
        const center = rect => rect[axis] + rect[size] / 2;
        gesture.center = center(bounds);
        gesture.stops = [...outer.parentElement.children]
          .filter(sibling => sibling !== outer && sibling.classList.contains('widget'))
          .map(sibling => center(sibling.getBoundingClientRect()));
      }
      outer.setPointerCapture(event.pointerId);
    });
    outer.addEventListener('pointermove', event => {
      if (gesture?.pointer !== event.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      const threshold = gesture.resize ? 3 : 5;
      if (!gesture.change && Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return;
      if (!gesture.change) pick(path);
      if (gesture.resize) {
        const change = {};
        for (const { name, minimum, maximum, hasSize } of axes) {
          const fixedByParent = !!axis || !hasSize;
          const lower = fixedByParent ? 1 : Math.max(1, Number(node.attrs[minimum]) || 0);
          const limit = Number(node.attrs[maximum]);
          const upper = !fixedByParent && Number.isFinite(limit) ? Math.max(lower, limit) : Infinity;
          const delta = name === 'width' ? dx : dy;
          const value = Math.min(upper, Math.max(lower, Math.round(gesture.bounds[name] + delta)));
          outer.style[name] = px(value);
          if (fixedByParent) outer.style[minimum] = outer.style[maximum] = px(value);
          change[name] = value;
        }
        gesture.change = change;
      } else if (axis) {
        const delta = axis === 'x' ? dx : dy;
        outer.style.transform = axis === 'x' ? `translateX(${delta}px)` : `translateY(${delta}px)`;
        outer.style.zIndex = '2';
        gesture.change = { index: gesture.stops.filter(stop => gesture.center + delta > stop).length };
      } else {
        const x = Math.max(0, Math.round(gesture.x + dx));
        const y = Math.max(0, Math.round(gesture.y + dy));
        outer.style.left = px(x);
        outer.style.top = px(y);
        gesture.change = { x, y };
      }
    });
    outer.addEventListener('pointerup', event => {
      if (gesture?.pointer !== event.pointerId) return;
      const completed = gesture;
      gesture = undefined;
      if (completed.change) {
        outer.style.cssText = completed.style;
        const kind = completed.resize ? 'resize' : axis ? 'reorder' : 'position';
        if (kind !== 'reorder' || completed.change.index !== path.at(-1))
          postEdit(kind, { path, ...completed.change });
      }
    });
    outer.addEventListener('lostpointercapture', event => {
      if (gesture?.pointer !== event.pointerId) return;
      outer.style.cssText = gesture.style;
      gesture = undefined;
    });
  }

  function designWidget(node, path) {
    const a = node.attrs;
    const type = node.type;
    const nodeKey = key(path);
    const outer = create('div', 'widget widget-' + type);
    outer.dataset.path = nodeKey;
    outer.title = type + (a.id ? ' · ' + a.id : '');
    styles(node, outer);
    const parentType = path.length ? model.at(root, path.slice(0, -1))?.type : undefined;
    const placement = ['Canvas', 'Row', 'Column'].includes(parentType) ? parentType : undefined;
    const inCanvas = placement === 'Canvas';
    if (inCanvas) {
      outer.style.position = 'absolute';
      outer.style.left = px(a.x ?? 0);
      outer.style.top = px(a.y ?? 0);
      if (type === 'Button') {
        outer.style.width = px(a.width ?? 120);
        outer.style.height = px(a.height ?? 40);
      }
    }
    outer.addEventListener('click', event => { event.stopPropagation(); pick(path); });
    outer.addEventListener('dblclick', event => { event.stopPropagation(); openEvent(path); });
    if (schema.find(item => item.type === type)?.allowsChildren) {
      outer.addEventListener('dragover', event => {
        if (event.dataTransfer.types.includes(dragType)) {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'copy';
        }
      });
      outer.addEventListener('drop', event => {
        const dragged = event.dataTransfer.getData(dragType);
        if (!dragged) return;
        event.preventDefault();
        event.stopPropagation();
        if (!canAdd(node, dragged)) {
          say('이 위치에는 ' + dragged + '을(를) 추가할 수 없습니다.');
          return;
        }
        const position = {};
        if (type === 'Canvas') {
          const rect = outer.getBoundingClientRect();
          position.x = Math.max(0, Math.round(event.clientX - rect.left));
          position.y = Math.max(0, Math.round(event.clientY - rect.top));
        }
        postEdit('add', { type: dragged, path, ...position });
      });
    }
    const appendChildren = (host = outer) =>
      node.children.forEach((child, index) => host.append(designWidget(child, [...path, index])));
    if (type === 'Canvas') {
      outer.style.width = px(a.width ?? 480);
      outer.style.height = px(a.height ?? 320);
      outer.style.overflow = 'hidden';
      appendChildren();
    } else if (type === 'Column' || type === 'Row') {
      outer.style.display = 'flex';
      outer.style.flexDirection = type === 'Row' ? 'row' : 'column';
      outer.style.gap = px(a.spacing) || '0';
      outer.style.padding = inset(a.padding) || (node.children.length ? '0' : '7px');
      applyColors(outer, a, { background: 'background-color' });
      outer.style.justifyContent = a.mainAlign === 'spaceBetween' ? 'space-between' : a.mainAlign || 'start';
      outer.style.alignItems = a.crossAlign || 'start';
      if (path.length === 0) {
        outer.style.minHeight = '100%';
        outer.style.width = '100%';
      }
      appendChildren();
      if (!node.children.length && path.length)
        outer.append(create('span', 'hint', type));
    } else if (type === 'Label' || type === 'Button' || type === 'Checkbox' ||
        type === 'TextField' || type === 'NumericInput') {
      if (type === 'Checkbox') {
        const checked = a.checked === 'true';
        const check = create('span', 'check', checked ? '✓' : '');
        applyColors(check, a, { [checked ? 'checkedColor' : 'unchecked']: '--check-fill',
          hovered: '--check-hover', disabled: '--check-disabled', checkmark: '--checkmark' });
        outer.append(check);
      }
      if (node.children.length) appendChildren();
      else outer.append(create('span', '', type === 'NumericInput' ?
        a.value ?? '0' : a.text ?? (node.text.trim() || captions[type] || type)));
      if (type === 'NumericInput') {
        const step = create('span', 'step', '−   +');
        applyColors(step, a, { stepButton: '--step-fill', stepButtonPressed: '--step-pressed',
          indicator: '--step-text' });
        outer.append(step);
      }
      applyColors(outer, a, { normal: '--widget-background', hovered: '--widget-hover',
        pressed: '--widget-pressed', disabled: '--widget-disabled', focusRing: '--widget-focus',
        color: 'color', textColor: 'color' });
      if (type !== 'Label' && a.enabled !== 'false') outer.tabIndex = 0;
      if (a.focusRingWidth !== undefined) outer.style.setProperty('--widget-focus-width', px(a.focusRingWidth));
      if (a.contentPadding) outer.style.padding = inset(a.contentPadding);
      if (type === 'Label' && a.horizontalAlign) outer.style.textAlign = a.horizontalAlign;
    } else if (type === 'Box') {
      applyColors(outer, a, { color: 'background-color' });
    } else if (type === 'Ribbon') {
      const tabs = create('div', 'tabs');
      applyColors(outer, a, { background: 'background-color', tabBar: '--tab-bar',
        tabNormal: '--tab-normal', tabSelected: '--tab-selected', tabHovered: '--tab-hover',
        tabPressed: '--tab-pressed', focusRing: '--widget-focus', textColor: '--tab-text',
        selectedTextColor: '--tab-selected-text' });
      const saved = node.children.findIndex(tab => tab.attrs.tabId === sequences.get(nodeKey));
      const active = saved >= 0 ? saved :
        Math.max(0, node.children.findIndex(tab => tab.attrs.tabId === a.selectedTab));
      node.children.forEach((tab, index) => {
        const button = create('button', index === active ? 'active' : '', tab.attrs.title || '탭');
        button.addEventListener('click', event => {
          event.stopPropagation();
          pick([...path, index]);
        });
        tabs.append(button);
      });
      outer.append(tabs);
      if (node.children[active]) outer.append(designWidget(node.children[active], [...path, active]));
    } else if (type === 'RibbonTab' || type === 'RibbonGroup') {
      appendChildren();
      if (type === 'RibbonGroup') {
        applyColors(outer, a, { background: 'background-color',
          titleColor: '--group-title', separator: '--group-separator' });
        outer.append(create('span', 'group-label', a.title || '그룹'));
      } else if (!node.children.length) outer.append(create('span', 'hint', '빈 리본 탭'));
    } else {
      outer.append(create('span', 'hint', type));
      appendChildren();
    }
    if (placement || type === 'Canvas') enableManipulation(outer, node, path, placement);
    return outer;
  }

  function showProperties() {
    const host = byId('properties');
    host.replaceChildren();
    const node = selectedNode();
    byId('selected').textContent = node ? node.type + (node.attrs.id ? ' · ' + node.attrs.id : '') : '선택 없음';
    const parent = selection.length && root ? model.at(root, selection.slice(0, -1)) : undefined;
    const index = selection[selection.length - 1];
    byId('remove').disabled = !node || !selection.length;
    byId('up').disabled = !parent || index === 0;
    byId('down').disabled = !parent || index >= parent.children.length - 1;
    if (!node) return;
    const additional = create('details');
    additional.append(create('summary', '', '스타일 및 이벤트'));
    for (const property of model.propertiesFor(schema, node, parent)) {
      const isColor = property.type === 'color';
      const isLayout = property.name === 'openLayout';
      const row = create(isColor || isLayout ? 'div' : 'label', 'property');
      const buttonColor = node.type === 'Button' && buttonColors[property.name];
      const label = (isLayout ? '열 화면' : buttonColor || property.name) + (property.required ? ' *' : '');
      row.append(create(isColor ? 'label' : 'span', '', label));
      const choices = model.enums[property.name] ||
        (property.type === 'boolean' ? ['true', 'false'] : undefined);
      const field = create(choices ? 'select' : 'input');
      const current = node.attrs[property.name] ?? '';
      if (choices) {
        const values = current && !choices.includes(current) ? [...choices, current] : choices;
        for (const value of ['', ...values]) {
          const opt = create('option', '', value || '기본값');
          opt.value = value;
          field.append(opt);
        }
      } else {
        field.type = 'text';
        field.placeholder = property.default || '';
      }
      field.value = current;
      const propertyPath = [...selection];
      const postProperty = () => postEdit('property',
        { path: propertyPath, name: property.name, value: field.value });
      field.addEventListener('change', postProperty);
      field.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing && field.tagName === 'INPUT') field.blur();
      });
      if (isColor) {
        field.id = 'color-' + property.name;
        row.firstElementChild.htmlFor = field.id;
        addColorPicker(row, field, property, label, postProperty);
      } else if (isLayout) {
        const filename = create('span', 'layout-filename', current);
        filename.title = current;
        const actions = create('div', 'layout-actions');
        const choose = create('button', '', current ? '다른 파일 선택…' : '.lotml 파일 선택…');
        choose.addEventListener('click', () => vscode.postMessage({ kind: 'chooseLayout', path: propertyPath, version }));
        actions.append(choose);
        if (current) {
          const clear = create('button', '', '연결 해제');
          clear.addEventListener('click', () => postEdit('property', { path: propertyPath, name: property.name, value: '' }));
          actions.append(clear);
          row.append(filename);
        }
        row.append(actions);
      } else row.append(field);
      if (property.type === 'event') {
        const open = create('button', 'event-code', '코드');
        open.type = 'button';
        open.title = property.name + ' C++ 코드 열기';
        open.addEventListener('click', () => openEvent(propertyPath, property.name));
        row.append(open);
      }
      (mainProps.has(property.name) || buttonColor || current ? host : additional).append(row);
    }
    if (additional.childElementCount > 1) host.append(additional);
  }

  function sizeCanvas() {
    const limit = (id, fallback, min, max) =>
      Math.max(min, Math.min(max, Number(byId(id).value) || fallback));
    byId('canvas').style.width = limit('width', 720, 240, 1920) + 'px';
    byId('canvas').style.height = limit('height', 530, 180, 1400) + 'px';
  }

  function paint() {
    byId('tree').replaceChildren();
    byId('canvas').replaceChildren();
    if (root) {
      treeItem(root, [], 0);
      byId('canvas').append(designWidget(root, []));
    }
    markSelection();
    showProperties();
    updatePalette();
  }

  for (const name of ['remove', 'up', 'down'])
    byId(name).addEventListener('click', () => postEdit(name));
  byId('source').addEventListener('click', () => vscode.postMessage({ kind: 'source' }));
  byId('new-layout').addEventListener('click', () => vscode.postMessage({ kind: 'newLayout' }));
  byId('native').addEventListener('click', () => vscode.postMessage({
    kind: 'native', width: byId('width').valueAsNumber, height: byId('height').valueAsNumber
  }));
  for (const id of ['width', 'height']) byId(id).addEventListener('change', sizeCanvas);
  byId('event-language').addEventListener('change', event => {
    vscode.postMessage({ kind: 'eventLanguage', language: event.target.value });
  });
  sizeCanvas();
  window.addEventListener('message', ({ data }) => {
    if (data.kind === 'feedback') { say(data.text); return; }
    if (data.kind !== 'document') return;
    const first = schema.length === 0;
    schema = data.schema;
    version = data.version;
    selection = data.selection || [];
    byId('file').textContent = data.file;
    byId('event-language').value = data.language;
    try {
      root = model.parse(data.xml);
      if (!model.at(root, selection)) selection = [];
      selectRibbonAncestors(selection);
      say('편집은 LotML에 반영됩니다. 실제 배치는 Vulkan 미리보기에서 확인할 수 있습니다.');
    } catch (error) {
      root = undefined;
      say(error.message + ' LotML 소스에서 수정하세요.');
    }
    if (first) fillPalette();
    paint();
  });
  vscode.postMessage({ kind: 'ready' });
})();
