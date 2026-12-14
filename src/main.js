import { window, lsp, commands, workspace } from '@mscode/api';
import { DART_WORKER_CODE } from './workerEntry.js';

const DART_LANGS = ['dart'];

const DART_CHECK_CMD =
  '(command -v dart >/dev/null 2>&1 && dart --version >/dev/null 2>&1) || ' +
  '(/usr/local/lib/dart-sdk/bin/dart --version >/dev/null 2>&1)';

const DART_POST_INSTALL = [
  'if (command -v dart >/dev/null 2>&1 && dart --version >/dev/null 2>&1) || ' +
    '(/usr/local/lib/dart-sdk/bin/dart --version >/dev/null 2>&1); then exit 0; fi; ' +
    'ARCH="$(uname -m)"; ' +
    'case "$ARCH" in ' +
      'aarch64|arm64) DART_ARCH="arm64" ;; ' +
      'x86_64|amd64) DART_ARCH="x64" ;; ' +
      'armv7l|armv8l|arm) DART_ARCH="arm" ;; ' +
      '*) echo "[Dart-ext] Unsupported CPU architecture: $ARCH" >&2; exit 1 ;; ' +
    'esac; ' +
    'echo "[Dart-ext] Installing Dart SDK (linux-$DART_ARCH)…"; ' +
    'mkdir -p /usr/local/lib /usr/local/bin && ' +
    'curl -fsSL -o /tmp/dartsdk.zip "https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-linux-${DART_ARCH}-release.zip" && ' +
    'rm -rf /usr/local/lib/dart-sdk && ' +
    'unzip -q -o /tmp/dartsdk.zip -d /usr/local/lib && ' +
    'rm -f /tmp/dartsdk.zip && ' +
    'ln -sf /usr/local/lib/dart-sdk/bin/dart /usr/local/bin/dart && ' +
    'ln -sf /usr/local/lib/dart-sdk/bin/dartaotruntime /usr/local/bin/dartaotruntime && ' +
    '/usr/local/lib/dart-sdk/bin/dart --version',
];

export function buildServerConfig() {
  return {
    packages: ['dart'],
    prootPackages: ['curl', 'unzip', 'ca-certificates', 'gcompat', 'libstdc++'],
    postInstall: [...DART_POST_INSTALL],
    checkCmd: DART_CHECK_CMD,
    serverCmd: 'sh -c \'DART_BIN="$(command -v dart || echo /usr/local/lib/dart-sdk/bin/dart)"; exec "$DART_BIN" language-server --lsp\'',
    workerCode: DART_WORKER_CODE,
    serverModeSetting: 'dart.server.mode',
    defaultMode: 'terminal',
    resolveOptions: (settings) => {
      const s = settings || {};
      return {
        hover: s['lsp.dart.enabled'] !== false,
        completion: s['lsp.dart.enabled'] !== false,
        linting: s['dart.diagnostics.enable'] !== false,
        inlayHints:
          s['dart.inlayHints.parameterNames'] !== false ||
          s['dart.inlayHints.variableTypes'] !== false,
        semanticTokens: true,
        references: true,
        documentHighlight: true,
        documentSymbol: true,
        codeActions: true,
        foldingRange: true,
        tabSize: s['dart.format.tabSize'] ?? 2,
        initializationOptions: {
          onlyAnalyzeProjectsWithOpenFiles: false,
          closingLabels: true,
          outline: true,
          flutterOutline: true,
        },
        dart: {
          lineLength: 80,
          completeFunctionCalls: s['dart.completeFunctionCalls'] !== false,
          showTodos: true,
          inlayHints: {
            parameterNames: { enabled: s['dart.inlayHints.parameterNames'] !== false ? 'all' : 'none' },
            variableTypes: { enabled: s['dart.inlayHints.variableTypes'] !== false },
          },
        },
      };
    },
  };
}

function formatDartText(source, tabSize = 2) {
  const unit = ' '.repeat(Math.max(2, tabSize));
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let indent = 0;
  const out = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (/^[}\])]/.test(trimmed)) indent = Math.max(0, indent - 1);
    out.push(unit.repeat(indent) + trimmed);
    const stripped = trimmed.replace(/\/\/.*$/, '').replace(/'[^']*'|"[^"]*"/g, '');
    const opens = (stripped.match(/[{\[(]/g) || []).length;
    const closes = (stripped.match(/[}\])]/g) || []).length;
    if (opens > closes && !/^[}\])]/.test(trimmed)) indent += opens - closes;
    else if (opens > closes && /^[}\])]/.test(trimmed)) indent += opens - closes + 1;
    else if (closes > opens && !/^[}\])]/.test(trimmed)) indent = Math.max(0, indent - (closes - opens));
  }
  return out.join('\n').trimEnd() + '\n';
}

