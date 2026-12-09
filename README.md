# Dart Language Support for MS Code

Full-featured Dart & Flutter language server packaged with a built-in Web Worker analyzer and optional external `dart language-server --lsp` terminal support.

## Features

- Static diagnostics (syntax/delimiters, missing semicolons, unused imports, unused locals, missing returns, unknown symbols)
- Type-aware & Flutter widget IntelliSense completions with dot-member completion and import path completion
- Hover documentation and inferred variable/member signatures
- Parameter signature help
- Go to definition, Find references, Document highlight, Hierarchical outline symbols, Rename symbol
- Inlay hints for inferred types and call-site argument names
- Quick fixes (`dart: organize imports`, remove unused imports, add semicolons, prefix unused variables)
- Document & range formatter (`dart.format.*`)
- Status bar `{Dart}` LSP controls
