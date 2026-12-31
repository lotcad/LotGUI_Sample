const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const model = require('./model');
const schema = require('./schema.json');
const eventCode = require('./event-code');

const viewType = 'lotgui.lotmlDesigner';
const eventLanguages = new Set(['cpp', 'csharp', 'python']);
const starterLayout = '<Column id="screen" padding="20" spacing="12" background="#020203">\n' +
  '  <Label text="새 화면" fontSize="24" color="#D0D8E5" />\n' +
  '  <Button text="확인" width="96" normal="#06080B" hovered="#090E18"\n' +
  '          pressed="#060A11" focusRing="#457AC8" />\n</Column>\n';

function html(webview, extensionUri) {
  const resource = (...parts) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts));
  const nonce = randomBytes(16).toString('hex');
  return [
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
      'style-src ' + webview.cspSource + ' \'unsafe-inline\'; script-src \'nonce-' + nonce + '\'">',
    '<link rel="stylesheet" href="' + resource('media', 'designer.css') + '">',
    '<title>LotGUI Designer</title></head><body>',
    '<header><strong>LotGUI Designer</strong><span id="file"></span>',
    '<select id="event-language" aria-label="이벤트 코드 언어" title="이벤트 코드 언어">',
    '<option value="cpp">C++</option><option value="csharp">C#</option>',
    '<option value="python">Python</option></select>',
    '<button id="new-layout" title="새 디자인 만들기">New</button>',
    '<button id="native">Vulkan 미리보기</button><button id="source">LotML 소스</button></header>',
    '<main><aside class="left"><section><h2>위젯</h2><div id="palette"></div>',
    '<p class="hint">컨테이너를 선택한 뒤 클릭하거나 캔버스로 끌어 놓으세요.</p></section>',
    '<section class="outline"><h2>구조</h2><div id="tree"></div></section></aside>',
    '<section class="workspace"><div class="panel-head"><h2>디자인 캔버스</h2>',
    '<div class="size"><label>가로 <input id="width" type="number" min="240" max="1920" value="720"></label>',
    '<label>세로 <input id="height" type="number" min="180" max="1400" value="530"></label></div></div>',
    '<div class="scroll"><div id="canvas" aria-label="LotML 캔버스"></div></div></section>',
    '<aside class="right"><h2>속성</h2><div id="selected"></div><div class="actions">',
    '<button id="up" title="앞으로">↑</button><button id="down" title="뒤로">↓</button>',
    '<button id="remove">삭제</button></div><div id="properties"></div></aside></main>',
    '<footer id="status" role="status"></footer>',
    '<script nonce="' + nonce + '" src="' + resource('model.js') + '"></script>',
    '<script nonce="' + nonce + '" src="' + resource('media', 'designer.js') + '"></script>',
    '</body></html>'
  ].join('');
}

async function previewExecutable(uri, extensionUri) {
  const configured = vscode.workspace.getConfiguration('lotgui', uri).get('previewExecutable', '');
  if (configured && !path.isAbsolute(configured))
    throw new Error('lotgui.previewExecutable에는 실행 파일의 절대 경로를 지정하세요.');
  const folder = vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath;
  const name = 'lotml_preview' + (process.platform === 'win32' ? '.exe' : '');
  const builds = folder ? [
    ['build', 'Release'], ['build', 'Debug'], ['build'],
    ['build-sdk-portable', 'Release'], ['build-sdk-portable'],
    ['out', 'portable'], ['out', 'macos']
  ].map(parts => path.join(folder, ...parts, name)) : [];
  const bundled = process.platform === 'win32' && process.arch === 'x64'
    ? [path.join(extensionUri.fsPath, 'preview', 'windows-x64', name)] : [];
  const candidates = configured ? [configured] : [...bundled, ...builds];
  for (const file of candidates) {
    try {
      if ((await fs.promises.stat(file)).isFile()) return file;
    } catch {}
  }
  throw new Error('먼저 lotml_preview 타깃을 빌드하거나 lotgui.previewExecutable을 지정하세요.');
}