export function activate(context) {
  const reg = lsp.registerServer(DART_LANGS, buildServerConfig());
  if (reg && typeof reg.dispose === 'function') {
    context.subscriptions.push(reg);
  } else {
    context.subscriptions.push({
      dispose: () => lsp.unregisterServer(DART_LANGS),
    });
  }

  const getStatusCfg = () => {
    const cfg = workspace.getConfiguration?.('dart');
    return {
      enabled: cfg?.get?.('statusBar.enabled', true) !== false,
      mode: cfg?.get?.('server.mode', 'web-worker') || 'web-worker',
    };
  };

  let lastState = { languageId: 'dart', state: 'ready', detail: '' };
  const initialCfg = getStatusCfg();

  const statusBar = window.statusBar?.registerItem?.({
    id: 'dart-lsp-status',
    alignment: 'right',
    priority: 88,
    icon: 'code',
    label: '{Dart}',
    when: "activeTabType == 'code' && editorLangId == 'dart'",
    hidden: !initialCfg.enabled,
    tooltip: 'Dart Language Server (Click for controls)',
    command: 'dart.lspActions',
  });
  if (statusBar) context.subscriptions.push(statusBar);

  const renderStatus = (detail) => {
    if (!statusBar?.update) return;
    const cfg = getStatusCfg();
    if (!cfg.enabled) {
      statusBar.update({ hidden: true });
      return;
    }
    const state = detail?.state || 'ready';
    if (state === 'starting') {
      statusBar.update({
        hidden: false,
        label: '{Dart} Starting…',
        icon: 'sync',
        spin: true,
        color: undefined,
        tooltip: 'Starting Dart Language Server…',
      });
    } else if (state === 'stopped') {
      statusBar.update({
        hidden: false,
        label: '{Dart} Off',
        icon: 'debug-stop',
        spin: false,
        color: undefined,
        tooltip: 'Dart Language Server Stopped (Click for options)',
      });
    } else if (state === 'error') {
      statusBar.update({
        hidden: false,
        label: '{Dart} Error',
        icon: 'error',
        spin: false,
        color: 'var(--ms-error, #f14c4c)',
        tooltip: detail?.detail || 'Dart Language Server Error',
      });
    } else {
      statusBar.update({
        hidden: false,
        label: '{Dart}',
        icon: 'code',
        spin: false,
        color: undefined,
        tooltip: detail?.detail || `Dart Language Server Ready (${cfg.mode})`,
      });
    }
  };

  const onLspStatus = (ev) => {
    const detail = ev?.detail;
    if (!detail || detail.languageId !== 'dart') return;
    lastState = detail;
    renderStatus(detail);
  };

  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.addEventListener === 'function') {
    globalThis.window.addEventListener('ms-lsp-status-changed', onLspStatus);
    context.subscriptions.push({
      dispose: () => globalThis.window.removeEventListener('ms-lsp-status-changed', onLspStatus),
    });
  }

  const cfgSub = workspace.onDidChangeConfiguration?.(() => renderStatus(lastState));
  if (cfgSub && typeof cfgSub.dispose === 'function') context.subscriptions.push(cfgSub);

  const startCmd = commands.registerCommand('dart.startServer', async () => {
    renderStatus({ languageId: 'dart', state: 'starting' });
    const r = lsp.registerServer(DART_LANGS, buildServerConfig());
    if (r && typeof r.dispose === 'function') context.subscriptions.push(r);
    try {
      await lsp.startServer?.('dart');
    } catch (_) {}
    try {
      globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-start', { detail: { langs: DART_LANGS } }));
    } catch (_) {}
    window.showInformationMessage('Dart language server starting…');
  });

  const stopCmd = commands.registerCommand('dart.stopServer', () => {
    try {
      lsp.stopServer?.('dart');
      globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-stop', { detail: { langs: DART_LANGS } }));
    } catch (_) {}
    renderStatus({ languageId: 'dart', state: 'stopped' });
    window.showInformationMessage('Dart language server stopped.');
  });

  const restartCmd = commands.registerCommand('dart.restartServer', () => {
    renderStatus({ languageId: 'dart', state: 'starting' });
    try {
      lsp.stopServer?.('dart');
      lsp.unregisterServer?.(DART_LANGS);
    } catch (_) {}
    const r = lsp.registerServer(DART_LANGS, buildServerConfig());
    if (r && typeof r.dispose === 'function') context.subscriptions.push(r);
    try {
      globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-restart', { detail: { langs: DART_LANGS } }));
    } catch (_) {}
    window.showInformationMessage('Dart language server restarting…');
  });

  const modeCmd = commands.registerCommand('dart.selectServerMode', () => {
    const cfg = workspace.getConfiguration?.('dart');
    const cur = cfg?.get?.('server.mode', 'web-worker') || 'web-worker';
    const next = cur === 'terminal' ? 'web-worker' : 'terminal';
    cfg?.update?.('server.mode', next);
    try {
      globalThis.window?.dispatchEvent?.(
        new CustomEvent('ms-lsp-restart', { detail: { langs: DART_LANGS, mode: next } }),
      );
    } catch (_) {}
    window.showInformationMessage(
      next === 'terminal'
        ? 'Dart LSP switched to Terminal mode (dart language-server --lsp).'
        : 'Dart LSP switched to Built-in Web Worker mode.',
    );
  });

  const organizeImportsCmd = commands.registerCommand('dart.organizeImports', () => {
    const editor = window.activeTextEditor;
    if (!editor?.document) return window.showErrorMessage('No active Dart file.');
    const text = editor.document.getText();
    const lines = text.split('\n');
    const importLines = [];
    const firstIdx = lines.findIndex((l) => /^\s*import\s+['"]/.test(l));
    if (firstIdx === -1) return window.showInformationMessage('No Dart imports to organize.');
    let lastIdx = firstIdx;
    for (let i = firstIdx; i < lines.length; i++) {
      if (/^\s*import\s+['"]/.test(lines[i])) {
        importLines.push(lines[i].trim());
        lastIdx = i;
      } else if (lines[i].trim() !== '') {
        break;
      }
    }
    const rank = (s) => (s.includes("'dart:") || s.includes('"dart:') ? 0 : s.includes("'package:") || s.includes('"package:') ? 1 : 2);
    const uniqueSorted = [...new Set(importLines)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    editor.edit((eb) => {
      eb.replace(firstIdx + 1, 1, lastIdx + 1, lines[lastIdx].length + 1, uniqueSorted.join('\n'));
    });
    window.showInformationMessage('Dart imports organized.');
  });

  const formatCmd = commands.registerCommand('dart.formatDocument', () => {
    const editor = window.activeTextEditor;
    if (!editor?.document) return window.showErrorMessage('No active Dart file.');
    const cfg = workspace.getConfiguration?.('dart');
    const tabSize = cfg?.get?.('format.tabSize', 2) || 2;
    const text = editor.document.getText();
    const lines = text.split('\n');
    const formatted = formatDartText(text, tabSize);
    editor.edit((eb) => {
      eb.replace(1, 1, lines.length, lines[lines.length - 1].length + 1, formatted);
    });
    window.showInformationMessage('Dart document formatted.');
  });

  const runCmd = commands.registerCommand('dart.runFile', () => {
    const editor = window.activeTextEditor;
    if (!editor) return window.showErrorMessage('No active Dart file to run.');
    const rawUri = decodeURIComponent(editor.document.uri.replace('file://', ''));
    const parts = rawUri.split('/');
    const fileName = parts.pop();
    const dir = parts.join('/');
    let terminal = window.terminals?.find((t) => t.name === 'Dart');
    if (!terminal) terminal = window.createTerminal({ name: 'Dart' });
    terminal.show();
    terminal.sendText(`clear && cd "${dir}" && dart run "${fileName}"`);
  });

  const lspActionsCmd = commands.registerCommand('dart.lspActions', async () => {
    const mode = getStatusCfg().mode;
    const picked = await window.showQuickPick?.(
      [
        { id: 'restart', label: 'Restart Dart Server', leftIcon: 'refresh', description: `Current mode: ${mode}` },
        { id: 'start', label: 'Start Dart Server', leftIcon: 'play', description: 'Start or resume Dart LSP' },
        { id: 'stop', label: 'Stop Dart Server', leftIcon: 'debug-stop', description: 'Stop active Dart LSP' },
        {
          id: 'mode',
          label: 'Switch Server Mode',
          leftIcon: 'arrow-swap',
          description: mode === 'terminal' ? 'Switch to Web Worker' : 'Switch to Terminal (dart language-server)',
        },
        { id: 'organize', label: 'Organize Imports', leftIcon: 'list-ordered', description: 'Sort Dart/Flutter imports' },
        { id: 'format', label: 'Format Document', leftIcon: 'symbol-keyword', description: 'Format active Dart file' },
        { id: 'run', label: 'Run Dart File', leftIcon: 'debug-start', description: 'Execute in terminal via dart run' },
      ],
      { placeHolder: 'Dart Language Server' },
    );
    if (!picked) return;
    const cmdMap = {
      restart: 'dart.restartServer',
      start: 'dart.startServer',
      stop: 'dart.stopServer',
      mode: 'dart.selectServerMode',
      organize: 'dart.organizeImports',
      format: 'dart.formatDocument',
      run: 'dart.runFile',
    };
    const id = cmdMap[picked.id];
    if (id) void commands.executeCommand(id);
  });

  context.subscriptions.push(
    startCmd,
    stopCmd,
    restartCmd,
    modeCmd,
    organizeImportsCmd,
    formatCmd,
    runCmd,
    lspActionsCmd,
  );
}

export function deactivate() {
  try { lsp.unregisterServer(DART_LANGS); } catch (_) {}
}