function previewSnapshot(xml, root, linkPath) {
  const names = new Set();
  const paths = [];
  const rows = [];
  const insertions = [];
  const usedIds = new Set();
  const collectIds = node => {
    if (node.attrs.id) usedIds.add(node.attrs.id);
    node.children.forEach(collectIds);
  };
  collectIds(root);
  let seed = 0;
  const walk = (node, widgetPath, parent) => {
    for (const property of model.propertiesFor(schema, node)) {
      if (property.type === 'event' && node.attrs[property.name])
        names.add(node.attrs[property.name]);
    }
    if (node.type === 'Button' && node.attrs.openLayout) {
      const link = node.properties.find(property => property.name === 'openLayout');
      const target = linkPath(node.attrs.openLayout)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
      insertions.push({ offset: link.valueStart, end: link.valueEnd, text: target });
    }
    let id = node.attrs.id;
    if (id === undefined) {
      do { id = 'lotuiPreview' + seed++; } while (usedIds.has(id));
      usedIds.add(id);
      insertions.push({ offset: node.attributeEnd, text: ' id="' + id + '"' });
    }
    const index = paths.length;
    paths.push(widgetPath);
    const ordinal = widgetPath.at(-1) ?? 0;
    const quoted = '"' + id.replace(/[\\"]/g, char => '\\' + char) + '"';
    rows.push(parent + ' ' + ordinal + ' ' + quoted);
    node.children.forEach((child, i) => walk(child, [...widgetPath, i], index));
  };
  walk(root, [], -1);
  for (const entry of insertions.sort((a, b) => b.offset - a.offset))
    xml = xml.slice(0, entry.offset) + entry.text + xml.slice(entry.end ?? entry.offset);
  return { xml, events: [...names], paths, targetList: rows.join('\n') + '\n' };
}

async function preparePreviewLayouts(document, directory) {
  const root = { uri: document.uri, file: 'layout.lotml', snapshot: undefined };
  const key = uri => process.platform === 'win32' ? uri.toString().toLowerCase() : uri.toString();
  const layouts = new Map([[key(root.uri), root]]);
  const events = new Set();
  for (const layout of layouts.values()) {
    const opened = layout === root ? document : await vscode.workspace.openTextDocument(layout.uri);
    const xml = opened.getText();
    layout.snapshot = previewSnapshot(xml, model.parse(xml), link => {
      const resolved = path.resolve(path.dirname(layout.uri.fsPath), link);
      const uri = layout.uri.with({ path: vscode.Uri.file(resolved).path });
      if (!/\.lotml$/i.test(uri.path)) throw new Error('열 화면은 .lotml 파일이어야 합니다.');
      const id = key(uri);
      if (!layouts.has(id)) {
        if (layouts.size >= 64) throw new Error('미리보기의 연결 화면 수가 64개를 넘었습니다.');
        layouts.set(id, { uri, file: `linked-${layouts.size}/${path.basename(resolved)}` });
      }
      return path.posix.relative(path.posix.dirname(layout.file), layouts.get(id).file);
    });
    for (const event of layout.snapshot.events) events.add(event);
  }
  await Promise.all([...layouts.values()].map(async layout => {
    const file = path.join(directory, layout.file);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, layout.snapshot.xml, 'utf8');
  }));
  return { ...root.snapshot, file: path.join(directory, root.file), events: [...events] };
}

async function revealOffset(document, offset) {
  const position = document.positionAt(offset);
  const selection = new vscode.Range(position, position);
  const editor = await vscode.window.showTextDocument(document, {
    viewColumn: vscode.ViewColumn.Beside, selection, preview: false
  });
  editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

const pendingCppSetup = new Map();
const refreshedCppHeaders = new WeakSet();

async function configureCppSdk(folder) {
  let sdkPath;
  for (const relative of ['sdk/include', 'include', '.tools/sdk/include']) {
    const header = vscode.Uri.joinPath(folder.uri, relative, 'declarative', 'lotml.h');
    try {
      if ((await vscode.workspace.fs.stat(header)).type & vscode.FileType.File) {
        sdkPath = '${workspaceFolder}/' + relative;
        break;
      }
    } catch (error) {
      if (error.code !== 'FileNotFound') throw error;
    }
  }
  if (!sdkPath) return;

  const normalize = value => {
    const resolved = path.normalize(value.replaceAll('${workspaceFolder}', folder.uri.fsPath));
    const result = resolved.replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? result.toLowerCase() : result;
  };
  const matchesSdk = value => normalize(value) === normalize(sdkPath);
  const propertiesUri = vscode.Uri.joinPath(folder.uri, '.vscode', 'c_cpp_properties.json');
  let needsDefault = true;
  let changed = false;
  let propertiesExists = true;
  try {
    await vscode.workspace.fs.stat(propertiesUri);
  } catch (error) {
    if (error.code !== 'FileNotFound') throw error;
    propertiesExists = false;
  }
  if (propertiesExists) {
    const document = await vscode.workspace.openTextDocument(propertiesUri);
    const version = document.version;
    const symbols = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', propertiesUri);
    const configurations = symbols?.find(symbol => symbol.name === 'configurations')?.children;
    if (!configurations?.length) throw new Error('C/C++ 구성 목록을 읽지 못했습니다.');
    needsDefault = false;
    const edit = new vscode.WorkspaceEdit();
    for (const configuration of configurations) {
      const include = configuration.children.find(symbol => symbol.name === 'includePath');
      if (!include) { needsDefault = true; continue; }
      if (include.kind !== vscode.SymbolKind.Array) continue;
      const values = include.children.filter(item => item.kind === vscode.SymbolKind.String)
        .map(item => JSON.parse(document.getText(item.range)));
      if (values.some(matchesSdk)) continue;
      if (values.includes('${default}')) { needsDefault = true; continue; }
      const last = include.children.at(-1);
      const insertion = last?.range.end ?? document.positionAt(document.offsetAt(include.range.end) - 1);
      edit.insert(propertiesUri, insertion, (last ? ', ' : '') + JSON.stringify(sdkPath));
    }
    if (edit.size) {
      if (document.isDirty || document.version !== version)
        throw new Error('C/C++ 구성 파일을 저장한 후 이벤트 코드를 다시 여세요.');
      if (!await vscode.workspace.applyEdit(edit) || !await document.save())
        throw new Error('C/C++ 구성 파일에 LotGUI SDK 경로를 저장하지 못했습니다.');
      changed = true;
    }
  }

  if (needsDefault) {
    const config = vscode.workspace.getConfiguration('C_Cpp.default', folder.uri);
    const includes = config.get('includePath') ?? ['${workspaceFolder}/**'];
    if (!includes.some(matchesSdk)) {
      await config.update('includePath', [...includes, sdkPath], vscode.ConfigurationTarget.WorkspaceFolder);
      changed = true;
    }
  }
  return { changed };
}

function ensureCppSdk(uri) {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder || !vscode.workspace.isTrusted || !vscode.extensions.getExtension('ms-vscode.cpptools')) return;
  const key = folder.uri.toString();
  if (!pendingCppSetup.has(key))
    pendingCppSetup.set(key, configureCppSdk(folder).finally(() => pendingCppSetup.delete(key)));
  return pendingCppSetup.get(key);
}

async function refreshCppHeader(document, sdkSetup) {
  if (!sdkSetup || (!sdkSetup.changed && refreshedCppHeaders.has(document))) return;
  if (vscode.workspace.getConfiguration('C_Cpp', document.uri).get('intelliSenseEngine') === 'disabled') return;
  const cpp = vscode.extensions.getExtension('ms-vscode.cpptools');
  await cpp?.activate();
  const command = 'C_Cpp.RestartIntelliSenseForFile';
  const commands = await vscode.commands.getCommands();
  // The C/C++ command applies to the active editor, so check again after activation.
  if (!commands.includes(command) || vscode.window.activeTextEditor?.document !== document) return;
  await vscode.commands.executeCommand(command);
  refreshedCppHeaders.add(document);
}

async function resolveEventBinding(document, source, binding) {
  const start = binding.index + binding[0].length;
  const symbol = /^&?\s*((?:[a-zA-Z_]\w*::)*[a-zA-Z_]\w*)(?=\s*[,;)])/.exec(source.slice(start));
  if (symbol) {
    if (!symbol[1].includes('::')) {
      const local = new RegExp('\\bvoid\\s+' + symbol[1] + '\\s*\\(').exec(source);
      if (local) return { document, offset: local.index };
    }
    const position = document.positionAt(start + symbol[0].length - 1);
    const definitions = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', document.uri, position);
    const definition = definitions?.[0];
    if (definition) {
      const implementation = await vscode.workspace.openTextDocument(definition.targetUri || definition.uri);
      const range = definition.targetSelectionRange || definition.range;
      return { document: implementation, offset: implementation.offsetAt(range.start) };
    }
  }
  return { document, offset: start };
}

async function existingHandler(document, companion, event) {
  const escaped = JSON.stringify(event).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = '(?:u8)?"' + escaped + '"';
  const match = new RegExp('\\.events\\s*(?:\\.\\s*(?:try_emplace|emplace|insert_or_assign)' +
    '\\s*\\(\\s*' + name + '\\s*,|\\[\\s*' + name + '\\s*\\]\\s*=)\\s*');
  const findBinding = source => match.exec(source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('/') ? token.replace(/[^\r\n]/g, ' ') : token));
  if (companion) {
    const source = companion.getText();
    const binding = findBinding(source);
    if (binding) return resolveEventBinding(companion, source, binding);
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder) return undefined;
  const include = new vscode.RelativePattern(folder, '**/*.{cc,cpp,cxx,h,hpp,hxx}');
  const exclude = '**/{build*,out,sdk,.git,.tools,vendor,third_party}/**';
  const uris = await vscode.workspace.findFiles(include, exclude, 1500);
  for (const uri of uris) {
    if (uri.path.endsWith('.lotml.events.h')) continue;
    const open = vscode.workspace.textDocuments.find(item => item.uri.toString() === uri.toString());
    let source;
    try {
      source = open ? open.getText() : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
    } catch {
      continue;
    }
    const binding = findBinding(source);
    if (!binding) continue;
    const target = open || await vscode.workspace.openTextDocument(uri);
    return resolveEventBinding(target, source, binding);
  }
}

async function openEventCode(document, widgetPath, requested, version, language, statusOutput) {
  if (document.version !== version) throw new Error('화면이 변경되었습니다. 위젯을 다시 선택하세요.');
  const source = document.getText();
  const root = model.parse(source);
  const clicked = model.at(root, widgetPath);
  if (!clicked) throw new Error('위젯 위치가 변경되었습니다.');
  const propertiesFor = item => model.propertiesFor(schema, item);
  let node = clicked;
  let event = eventCode.defaultEvent(node, propertiesFor(node), requested);
  // A Button or Checkbox can use another widget, such as a Label, as its caption.
  // A double-click on that caption should open its owning control's event.
  if (!event && !requested) {
    for (let depth = widgetPath.length - 1; depth >= 0; depth--) {
      const parentPath = widgetPath.slice(0, depth);
      const parent = model.at(root, parentPath);
      if (parent.type !== 'Button' && parent.type !== 'Checkbox') continue;
      node = parent;
      widgetPath = parentPath;
      event = eventCode.defaultEvent(node, propertiesFor(node));
      break;
    }
  }
  if (!event) {
    await revealOffset(document, clicked.start);
    return false;
  }
  let sdkSetup;
  if (language === 'cpp') {
    try {
      sdkSetup = await ensureCppSdk(document.uri);
    } catch (error) {
      statusOutput.appendLine('[IntelliSense] ' + (error.message || String(error)));
    }
  }
  const boundName = node.attrs[event];
  const name = boundName || eventCode.unusedEventName(root, node, event, propertiesFor);
  const layoutName = path.posix.basename(document.uri.path).replace(/\.lotml$/i, '');
  const companionUri = document.uri.with({
    path: language === 'cpp' ? document.uri.path + '.events.h' : path.posix.join(
      path.posix.dirname(document.uri.path), eventCode.companionName(layoutName, language))
  });
  let companion;
  try {
    companion = await vscode.workspace.openTextDocument(companionUri);
  } catch (error) {
    // openTextDocument may report a generic error. Verify the missing file through the filesystem.
    try {
      await vscode.workspace.fs.stat(companionUri);
      throw error;
    } catch (statError) {
      if (statError.code !== 'FileNotFound') throw statError;
    }
  }
  const openCode = async (target, offset) => {
    if (language === 'cpp' && target.languageId !== 'cpp')
      target = await vscode.languages.setTextDocumentLanguage(target, 'cpp');
    await revealOffset(target, offset);
    if (language === 'cpp') {
      void refreshCppHeader(target, sdkSetup).catch(error => {
        statusOutput.appendLine('[IntelliSense] ' + (error.message || String(error)));
      });
    }
  };
  if (language === 'cpp' && boundName) {
    const existing = await existingHandler(document, companion, name);
    if (existing) {
      await openCode(existing.document, existing.offset);
      return false;
    }
  }
  const companionVersion = companion?.version;
  const header = companion ? companion.getText() : eventCode.header(layoutName, language);
  const plan = eventCode.plan(header, name, language);
  if (document.version !== version || companion?.version !== companionVersion)
    throw new Error('화면 또는 이벤트 코드가 변경되었습니다. 위젯을 다시 선택하세요.');
  const edit = new vscode.WorkspaceEdit();
  if (!companion) {
    let contents = header;
    for (const update of [...plan.edits].reverse())
      contents = contents.slice(0, update.start) + update.text + contents.slice(update.start);
    edit.createFile(companionUri, { overwrite: false });
    edit.insert(companionUri, new vscode.Position(0, 0), contents);
  } else {
    for (const update of plan.edits)
      edit.insert(companionUri, companion.positionAt(update.start), update.text);
  }
  if (!boundName) {
    const change = model.edit(source, root, schema, { kind: 'property', path: widgetPath, name: event, value: name });
    edit.replace(document.uri, new vscode.Range(document.positionAt(change.start),
      document.positionAt(change.end)), change.text);
  }
  if (edit.size && !await vscode.workspace.applyEdit(edit))
    throw new Error('이벤트 코드와 LotML 연결을 저장하지 못했습니다.');
  await openCode(await vscode.workspace.openTextDocument(companionUri), plan.handler);
  return !boundName;
}

function activate(context) {
  const statusOutput = vscode.window.createOutputChannel('LotGUI Designer');
  context.subscriptions.push(statusOutput);

  async function createLayout(document, language) {
    let copy = false;
    if (document) {
      const choice = await vscode.window.showQuickPick([
        { label: '현재 디자인 복제', description: '현재 배치와 속성을 새 LotML 파일로 복사', copy: true },
        { label: '기본 디자인으로 시작', copy: false }
      ], { placeHolder: '새 디자인을 만드는 방법을 선택하세요.' });
      if (!choice) return;
      copy = choice.copy;
    }

    const defaultUri = document?.uri.with({ path: path.posix.join(
      path.posix.dirname(document.uri.path), copy
        ? path.posix.basename(document.uri.path).replace(/\.lotml$/i, '-copy.lotml')
        : 'new-layout.lotml') });
    const destination = await vscode.window.showSaveDialog({
      defaultUri, filters: { LotML: ['lotml'] }, saveLabel: 'LotML 파일 만들기'
    });
    if (!destination) return;
    const uri = /\.lotml$/i.test(destination.path) ? destination
      : destination.with({ path: destination.path + '.lotml' });
    const contents = Buffer.from(copy ? document.getText() : starterLayout, 'utf8');
    const edit = new vscode.WorkspaceEdit();
    edit.createFile(uri, { contents, overwrite: false });
    if (!await vscode.workspace.applyEdit(edit))
      throw new Error('LotML 파일을 만들지 못했습니다. 사용 중인 이름이라면 다른 이름을 선택하세요.');
    if (language) await context.workspaceState.update('event-language:' + uri.toString(), language);
    await vscode.commands.executeCommand('vscode.openWith', uri, viewType);
  }

  context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, {
    resolveCustomTextEditor(document, panel) {
      panel.webview.options = { enableScripts: true, localResourceRoots: [context.extensionUri] };
      panel.webview.html = html(panel.webview, context.extensionUri);
      let selected = [];
      let editing = false;
      let preview;
      let disposed = false;
      const languageKey = 'event-language:' + document.uri.toString();
      const configuredLanguage = vscode.workspace.getConfiguration('lotgui', document.uri)
        .get('eventLanguage', 'cpp');
      let language = context.workspaceState.get(languageKey, configuredLanguage);
      if (!eventLanguages.has(language)) language = 'cpp';
      const send = () => panel.webview.postMessage({
        kind: 'document', xml: document.getText(), version: document.version,
        file: path.basename(document.fileName), schema, selection: selected, language
      });
      const watcher = vscode.workspace.onDidChangeTextDocument(event => {
        if (event.contentChanges.length && !editing &&
            event.document.uri.toString() === document.uri.toString()) send();
      });
      const listener = panel.webview.onDidReceiveMessage(async message => {
        const feedback = text => panel.webview.postMessage({ kind: 'feedback', text });
        try {
          if (message.kind === 'ready') {
            await send();
          } else if (message.kind === 'eventLanguage' && eventLanguages.has(message.language)) {
            await context.workspaceState.update(languageKey, message.language);
            language = message.language;
            await send();
          } else if (message.kind === 'source') {
            await vscode.window.showTextDocument(document, vscode.ViewColumn.Beside);
          } else if (message.kind === 'newLayout') {
            await createLayout(document, language);
          } else if (message.kind === 'openEvent') {
            if (editing) throw new Error('편집을 적용하고 있습니다. 잠시 후 다시 선택하세요.');
            editing = true;
            try {
              const changed = await openEventCode(document, message.path, message.event, message.version, language, statusOutput);
              if (changed) await send();
            } finally {
              editing = false;
            }
          } else if (message.kind === 'select' && Array.isArray(message.path)) {
            selected = message.path;
          } else if (message.kind === 'edit' || message.kind === 'chooseLayout') {
            if (editing || message.version !== document.version) { await send(); return; }
            editing = true;
            try {
              let operation = message.operation;
              if (message.kind === 'chooseLayout') {
                const selectedFiles = await vscode.window.showOpenDialog({
                  defaultUri: vscode.Uri.joinPath(document.uri, '..'),
                  canSelectMany: false, filters: { LotML: ['lotml'] }, openLabel: '열 화면 지정'
                });
                if (message.version !== document.version) { await send(); return; }
                if (!selectedFiles?.length) return;
                const target = selectedFiles[0];
                const relative = path.relative(path.dirname(document.uri.fsPath), target.fsPath);
                if (target.scheme !== document.uri.scheme || target.authority !== document.uri.authority ||
                    path.isAbsolute(relative)) throw new Error('레이아웃과 같은 파일 시스템의 .lotml을 선택하세요.');
                operation = { kind: 'property', path: message.path, name: 'openLayout',
                  value: relative.split(path.sep).join('/') };
              }
              const source = document.getText();
              const change = model.edit(source, model.parse(source), schema, operation);
              if (!change) return;
              const edit = new vscode.WorkspaceEdit();
              const replace = range => edit.replace(document.uri,
                new vscode.Range(document.positionAt(range.start), document.positionAt(range.end)),
                range.text);
              replace(change);
              if (change.related) replace(change.related);
              if (!await vscode.workspace.applyEdit(edit))
                throw new Error('LotML에 편집 내용을 적용하지 못했습니다.');
              selected = change.selection;
              await send();
            } finally {
              editing = false;
            }
          } else if (message.kind === 'native') {
            if (!vscode.workspace.isTrusted)
              throw new Error('Vulkan 미리보기는 신뢰할 수 있는 작업 영역에서 실행할 수 있습니다.');
            if (preview) throw new Error('열려 있는 Vulkan 미리보기 창을 먼저 닫아 주세요.');
            const snapshotVersion = document.version;
            const size = (value, fallback, min, max) =>
              Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
            const width = size(message.width, 720, 240, 1920);
            const height = size(message.height, 530, 180, 1400);
            const exe = await previewExecutable(document.uri, context.extensionUri);
            const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lotml-preview-'));
            const targetList = path.join(directory, 'targets');
            const cleanup = () => fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
            try {
              const snapshot = await preparePreviewLayouts(document, directory);
              const { events } = snapshot;
              if (events.length > 128 || events.some(name => name.length > 256 || name.includes('\0')))
                throw new Error('미리보기가 처리할 수 있는 이벤트 이름 범위를 넘었습니다.');
              await fs.promises.writeFile(targetList, snapshot.targetList, 'utf8');
              if (disposed || preview) { await cleanup(); return; }
              const child = spawn(exe, ['--size', String(width), String(height),
                '--reveal', targetList, snapshot.file, ...events], {
                cwd: path.dirname(exe), shell: false, stdio: ['ignore', 'pipe', 'pipe']
              });
              preview = child;
              let lineBuffer = '';
              let target;
              child.stdout.setEncoding('utf8');
              child.stdout.on('data', chunk => {
                lineBuffer += chunk;
                const lines = lineBuffer.split('\n');
                lineBuffer = lines.pop();
                for (const line of lines) {
                  const message = /^LOTML_OPEN_EVENT ([0-9]+)\r?$/.exec(line);
                  if (message) target = snapshot.paths[Number(message[1])];
                  else statusOutput.appendLine(line.trimEnd());
                }
              });
              child.stderr.on('data', chunk => statusOutput.append(chunk.toString()));
              child.once('error', error => {
                feedback('Vulkan 미리보기를 열지 못했습니다. ' + error.message);
              });
              child.once('close', async code => {
                preview = undefined;
                cleanup();
                if (disposed) return;
                if (lineBuffer) statusOutput.append(lineBuffer);
                if (!code && target) {
                  try {
                    if (editing) throw new Error('편집을 적용하고 있습니다. 디자이너에서 다시 선택하세요.');
                    editing = true;
                    try {
                      const changed = await openEventCode(document, target, undefined, snapshotVersion, language, statusOutput);
                      if (changed) await send();
                    } finally {
                      editing = false;
                    }
                  } catch (error) {
                    vscode.window.showWarningMessage(error.message);
                  }
                } else if (code) {
                  feedback('Vulkan 미리보기 오류. LotGUI Designer 출력에서 자세한 내용을 확인하세요.');
                  statusOutput.show(true);
                }
              });
              await feedback('Vulkan 미리보기를 열었습니다.');
            } catch (error) {
              await cleanup();
              throw error;
            }
          }
        } catch (error) {
          await feedback(error.message || String(error));
        }
      });
      panel.onDidDispose(() => {
        disposed = true;
        if (preview) preview.kill();
        watcher.dispose();
        listener.dispose();
      });
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('lotgui.openDesigner', uri => {
    const file = uri || vscode.window.activeTextEditor?.document.uri;
    if (!file || !file.path.toLowerCase().endsWith('.lotml')) {
      return vscode.window.showInformationMessage('.lotml 파일을 선택하세요.');
    }
    return vscode.commands.executeCommand('vscode.openWith', file, viewType);
  }));
  context.subscriptions.push(vscode.commands.registerCommand('lotgui.newLayout', () => createLayout()));
}

module.exports = { activate };
