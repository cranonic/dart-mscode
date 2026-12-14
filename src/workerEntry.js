// Self-contained Dart & Flutter JSON-RPC 2.0 Web Worker LSP Engine.
// Must NOT reference outer module imports/closures so it runs directly inside a Blob Worker.

export function dartLspWorkerMain() {
  'use strict';

  const docs = new Map(); // uri -> { uri, text, version, languageId }
  const workspaceDocs = new Map(); // uri -> text
  let settings = {
    diagnosticsEnable: true,
    unusedImports: true,
    unusedVariables: true,
    missingReturn: true,
    completeFunctionCalls: true,
    suggestWidgets: true,
    inlayParameterNames: true,
    inlayVariableTypes: true,
    formatEnable: true,
    tabSize: 2,
  };

  function post(msg) {
    self.postMessage(msg);
  }

  function sendNotification(method, params) {
    post({ jsonrpc: '2.0', method, params });
  }

  function sendResult(id, result) {
    post({ jsonrpc: '2.0', id, result });
  }

  function sendError(id, code, message) {
    post({ jsonrpc: '2.0', id, error: { code, message } });
  }

  // ── Line / Position Utilities ────────────────────────────────────────────
  function buildLineOffsets(text) {
    const offsets = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) offsets.push(i + 1);
    }
    return offsets;
  }

  function offsetToPos(offsets, offset) {
    const clamped = Math.max(0, offset);
    let lo = 0;
    let hi = offsets.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] <= clamped) lo = mid + 1;
      else hi = mid - 1;
    }
    const line = Math.max(0, hi);
    return { line, character: Math.max(0, clamped - offsets[line]) };
  }

  function posToOffset(offsets, textLength, pos) {
    const line = Math.max(0, Math.min((pos && pos.line) || 0, offsets.length - 1));
    const lineStart = offsets[line];
    const lineEnd = line + 1 < offsets.length ? offsets[line + 1] - 1 : textLength;
    return Math.min(lineStart + Math.max(0, (pos && pos.character) || 0), lineEnd);
  }

  function makeRange(offsets, start, end) {
    return {
      start: offsetToPos(offsets, start),
      end: offsetToPos(offsets, Math.max(start, end)),
    };
  }

  // ── Standard Library & Flutter Metadata ──────────────────────────────────
  const DART_KEYWORDS = [
    'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case', 'catch',
    'class', 'const', 'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic',
    'else', 'enum', 'export', 'extends', 'extension', 'external', 'factory', 'false',
    'final', 'finally', 'for', 'Function', 'get', 'hide', 'if', 'implements', 'import',
    'in', 'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'on',
    'operator', 'part', 'required', 'rethrow', 'return', 'sealed', 'set', 'show',
    'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef',
    'var', 'void', 'when', 'while', 'with', 'yield',
  ];

  const STD_TYPES = {
    String: {
      doc: 'A sequence of UTF-16 code units representing text.',
      members: [
        { label: 'length', kind: 5, detail: 'int get length', doc: 'The number of UTF-16 code units in this string.' },
        { label: 'isEmpty', kind: 5, detail: 'bool get isEmpty', doc: 'Whether this string is empty.' },
        { label: 'isNotEmpty', kind: 5, detail: 'bool get isNotEmpty', doc: 'Whether this string is not empty.' },
        { label: 'trim', kind: 2, detail: 'String trim()', insertText: 'trim()', doc: 'Removes leading and trailing whitespace.' },
        { label: 'toLowerCase', kind: 2, detail: 'String toLowerCase()', insertText: 'toLowerCase()', doc: 'Converts characters to lower case.' },
        { label: 'toUpperCase', kind: 2, detail: 'String toUpperCase()', insertText: 'toUpperCase()', doc: 'Converts characters to upper case.' },
        { label: 'split', kind: 2, detail: 'List<String> split(Pattern pattern)', insertText: 'split(${1:pattern})', params: ['Pattern pattern'], doc: 'Splits the string at matches of pattern.' },
        { label: 'contains', kind: 2, detail: 'bool contains(Pattern other, [int startIndex = 0])', insertText: 'contains(${1:other})', params: ['Pattern other', 'int startIndex = 0'], doc: 'Whether this string contains a match of other.' },
        { label: 'startsWith', kind: 2, detail: 'bool startsWith(Pattern pattern, [int index = 0])', insertText: 'startsWith(${1:pattern})', params: ['Pattern pattern', 'int index = 0'], doc: 'Whether this string starts with pattern.' },
        { label: 'endsWith', kind: 2, detail: 'bool endsWith(String other)', insertText: 'endsWith(${1:other})', params: ['String other'], doc: 'Whether this string ends with other.' },
        { label: 'replaceAll', kind: 2, detail: 'String replaceAll(Pattern from, String replace)', insertText: 'replaceAll(${1:from}, ${2:replace})', params: ['Pattern from', 'String replace'], doc: 'Replaces all substrings matching from with replace.' },
        { label: 'substring', kind: 2, detail: 'String substring(int start, [int? end])', insertText: 'substring(${1:start})', params: ['int start', 'int? end'], doc: 'Returns substring from start to end.' },
        { label: 'padLeft', kind: 2, detail: "String padLeft(int width, [String padding = ' '])", insertText: 'padLeft(${1:width})', params: ['int width', "String padding = ' '"], doc: 'Pads this string on the left.' },
      ],
    },
    List: {
      doc: 'An indexable collection of objects with a length.',
      members: [
        { label: 'length', kind: 5, detail: 'int length', doc: 'The number of objects in this list.' },
        { label: 'isEmpty', kind: 5, detail: 'bool get isEmpty', doc: 'Whether this collection has no elements.' },
        { label: 'isNotEmpty', kind: 5, detail: 'bool get isNotEmpty', doc: 'Whether this collection has at least one element.' },
        { label: 'first', kind: 5, detail: 'E get first', doc: 'Returns the first element.' },
        { label: 'last', kind: 5, detail: 'E get last', doc: 'Returns the last element.' },
        { label: 'add', kind: 2, detail: 'void add(E value)', insertText: 'add(${1:value})', params: ['E value'], doc: 'Adds value to the end of this list.' },
        { label: 'addAll', kind: 2, detail: 'void addAll(Iterable<E> iterable)', insertText: 'addAll(${1:iterable})', params: ['Iterable<E> iterable'], doc: 'Appends all objects of iterable to the end of this list.' },
        { label: 'map', kind: 2, detail: 'Iterable<T> map<T>(T Function(E e) toElement)', insertText: 'map((${1:e}) => ${2:e})', params: ['T Function(E e) toElement'], doc: 'Returns a lazy Iterable converting elements with toElement.' },
        { label: 'where', kind: 2, detail: 'Iterable<E> where(bool Function(E element) test)', insertText: 'where((${1:e}) => ${2:true})', params: ['bool Function(E element) test'], doc: 'Returns all elements that satisfy test.' },
        { label: 'forEach', kind: 2, detail: 'void forEach(void Function(E element) action)', insertText: 'forEach((${1:e}) {\n  $0\n})', params: ['void Function(E element) action'], doc: 'Invokes action on each element.' },
        { label: 'join', kind: 2, detail: "String join([String separator = ''])", insertText: "join('${1:, }')", params: ["String separator = ''"], doc: 'Converts each element to a String and concatenates them.' },
        { label: 'sort', kind: 2, detail: 'void sort([int Function(E a, E b)? compare])', insertText: 'sort()', params: ['int Function(E a, E b)? compare'], doc: 'Sorts this list according to the order specified by compare.' },
        { label: 'toList', kind: 2, detail: 'List<E> toList({bool growable = true})', insertText: 'toList()', params: ['bool growable = true'], doc: 'Creates a List containing the elements of this Iterable.' },
        { label: 'generate', kind: 2, detail: 'List<E>.generate(int length, E Function(int index) generator)', insertText: 'generate(${1:length}, (index) => ${2:index})', params: ['int length', 'E Function(int index) generator'], doc: 'Generates a list of values.' },
        { label: 'filled', kind: 2, detail: 'List<E>.filled(int length, E fill)', insertText: 'filled(${1:length}, ${2:fill})', params: ['int length', 'E fill'], doc: 'Creates a list of the given length filled with fill.' },
      ],
    },
    Map: {
      doc: 'A collection of key/value pairs, from which you retrieve a value using its associated key.',
      members: [
        { label: 'length', kind: 5, detail: 'int get length', doc: 'The number of key/value pairs in the map.' },
        { label: 'keys', kind: 5, detail: 'Iterable<K> get keys', doc: 'The keys of this map.' },
        { label: 'values', kind: 5, detail: 'Iterable<V> get values', doc: 'The values of this map.' },
        { label: 'entries', kind: 5, detail: 'Iterable<MapEntry<K, V>> get entries', doc: 'The map entries of this map.' },
        { label: 'containsKey', kind: 2, detail: 'bool containsKey(Object? key)', insertText: 'containsKey(${1:key})', params: ['Object? key'], doc: 'Whether this map contains the given key.' },
        { label: 'putIfAbsent', kind: 2, detail: 'V putIfAbsent(K key, V Function() ifAbsent)', insertText: 'putIfAbsent(${1:key}, () => ${2:value})', params: ['K key', 'V Function() ifAbsent'], doc: 'Looks up the value of key, or adds a new entry if absent.' },
        { label: 'remove', kind: 2, detail: 'V? remove(Object? key)', insertText: 'remove(${1:key})', params: ['Object? key'], doc: 'Removes key and its associated value from the map.' },
        { label: 'forEach', kind: 2, detail: 'void forEach(void Function(K key, V value) action)', insertText: 'forEach((key, value) {\n  $0\n})', params: ['void Function(K key, V value) action'], doc: 'Applies action to each key/value pair.' },
      ],
    },
    Future: {
      doc: 'An object representing a delayed computation that completes with a value or an error.',
      members: [
        { label: 'then', kind: 2, detail: 'Future<R> then<R>(FutureOr<R> Function(T value) onValue)', insertText: 'then((${1:value}) {\n  $0\n})', params: ['FutureOr<R> Function(T value) onValue'], doc: 'Registers callbacks to be called when this future completes.' },
        { label: 'catchError', kind: 2, detail: 'Future<T> catchError(Function onError)', insertText: 'catchError((error) {\n  $0\n})', params: ['Function onError'], doc: 'Handles errors emitted by this future.' },
        { label: 'whenComplete', kind: 2, detail: 'Future<T> whenComplete(FutureOr<void> Function() action)', insertText: 'whenComplete(() {\n  $0\n})', params: ['FutureOr<void> Function() action'], doc: 'Registers a function to be called when this future completes.' },
        { label: 'delayed', kind: 2, detail: 'Future<T>.delayed(Duration duration, [FutureOr<T> Function()? computation])', insertText: 'delayed(const Duration(milliseconds: ${1:300}))', params: ['Duration duration', 'FutureOr<T> Function()? computation'], doc: 'Creates a future that runs its computation after a delay.' },
        { label: 'wait', kind: 2, detail: 'Future<List<T>> wait<T>(Iterable<Future<T>> futures)', insertText: 'wait([${1}])', params: ['Iterable<Future<T>> futures'], doc: 'Waits for multiple futures to complete and collects their results.' },
        { label: 'value', kind: 2, detail: 'Future<T>.value([FutureOr<T>? value])', insertText: 'value(${1})', params: ['FutureOr<T>? value'], doc: 'Creates a future completed with value.' },
      ],
    },
    Stream: {
      doc: 'A source of asynchronous data events.',
      members: [
        { label: 'listen', kind: 2, detail: 'StreamSubscription<T> listen(void Function(T event)? onData)', insertText: 'listen((${1:event}) {\n  $0\n})', params: ['void Function(T event)? onData'], doc: 'Adds a subscription to this stream.' },
        { label: 'map', kind: 2, detail: 'Stream<S> map<S>(S Function(T event) convert)', insertText: 'map((${1:e}) => ${2:e})', params: ['S Function(T event) convert'], doc: 'Transforms each element of this stream into a new event.' },
        { label: 'where', kind: 2, detail: 'Stream<T> where(bool Function(T event) test)', insertText: 'where((${1:e}) => ${2:true})', params: ['bool Function(T event) test'], doc: 'Creates a new stream with only the events matching test.' },
        { label: 'periodic', kind: 2, detail: 'Stream<T>.periodic(Duration period, [T Function(int computationCount)? computation])', insertText: 'periodic(const Duration(seconds: ${1:1}))', params: ['Duration period', 'T Function(int)? computation'], doc: 'Creates a stream that repeatedly emits events at period intervals.' },
      ],
    },
    int: {
      doc: 'An integer number (64-bit two\'s complement on VM / double-backed on Web).',
      members: [
        { label: 'abs', kind: 2, detail: 'int abs()', insertText: 'abs()', doc: 'Returns the absolute value of this integer.' },
        { label: 'toDouble', kind: 2, detail: 'double toDouble()', insertText: 'toDouble()', doc: 'Converts this integer to a double.' },
        { label: 'toString', kind: 2, detail: 'String toString()', insertText: 'toString()', doc: 'String representation of this integer.' },
        { label: 'parse', kind: 2, detail: 'static int parse(String source, {int? radix})', insertText: 'parse(${1:source})', params: ['String source', '{int? radix}'], doc: 'Parses source as an integer literal.' },
        { label: 'tryParse', kind: 2, detail: 'static int? tryParse(String source, {int? radix})', insertText: 'tryParse(${1:source})', params: ['String source', '{int? radix}'], doc: 'Parses source as an integer or returns null.' },
      ],
    },
    double: {
      doc: 'A double-precision floating point number.',
      members: [
        { label: 'toStringAsFixed', kind: 2, detail: 'String toStringAsFixed(int fractionDigits)', insertText: 'toStringAsFixed(${1:2})', params: ['int fractionDigits'], doc: 'Returns a decimal-point string representation.' },
        { label: 'round', kind: 2, detail: 'int round()', insertText: 'round()', doc: 'Returns the integer closest to this number.' },
        { label: 'floor', kind: 2, detail: 'int floor()', insertText: 'floor()', doc: 'Returns the greatest integer no greater than this number.' },
        { label: 'ceil', kind: 2, detail: 'int ceil()', insertText: 'ceil()', doc: 'Returns the least integer no smaller than this number.' },
        { label: 'parse', kind: 2, detail: 'static double parse(String source)', insertText: 'parse(${1:source})', params: ['String source'], doc: 'Parses source as a double literal.' },
        { label: 'tryParse', kind: 2, detail: 'static double? tryParse(String source)', insertText: 'tryParse(${1:source})', params: ['String source'], doc: 'Parses source as a double or returns null.' },
      ],
    },
    DateTime: {
      doc: 'An instant in time, such as July 20, 1969, 8:18pm GMT.',
      members: [
        { label: 'now', kind: 2, detail: 'DateTime.now()', insertText: 'now()', doc: 'Constructs a DateTime instance with current local date and time.' },
        { label: 'utc', kind: 2, detail: 'DateTime.utc(int year, [int month = 1, ...])', insertText: 'utc(${1:year})', params: ['int year', 'int month = 1', 'int day = 1'], doc: 'Constructs a DateTime instance in UTC.' },
        { label: 'parse', kind: 2, detail: 'static DateTime parse(String formattedString)', insertText: 'parse(${1:formattedString})', params: ['String formattedString'], doc: 'Constructs a new DateTime instance based on formattedString.' },
        { label: 'toIso8601String', kind: 2, detail: 'String toIso8601String()', insertText: 'toIso8601String()', doc: 'Returns an ISO-8601 full-precision extended format representation.' },
      ],
    },
    Duration: {
      doc: 'A span of time, such as 27 days, 4 hours, 12 minutes, and 3 seconds.',
      members: [
        { label: 'inMilliseconds', kind: 5, detail: 'int get inMilliseconds', doc: 'The number of entire milliseconds spanned by this Duration.' },
        { label: 'inSeconds', kind: 5, detail: 'int get inSeconds', doc: 'The number of entire seconds spanned by this Duration.' },
        { label: 'inMinutes', kind: 5, detail: 'int get inMinutes', doc: 'The number of entire minutes spanned by this Duration.' },
        { label: 'zero', kind: 21, detail: 'static const Duration zero', doc: 'A Duration of length 0.' },
      ],
    },
  };

  const BUILTIN_GLOBALS = {
    print: { sig: 'void print(Object? object)', params: ['Object? object'], doc: 'Prints a string representation of the object to the console.' },
    identical: { sig: 'bool identical(Object? a, Object? b)', params: ['Object? a', 'Object? b'], doc: 'Check whether two references are to the same object.' },
    jsonEncode: { sig: 'String jsonEncode(Object? object, {Object? Function(Object? nonEncodable)? toEncodable})', params: ['Object? object'], doc: 'Converts object to a JSON string (dart:convert).' },
    jsonDecode: { sig: 'dynamic jsonDecode(String source)', params: ['String source'], doc: 'Parses the string and returns the resulting Json object (dart:convert).' },
    runApp: { sig: 'void runApp(Widget app)', params: ['Widget app'], doc: 'Inflates the given widget and attaches it to the screen.' },
    Scaffold: { sig: 'Scaffold({Key? key, PreferredSizeWidget? appBar, Widget? body, Widget? floatingActionButton})', params: ['Key? key', 'PreferredSizeWidget? appBar', 'Widget? body', 'Widget? floatingActionButton'], doc: 'Implements the basic Material Design visual layout structure.' },
    AppBar: { sig: 'AppBar({Key? key, Widget? title, List<Widget>? actions})', params: ['Key? key', 'Widget? title', 'List<Widget>? actions'], doc: 'A Material Design app bar.' },
    Text: { sig: 'Text(String data, {Key? key, TextStyle? style, TextAlign? textAlign})', params: ['String data', 'Key? key', 'TextStyle? style', 'TextAlign? textAlign'], doc: 'A run of text with a single style.' },
    Container: { sig: 'Container({Key? key, AlignmentGeometry? alignment, EdgeInsetsGeometry? padding, Color? color, Decoration? decoration, double? width, double? height, Widget? child})', params: ['Key? key', 'Widget? child'], doc: 'A convenience widget combining painting, positioning, and sizing widgets.' },
    Column: { sig: 'Column({Key? key, MainAxisAlignment mainAxisAlignment = MainAxisAlignment.start, CrossAxisAlignment crossAxisAlignment = CrossAxisAlignment.center, required List<Widget> children})', params: ['Key? key', 'MainAxisAlignment mainAxisAlignment', 'required List<Widget> children'], doc: 'A widget that displays its children in a vertical array.' },
    Row: { sig: 'Row({Key? key, MainAxisAlignment mainAxisAlignment = MainAxisAlignment.start, CrossAxisAlignment crossAxisAlignment = CrossAxisAlignment.center, required List<Widget> children})', params: ['Key? key', 'MainAxisAlignment mainAxisAlignment', 'required List<Widget> children'], doc: 'A widget that displays its children in a horizontal array.' },
    Center: { sig: 'Center({Key? key, Widget? child})', params: ['Key? key', 'Widget? child'], doc: 'A widget that centers its child within itself.' },
    ElevatedButton: { sig: 'ElevatedButton({Key? key, required VoidCallback? onPressed, required Widget? child})', params: ['Key? key', 'required VoidCallback? onPressed', 'required Widget? child'], doc: 'A Material Design elevated button.' },
    ListView: { sig: 'ListView({Key? key, ScrollPhysics? physics, List<Widget> children = const <Widget>[]})', params: ['Key? key', 'List<Widget> children'], doc: 'A scrollable list of widgets arranged linearly.' },
  };

  const KNOWN_TYPES_SET = new Set([
    'String', 'int', 'double', 'bool', 'num', 'dynamic', 'void', 'Object', 'Null', 'Never',
    'List', 'Map', 'Set', 'Iterable', 'Future', 'FutureOr', 'Stream', 'StreamSubscription',
    'Duration', 'DateTime', 'RegExp', 'Uri', 'Error', 'Exception', 'StackTrace', 'Pattern',
    'Function', 'Symbol', 'Type', 'Comparable', 'BigInt', 'RuneIterator', 'Runes',
    'StatelessWidget', 'StatefulWidget', 'State', 'BuildContext', 'Widget', 'Key',
    'Scaffold', 'AppBar', 'Text', 'Container', 'Column', 'Row', 'Center', 'Padding',
    'SizedBox', 'ElevatedButton', 'TextButton', 'IconButton', 'Icon', 'ListView', 'Stack',
    'MaterialApp', 'ThemeData', 'Color', 'Colors', 'EdgeInsets', 'BoxDecoration', 'TextStyle',
    'VoidCallback', 'ValueChanged', 'ChangeNotifier', 'ValueNotifier', 'GlobalKey',
  ]);

  const FLUTTER_WIDGETS = [
    'StatelessWidget', 'StatefulWidget', 'State', 'BuildContext', 'Widget', 'Scaffold',
    'AppBar', 'Container', 'Column', 'Row', 'Center', 'Padding', 'SizedBox', 'Text',
    'ElevatedButton', 'TextButton', 'IconButton', 'Icon', 'ListView', 'Stack', 'Expanded',
    'Flexible', 'MaterialApp', 'SafeArea', 'SingleChildScrollView', 'FloatingActionButton',
  ];

  // ── Lexer ────────────────────────────────────────────────────────────────
  function tokenizeDart(text) {
    const tokens = [];
    const n = text.length;
    let i = 0;

    while (i < n) {
      const ch = text[i];

      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i++;
        continue;
      }

      // Line comment or doc comment
      if (ch === '/' && text[i + 1] === '/') {
        const start = i;
        while (i < n && text[i] !== '\n') i++;
        tokens.push({ type: 'comment', value: text.slice(start, i), start, end: i });
        continue;
      }

      // Nested block comment
      if (ch === '/' && text[i + 1] === '*') {
        const start = i;
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          if (text[i] === '/' && text[i + 1] === '*') {
            depth++;
            i += 2;
          } else if (text[i] === '*' && text[i + 1] === '/') {
            depth--;
            i += 2;
          } else {
            i++;
          }
        }
        tokens.push({ type: 'comment', value: text.slice(start, i), start, end: i, unclosed: depth > 0 });
        continue;
      }

      // Raw string r'...' or r"..."
      if (ch === 'r' && (text[i + 1] === "'" || text[i + 1] === '"')) {
        const start = i;
        const q = text[i + 1];
        const triple = text[i + 2] === q && text[i + 3] === q;
        i += triple ? 4 : 2;
        let closed = false;
        while (i < n) {
          if (triple) {
            if (text[i] === q && text[i + 1] === q && text[i + 2] === q) {
              i += 3;
              closed = true;
              break;
            }
          } else {
            if (text[i] === '\n') break;
            if (text[i] === q) {
              i++;
              closed = true;
              break;
            }
          }
          i++;
        }
        tokens.push({ type: 'string', value: text.slice(start, i), start, end: i, unclosed: !closed });
        continue;
      }

      // Regular or triple-quoted string
      if (ch === "'" || ch === '"') {
        const start = i;
        const q = ch;
        const triple = text[i + 1] === q && text[i + 2] === q;
        i += triple ? 3 : 1;
        let closed = false;
        while (i < n) {
          if (text[i] === '\\') {
            i += 2;
            continue;
          }
          if (triple) {
            if (text[i] === q && text[i + 1] === q && text[i + 2] === q) {
              i += 3;
              closed = true;
              break;
            }
          } else {
            if (text[i] === '\n') break;
            if (text[i] === q) {
              i++;
              closed = true;
              break;
            }
          }
          i++;
        }
        tokens.push({ type: 'string', value: text.slice(start, i), start, end: i, unclosed: !closed });
        continue;
      }

      // Annotation
      if (ch === '@') {
        const start = i++;
        while (i < n && /[A-Za-z0-9_]/.test(text[i])) i++;
        tokens.push({ type: 'decorator', value: text.slice(start, i), start, end: i });
        continue;
      }

      // Number
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
        const start = i;
        if (ch === '0' && (text[i + 1] === 'x' || text[i + 1] === 'X')) {
          i += 2;
          while (i < n && /[0-9a-fA-F_]/.test(text[i])) i++;
        } else {
          while (i < n && /[0-9_]/.test(text[i])) i++;
          if (text[i] === '.' && /[0-9]/.test(text[i + 1] || '')) {
            i++;
            while (i < n && /[0-9_]/.test(text[i])) i++;
          }
          if (text[i] === 'e' || text[i] === 'E') {
            i++;
            if (text[i] === '+' || text[i] === '-') i++;
            while (i < n && /[0-9_]/.test(text[i])) i++;
          }
        }
        tokens.push({ type: 'number', value: text.slice(start, i), start, end: i });
        continue;
      }

      // Identifier / Keyword
      if (/[A-Za-z_$]/.test(ch)) {
        const start = i++;
        while (i < n && /[A-Za-z0-9_$]/.test(text[i])) i++;
        const val = text.slice(start, i);
        const type = DART_KEYWORDS.includes(val) ? 'keyword' : 'ident';
        tokens.push({ type, value: val, start, end: i });
        continue;
      }

      // Multi-char operators
      const two = text.slice(i, i + 2);
      const three = text.slice(i, i + 3);
      if (['...', '..?', '??=', '>>>', '<<=', '>>=', '~/='].includes(three)) {
        tokens.push({ type: 'punct', value: three, start: i, end: i + 3 });
        i += 3;
        continue;
      }
      if (['=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '..', '++', '--', '+=', '-=', '*=', '/=', '~/', '<<', '>>'].includes(two)) {
        tokens.push({ type: 'punct', value: two, start: i, end: i + 2 });
        i += 2;
        continue;
      }

      tokens.push({ type: 'punct', value: ch, start: i, end: i + 1 });
      i++;
    }

    return tokens;
  }

  // ── Document & Workspace Analysis ────────────────────────────────────────
  function analyzeDart(uri, text) {
    const offsets = buildLineOffsets(text);
    const allTokens = tokenizeDart(text);
    const codeTokens = allTokens.filter((t) => t.type !== 'comment');

    const diagnostics = [];
    const symbols = []; // flat declared symbols { name, kind, type, detail, start, end, bodyStart, bodyEnd, uri, container, params, doc }
    const outlineTree = [];
    const imports = []; // { path, alias, showNames, hideNames, start, end, line }
    const localVars = []; // { name, type, start, end, modifier, doc }
    const references = new Map(); // name -> [{ start, end, isDecl }]
    const blockRanges = []; // matching brace scopes { start, end }
    const comments = allTokens.filter((t) => t.type === 'comment');

    function addRef(name, start, end, isDecl) {
      if (!name || name === '_') return;
      let list = references.get(name);
      if (!list) {
        list = [];
        references.set(name, list);
      }
      list.push({ start, end, isDecl: !!isDecl });
    }

    function docBefore(offset) {
      const targetLine = offsetToPos(offsets, offset).line;
      const lines = [];
      for (let ci = comments.length - 1; ci >= 0; ci--) {
        const c = comments[ci];
        const cLine = offsetToPos(offsets, c.start).line;
        if (cLine === targetLine - 1 - lines.length && c.value.startsWith('///')) {
          lines.unshift(c.value.slice(3).trim());
        } else if (cLine < targetLine - 1 - lines.length) {
          break;
        }
      }
      return lines.join('\n');
    }

    // Check unclosed strings / comments & bracket balancing
    for (const tok of allTokens) {
      if (tok.unclosed) {
        diagnostics.push({
          severity: 1,
          source: 'dart',
          code: tok.type === 'comment' ? 'unterminated_comment' : 'unterminated_string',
          message: tok.type === 'comment' ? 'Unterminated block comment /* ... */.' : 'Unterminated string literal.',
          range: makeRange(offsets, tok.start, tok.end),
        });
      }
      if (tok.type === 'ident') {
        addRef(tok.value, tok.start, tok.end, false);
      }
    }

    const bracketStack = [];
    const pairs = { '{': '}', '(': ')', '[': ']' };
    const closingOf = { '}': '{', ')': '(', ']': '[' };
    const matchingClosingIndex = new Map();

    for (let idx = 0; idx < codeTokens.length; idx++) {
      const t = codeTokens[idx];
      if (t.type === 'punct' && pairs[t.value]) {
        bracketStack.push({ ch: t.value, tok: t, idx });
      } else if (t.type === 'punct' && closingOf[t.value]) {
        const expected = closingOf[t.value];
        const top = bracketStack[bracketStack.length - 1];
        if (top && top.ch === expected) {
          bracketStack.pop();
          matchingClosingIndex.set(top.idx, idx);
          if (expected === '{') {
            blockRanges.push({ start: top.tok.start, end: t.end });
          }
        } else {
          diagnostics.push({
            severity: 1,
            source: 'dart',
            code: 'unexpected_token',
            message: "Unexpected closing '" + t.value + "'.",
            range: makeRange(offsets, t.start, t.end),
          });
        }
      }
    }
    for (const unclosed of bracketStack) {
      diagnostics.push({
        severity: 1,
        source: 'dart',
        code: 'unclosed_delimiter',
        message: "Expected matching '" + pairs[unclosed.ch] + "' for '" + unclosed.ch + "'.",
        range: makeRange(offsets, unclosed.tok.start, unclosed.tok.end),
      });
    }

    // Parse declarations & imports sequentially using token index
    const TYPE_MODIFIERS = new Set(['final', 'const', 'late', 'var']);
    const DECL_MODIFIERS = new Set(['abstract', 'base', 'sealed', 'interface', 'final', 'external', 'static', 'override']);

    function readTypeTokens(startIdx) {
      let i = startIdx;
      const parts = [];
      let genericDepth = 0;
      while (i < codeTokens.length) {
        const v = codeTokens[i].value;
        if (parts.length === 0) {
          if (codeTokens[i].type === 'ident' || v === 'void' || v === 'dynamic' || v === 'Function') {
            parts.push(v);
            i++;
            if (codeTokens[i] && codeTokens[i].value === '<') {
              genericDepth = 1;
              parts.push('<');
              i++;
              while (i < codeTokens.length && genericDepth > 0) {
                const gv = codeTokens[i].value;
                parts.push(gv);
                if (gv === '<') genericDepth++;
                else if (gv === '>') genericDepth--;
                i++;
              }
            }
            if (codeTokens[i] && codeTokens[i].value === '?') {
              parts.push('?');
              i++;
            }
            if (codeTokens[i] && codeTokens[i].value === '.') {
              parts.push('.');
              i++;
              continue;
            }
            break;
          }
          break;
        } else {
          if (codeTokens[i].type === 'ident') {
            parts.push(v);
            i++;
            if (codeTokens[i] && codeTokens[i].value === '?') {
              parts.push('?');
              i++;
            }
          }
          break;
        }
      }
      return { typeStr: parts.join(''), nextIdx: i };
    }

    function parseParamList(parenOpenIdx) {
      const parenCloseIdx = matchingClosingIndex.get(parenOpenIdx);
      if (parenCloseIdx == null) return { params: [], paramNames: [], nextIdx: parenOpenIdx + 1 };
      const raw = text.slice(codeTokens[parenOpenIdx].start + 1, codeTokens[parenCloseIdx].start).trim();
      const params = [];
      const paramNames = [];
      if (raw) {
        let depth = 0;
        let cur = '';
        for (let k = 0; k < raw.length; k++) {
          const c = raw[k];
          if (c === '<' || c === '(' || c === '[' || c === '{') depth++;
          else if (c === '>' || c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
          if (c === ',' && depth === 0) {
            if (cur.trim()) params.push(cur.trim());
            cur = '';
          } else {
            cur += c;
          }
        }
        if (cur.trim()) params.push(cur.trim());
      }
      for (const p of params) {
        const cleaned = p.replace(/^[\[{]+|[\]}]+$/g, '').replace(/=.*$/, '').trim();
        const m = cleaned.match(/(?:this\.|super\.)?([A-Za-z_$][A-Za-z0-9_$]*)$/);
        if (m) paramNames.push(m[1]);
      }
      return { params, paramNames, nextIdx: parenCloseIdx + 1 };
    }

    function findStatementEnd(fromIdx, stopAtBrace) {
      let depth = 0;
      for (let i = fromIdx; i < codeTokens.length; i++) {
        const v = codeTokens[i].value;
        if (v === '(' || v === '[' || v === '{') depth++;
        else if (v === ')' || v === ']' || v === '}') {
          if (depth === 0 && stopAtBrace) return i;
          depth = Math.max(0, depth - 1);
        } else if (v === ';' && depth === 0) {
          return i + 1;
        }
      }
      return codeTokens.length;
    }

    function scanBlock(startIdx, endIdx, containerClass, parentOutlineChildren) {
      let i = startIdx;
      while (i < endIdx) {
        const tok = codeTokens[i];

        // Skip annotations like @override
        if (tok.type === 'decorator') {
          i++;
          if (codeTokens[i] && codeTokens[i].value === '(') {
            i = (matchingClosingIndex.get(i) ?? i) + 1;
          }
          continue;
        }

        // import directive
        if (tok.value === 'import' && !containerClass && codeTokens[i + 1] && codeTokens[i + 1].type === 'string') {
          const strTok = codeTokens[i + 1];
          const importPath = strTok.value.replace(/^r?(['"])(.*)\1$/, '$2');
          let j = i + 2;
          let alias = null;
          const showNames = [];
          const hideNames = [];
          while (j < endIdx && codeTokens[j].value !== ';') {
            if (codeTokens[j].value === 'as' && codeTokens[j + 1]) {
              alias = codeTokens[j + 1].value;
              addRef(alias, codeTokens[j + 1].start, codeTokens[j + 1].end, true);
              j += 2;
            } else if (codeTokens[j].value === 'show') {
              j++;
              while (j < endIdx && codeTokens[j].type === 'ident') {
                showNames.push(codeTokens[j].value);
                j++;
                if (codeTokens[j] && codeTokens[j].value === ',') j++;
              }
            } else if (codeTokens[j].value === 'hide') {
              j++;
              while (j < endIdx && codeTokens[j].type === 'ident') {
                hideNames.push(codeTokens[j].value);
                j++;
                if (codeTokens[j] && codeTokens[j].value === ',') j++;
              }
            } else {
              j++;
            }
          }
          const stmtEnd = codeTokens[j] && codeTokens[j].value === ';' ? codeTokens[j].end : strTok.end;
          if (!codeTokens[j] || codeTokens[j].value !== ';') {
            diagnostics.push({
              severity: 1,
              source: 'dart',
              code: 'missing_semicolon',
              message: "Expected ';' after import directive.",
              range: makeRange(offsets, strTok.end, strTok.end),
            });
          }
          imports.push({
            path: importPath,
            alias,
            showNames,
            hideNames,
            start: tok.start,
            end: stmtEnd,
            line: offsetToPos(offsets, tok.start).line,
          });
          i = j + 1;
          continue;
        }

        // class / mixin / enum / extension declaration
        let modIdx = i;
        while (modIdx < endIdx && DECL_MODIFIERS.has(codeTokens[modIdx].value)) modIdx++;
        const declTok = codeTokens[modIdx];
        if (
          declTok &&
          (declTok.value === 'class' || declTok.value === 'mixin' || declTok.value === 'enum' || declTok.value === 'extension')
        ) {
          let nameTok = codeTokens[modIdx + 1];
          if (declTok.value === 'extension' && nameTok && nameTok.value === 'on') {
            nameTok = codeTokens[modIdx + 2];
          }
          const name = nameTok ? nameTok.value : 'Anonymous';
          let braceIdx = modIdx + 1;
          while (braceIdx < endIdx && codeTokens[braceIdx].value !== '{' && codeTokens[braceIdx].value !== ';') {
            braceIdx++;
          }
          const closeBraceIdx = matchingClosingIndex.get(braceIdx);
          const endOffset = closeBraceIdx != null ? codeTokens[closeBraceIdx].end : (codeTokens[braceIdx]?.end ?? declTok.end);
          const kindNum = declTok.value === 'enum' ? 10 : declTok.value === 'mixin' ? 11 : 5;
          const doc = docBefore(codeTokens[i].start);

          const sym = {
            name,
            kind: kindNum,
            declKind: declTok.value,
            type: name,
            detail: declTok.value + ' ' + name,
            start: nameTok ? nameTok.start : declTok.start,
            end: nameTok ? nameTok.end : declTok.end,
            rangeStart: codeTokens[i].start,
            rangeEnd: endOffset,
            uri,
            container: containerClass || null,
            doc,
            members: [],
          };
          symbols.push(sym);
          if (nameTok) addRef(name, nameTok.start, nameTok.end, true);

          const outlineNode = {
            name,
            detail: declTok.value,
            kind: kindNum,
            range: makeRange(offsets, codeTokens[i].start, endOffset),
            selectionRange: makeRange(offsets, sym.start, sym.end),
            children: [],
          };
          parentOutlineChildren.push(outlineNode);

          if (closeBraceIdx != null) {
            if (declTok.value === 'enum') {
              // Capture enum constants up to ';' or '}'
              let ei = braceIdx + 1;
              while (ei < closeBraceIdx && codeTokens[ei].value !== ';') {
                if (codeTokens[ei].type === 'ident') {
                  const eTok = codeTokens[ei];
                  symbols.push({
                    name: eTok.value,
                    kind: 22,
                    type: name,
                    detail: name + '.' + eTok.value,
                    start: eTok.start,
                    end: eTok.end,
                    uri,
                    container: name,
                  });
                  outlineNode.children.push({
                    name: eTok.value,
                    kind: 22,
                    range: makeRange(offsets, eTok.start, eTok.end),
                    selectionRange: makeRange(offsets, eTok.start, eTok.end),
                  });
                  sym.members.push({ label: eTok.value, kind: 22, detail: name + '.' + eTok.value });
                  addRef(eTok.value, eTok.start, eTok.end, true);
                  if (codeTokens[ei + 1] && codeTokens[ei + 1].value === '(') {
                    ei = (matchingClosingIndex.get(ei + 1) ?? ei + 1);
                  }
                }
                ei++;
              }
            } else {
              scanBlock(braceIdx + 1, closeBraceIdx, name, outlineNode.children);
            }
            i = closeBraceIdx + 1;
            continue;
          }
        }

        // Constructor inside class: ClassName(...) or ClassName.named(...)
        if (
          containerClass &&
          tok.type === 'ident' &&
          tok.value === containerClass &&
          codeTokens[i + 1] &&
          (codeTokens[i + 1].value === '(' || (codeTokens[i + 1].value === '.' && codeTokens[i + 3]?.value === '('))
        ) {
          let ctorName = containerClass;
          let openParenIdx = i + 1;
          let selEnd = tok.end;
          if (codeTokens[i + 1].value === '.') {
            ctorName = containerClass + '.' + codeTokens[i + 2].value;
            openParenIdx = i + 3;
            selEnd = codeTokens[i + 2].end;
          }
          const { params, nextIdx } = parseParamList(openParenIdx);
          let endIdxStmt = nextIdx;
          if (codeTokens[nextIdx] && codeTokens[nextIdx].value === ':') {
            while (endIdxStmt < endIdx && codeTokens[endIdxStmt].value !== '{' && codeTokens[endIdxStmt].value !== ';') endIdxStmt++;
          }
          if (codeTokens[endIdxStmt]?.value === '{' && matchingClosingIndex.get(endIdxStmt) != null) {
            endIdxStmt = matchingClosingIndex.get(endIdxStmt) + 1;
          } else if (codeTokens[endIdxStmt]?.value === ';') {
            endIdxStmt++;
          }
          parentOutlineChildren.push({
            name: ctorName + '(' + params.join(', ') + ')',
            kind: 9,
            range: makeRange(offsets, tok.start, codeTokens[Math.max(i, endIdxStmt - 1)].end),
            selectionRange: makeRange(offsets, tok.start, selEnd),
          });
          symbols.push({
            name: ctorName,
            kind: 9,
            type: containerClass,
            detail: ctorName + '(' + params.join(', ') + ')',
            params,
            start: tok.start,
            end: selEnd,
            uri,
            container: containerClass,
            doc: docBefore(tok.start),
          });
          i = Math.max(i + 1, endIdxStmt);
          continue;
        }

        // Variable / Field / Method / Function declaration
        let cursor = i;
        let isStatic = false;
        let modifier = null;
        while (cursor < endIdx && (tokIsModifier(codeTokens[cursor]) || codeTokens[cursor].value === 'external')) {
          if (codeTokens[cursor].value === 'static') isStatic = true;
          if (TYPE_MODIFIERS.has(codeTokens[cursor].value)) modifier = codeTokens[cursor].value;
          cursor++;
        }

        // var / final / const declaration
        if (modifier && codeTokens[cursor] && codeTokens[cursor].type === 'ident') {
          const maybeNext = codeTokens[cursor + 1];
          // Untyped variable: final x = ...;
          if (maybeNext && (maybeNext.value === '=' || maybeNext.value === ';' || maybeNext.value === ',')) {
            const varTok = codeTokens[cursor];
            const inferred = inferExpressionType(cursor + 2, endIdx);
            const sym = {
              name: varTok.value,
              kind: containerClass ? 8 : 13,
              type: inferred || 'dynamic',
              modifier,
              isStatic,
              detail: modifier + ' ' + (inferred || 'dynamic') + ' ' + varTok.value,
              start: varTok.start,
              end: varTok.end,
              uri,
              container: containerClass || null,
              doc: docBefore(codeTokens[i].start),
            };
            symbols.push(sym);
            localVars.push(sym);
            addRef(varTok.value, varTok.start, varTok.end, true);
            parentOutlineChildren.push({
              name: varTok.value,
              detail: inferred || modifier,
              kind: containerClass ? 8 : 13,
              range: makeRange(offsets, codeTokens[i].start, varTok.end),
              selectionRange: makeRange(offsets, varTok.start, varTok.end),
            });
            i = findStatementEnd(cursor + 1, true);
            continue;
          }
        }

        // Typed variable, function, getter, or method
        const parsedType = readTypeTokens(cursor);
        if (parsedType.typeStr && codeTokens[parsedType.nextIdx]) {
          const nextTok = codeTokens[parsedType.nextIdx];
          // Getter: Type get name => ...
          if (nextTok.value === 'get' && codeTokens[parsedType.nextIdx + 1]?.type === 'ident') {
            const gTok = codeTokens[parsedType.nextIdx + 1];
            const sym = {
              name: gTok.value,
              kind: 6,
              type: parsedType.typeStr,
              detail: parsedType.typeStr + ' get ' + gTok.value,
              start: gTok.start,
              end: gTok.end,
              uri,
              container: containerClass || null,
              doc: docBefore(codeTokens[i].start),
            };
            symbols.push(sym);
            addRef(gTok.value, gTok.start, gTok.end, true);
            parentOutlineChildren.push({
              name: gTok.value,
              detail: 'get -> ' + parsedType.typeStr,
              kind: 7,
              range: makeRange(offsets, codeTokens[i].start, gTok.end),
              selectionRange: makeRange(offsets, gTok.start, gTok.end),
            });
            i = findStatementEnd(parsedType.nextIdx + 2, true);
            continue;
          }

          if (nextTok.type === 'ident' && !DART_KEYWORDS.includes(nextTok.value)) {
            let afterNameIdx = parsedType.nextIdx + 1;
            // Generic function/method params <T>
            if (codeTokens[afterNameIdx] && codeTokens[afterNameIdx].value === '<') {
              let gd = 1;
              afterNameIdx++;
              while (afterNameIdx < endIdx && gd > 0) {
                if (codeTokens[afterNameIdx].value === '<') gd++;
                else if (codeTokens[afterNameIdx].value === '>') gd--;
                afterNameIdx++;
              }
            }
            const afterTok = codeTokens[afterNameIdx];
            if (afterTok && afterTok.value === '(') {
              // Function or method declaration!
              const { params, paramNames, nextIdx } = parseParamList(afterNameIdx);
              let bodyCheck = nextIdx;
              while (
                bodyCheck < endIdx &&
                (codeTokens[bodyCheck].value === 'async' ||
                  codeTokens[bodyCheck].value === 'sync' ||
                  codeTokens[bodyCheck].value === '*')
              ) {
                bodyCheck++;
              }
              let fnEndOffset = codeTokens[Math.max(afterNameIdx, nextIdx - 1)].end;
              let bodyOpenIdx = -1;
              let bodyCloseIdx = -1;
              if (codeTokens[bodyCheck] && codeTokens[bodyCheck].value === '{') {
                bodyOpenIdx = bodyCheck;
                bodyCloseIdx = matchingClosingIndex.get(bodyOpenIdx) ?? -1;
                if (bodyCloseIdx !== -1) fnEndOffset = codeTokens[bodyCloseIdx].end;
              } else if (codeTokens[bodyCheck] && codeTokens[bodyCheck].value === '=>') {
                const arrowEnd = findStatementEnd(bodyCheck + 1, true);
                fnEndOffset = codeTokens[Math.max(bodyCheck, arrowEnd - 1)].end;
              }

              // Disambiguate call vs declaration: declaration has '{', '=>', or valid top-level/class return type followed by ';'
              const isDecl =
                (codeTokens[bodyCheck] &&
                  (codeTokens[bodyCheck].value === '{' ||
                    codeTokens[bodyCheck].value === '=>' ||
                    codeTokens[bodyCheck].value === ';')) ||
                containerClass != null;

              if (isDecl && bodyCheck > nextIdx - 1) {
                const sig =
                  parsedType.typeStr + ' ' + nextTok.value + '(' + params.join(', ') + ')';
                const kindNum = containerClass ? 6 : 12;
                const sym = {
                  name: nextTok.value,
                  kind: kindNum,
                  returnType: parsedType.typeStr,
                  type: parsedType.typeStr,
                  params,
                  paramNames,
                  detail: sig,
                  start: nextTok.start,
                  end: nextTok.end,
                  uri,
                  container: containerClass || null,
                  doc: docBefore(codeTokens[i].start),
                };
                symbols.push(sym);
                addRef(nextTok.value, nextTok.start, nextTok.end, true);

                // Register parameters as known symbols inside function scope
                for (const pName of paramNames) {
                  addRef(pName, nextTok.start, nextTok.end, true);
                }

                const outlineNode = {
                  name: nextTok.value,
                  detail: parsedType.typeStr,
                  kind: kindNum,
                  range: makeRange(offsets, codeTokens[i].start, fnEndOffset),
                  selectionRange: makeRange(offsets, nextTok.start, nextTok.end),
                  children: [],
                };
                parentOutlineChildren.push(outlineNode);

                // Check missing return statement in non-void typed block functions
                if (
                  settings.missingReturn &&
                  bodyOpenIdx !== -1 &&
                  bodyCloseIdx !== -1 &&
                  parsedType.typeStr !== 'void' &&
                  parsedType.typeStr !== 'Future<void>' &&
                  parsedType.typeStr !== 'dynamic'
                ) {
                  let hasReturn = false;
                  for (let bi = bodyOpenIdx + 1; bi < bodyCloseIdx; bi++) {
                    if (codeTokens[bi].value === 'return' || codeTokens[bi].value === 'throw') {
                      hasReturn = true;
                      break;
                    }
                  }
                  if (!hasReturn) {
                    diagnostics.push({
                      severity: 2,
                      source: 'dart',
                      code: 'body_might_complete_normally',
                      message:
                        "The body might complete normally, causing 'null' to be returned, but the return type '" +
                        parsedType.typeStr +
                        "' is a potentially non-nullable type.",
                      range: makeRange(offsets, nextTok.start, nextTok.end),
                    });
                  }
                }

                if (bodyOpenIdx !== -1 && bodyCloseIdx !== -1) {
                  scanBlock(bodyOpenIdx + 1, bodyCloseIdx, null, outlineNode.children);
                  i = bodyCloseIdx + 1;
                  continue;
                }
                i = findStatementEnd(bodyCheck, true);
                continue;
              }
            } else if (afterTok && (afterTok.value === '=' || afterTok.value === ';')) {
              // Typed variable / field: String name = ...;
              const sym = {
                name: nextTok.value,
                kind: containerClass ? 8 : 13,
                type: parsedType.typeStr,
                modifier,
                isStatic,
                detail: parsedType.typeStr + ' ' + nextTok.value,
                start: nextTok.start,
                end: nextTok.end,
                uri,
                container: containerClass || null,
                doc: docBefore(codeTokens[i].start),
              };
              symbols.push(sym);
              if (!containerClass) localVars.push(sym);
              addRef(nextTok.value, nextTok.start, nextTok.end, true);
              parentOutlineChildren.push({
                name: nextTok.value,
                detail: parsedType.typeStr,
                kind: containerClass ? 8 : 13,
                range: makeRange(offsets, codeTokens[i].start, nextTok.end),
                selectionRange: makeRange(offsets, nextTok.start, nextTok.end),
              });
              i = findStatementEnd(afterNameIdx, true);
              continue;
            }
          }
        }

        i++;
      }
    }

    function tokIsModifier(t) {
      return t && (TYPE_MODIFIERS.has(t.value) || DECL_MODIFIERS.has(t.value));
    }

    function inferExpressionType(idx, limit) {
      if (idx >= limit || !codeTokens[idx]) return null;
      const t = codeTokens[idx];
      if (t.type === 'string') return 'String';
      if (t.type === 'number') return t.value.includes('.') ? 'double' : 'int';
      if (t.value === 'true' || t.value === 'false') return 'bool';
      if (t.value === '[' || (t.value === 'const' && codeTokens[idx + 1]?.value === '[')) return 'List';
      if (t.value === '{' || (t.value === 'const' && codeTokens[idx + 1]?.value === '{')) return 'Map';
      let probe = t.value === 'const' ? idx + 1 : idx;
      if (codeTokens[probe]?.value === '<') {
        let depth = 1;
        let hasCommaAtTop = false;
        let p = probe + 1;
        while (p < limit && depth > 0) {
          if (codeTokens[p].value === '<') depth++;
          else if (codeTokens[p].value === '>') depth--;
          else if (codeTokens[p].value === ',' && depth === 1) hasCommaAtTop = true;
          p++;
        }
        if (codeTokens[p]?.value === '[') return 'List';
        if (codeTokens[p]?.value === '{') return hasCommaAtTop ? 'Map' : 'Set';
      }
      if (t.value === 'const' && codeTokens[idx + 1]?.type === 'ident') return codeTokens[idx + 1].value;
      if (t.type === 'ident' && /^[A-Z]/.test(t.value)) return t.value;
      return null;
    }

    scanBlock(0, codeTokens.length, null, outlineTree);

    // Attach class members to their class symbols
    const classMap = new Map();
    for (const sym of symbols) {
      if (sym.declKind) classMap.set(sym.name, sym);
    }
    for (const sym of symbols) {
      if (sym.container && classMap.has(sym.container) && sym.name !== sym.container) {
        const cls = classMap.get(sym.container);
        if (!cls.members.some((m) => m.label === sym.name)) {
          cls.members.push({
            label: sym.name,
            kind: sym.kind === 6 ? 2 : 5,
            detail: sym.detail,
            params: sym.params,
            doc: sym.doc,
          });
        }
      }
    }

    // Check missing semicolons line by line using raw lines & codeTokens
    const lines = text.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const lineStr = lines[li];
      const lineStartOffset = offsets[li];
      const trimmed = lineStr.replace(/\/\/.*$/, '').trim();
      if (!trimmed) continue;
      if (/^(return|break|continue|throw|import|export|part|typedef)\b/.test(trimmed)) {
        // Only check single-line statements with balanced parens/brackets on the line
        let bal = 0;
        let inQ = null;
        for (let ci = 0; ci < trimmed.length; ci++) {
          const ch = trimmed[ci];
          if (inQ) {
            if (ch === '\\') ci++;
            else if (ch === inQ) inQ = null;
          } else {
            if (ch === "'" || ch === '"') inQ = ch;
            else if (ch === '(' || ch === '[' || ch === '{') bal++;
            else if (ch === ')' || ch === ']' || ch === '}') bal--;
          }
        }
        const lastCh = trimmed[trimmed.length - 1];
        if (bal === 0 && !inQ && lastCh !== ';' && lastCh !== '{' && lastCh !== ',' && lastCh !== ':') {
          const colEnd = lineStr.replace(/\/\/.*$/, '').trimEnd().length;
          diagnostics.push({
            severity: 1,
            source: 'dart',
            code: 'expected_token',
            message: "Expected to find ';'.",
            range: makeRange(offsets, lineStartOffset + colEnd, lineStartOffset + colEnd),
          });
        }
      }
    }

    // Unused imports & unused local variables
    if (settings.unusedImports) {
      const seenPaths = new Map();
      for (const imp of imports) {
        if (seenPaths.has(imp.path)) {
          diagnostics.push({
            severity: 2,
            source: 'dart',
            code: 'duplicate_import',
            tags: [1],
            message: "Duplicate import '" + imp.path + "'.",
            range: makeRange(offsets, imp.start, imp.end),
          });
        } else {
          seenPaths.set(imp.path, true);
        }
        if (imp.alias) {
          const refs = references.get(imp.alias) || [];
          const usages = refs.filter((r) => !r.isDecl);
          if (usages.length === 0) {
            diagnostics.push({
              severity: 2,
              source: 'dart',
              code: 'unused_import',
              tags: [1],
              message: "Unused import: '" + imp.path + "'.",
              range: makeRange(offsets, imp.start, imp.end),
            });
          }
        } else if (imp.showNames.length > 0) {
          const anyUsed = imp.showNames.some((n) => (references.get(n) || []).some((r) => !r.isDecl));
          if (!anyUsed) {
            diagnostics.push({
              severity: 2,
              source: 'dart',
              code: 'unused_import',
              tags: [1],
              message: "Unused import: '" + imp.path + "'.",
              range: makeRange(offsets, imp.start, imp.end),
            });
          }
        } else if (imp.path.startsWith('package:') || imp.path.endsWith('.dart')) {
          // Check whether any symbol or file prefix is referenced
          const base = imp.path.split('/').pop().replace(/\.dart$/, '');
          const baseCamel = base.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
          const hasAnyWsHit = text.length > imp.end && !imp.path.startsWith('package:flutter/material.dart');
          if (hasAnyWsHit && imp.path.startsWith('./')) {
            // Check symbols declared inside workspace target if known
            let usedFromTarget = true;
            for (const [wsUri, wsText] of workspaceDocs.entries()) {
              if (wsUri.endsWith('/' + imp.path.replace(/^\.\//, ''))) {
                const wsClasses = [...wsText.matchAll(/\b(?:class|enum|mixin)\s+([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
                const wsFns = [...wsText.matchAll(/\b([a-z_][A-Za-z0-9_]*)\s*\(/g)].map((m) => m[1]);
                const exported = [...wsClasses, ...wsFns];
                if (exported.length > 0) {
                  usedFromTarget = exported.some((n) => (references.get(n) || []).length > 0);
                }
                break;
              }
            }
            if (!usedFromTarget && baseCamel) {
              diagnostics.push({
                severity: 2,
                source: 'dart',
                code: 'unused_import',
                tags: [1],
                message: "Unused import: '" + imp.path + "'.",
                range: makeRange(offsets, imp.start, imp.end),
              });
            }
          }
        }
      }
    }

    if (settings.unusedVariables) {
      for (const v of localVars) {
        if (v.name.startsWith('_')) continue;
        const refs = references.get(v.name) || [];
        const usages = refs.filter((r) => !r.isDecl && r.start !== v.start);
        if (usages.length === 0) {
          diagnostics.push({
            severity: 2,
            source: 'dart',
            code: 'unused_local_variable',
            tags: [1],
            message: "The value of the local variable '" + v.name + "' isn't used.",
            range: makeRange(offsets, v.start, v.end),
          });
        }
      }
    }

    return {
      uri,
      text,
      offsets,
      allTokens,
      codeTokens,
      diagnostics: settings.diagnosticsEnable ? diagnostics : [],
      symbols,
      outlineTree,
      imports,
      localVars,
      references,
      blockRanges,
      comments,
    };
  }

  function analyzeAndPublish(uri) {
    const doc = docs.get(uri);
    if (!doc) return;
    const analysis = analyzeDart(uri, doc.text);
    doc.analysis = analysis;
    sendNotification('textDocument/publishDiagnostics', {
      uri,
      diagnostics: analysis.diagnostics,
    });
  }

  function getAnalysis(uri) {
    const doc = docs.get(uri);
    if (!doc) return null;
    if (!doc.analysis) doc.analysis = analyzeDart(uri, doc.text);
    return doc.analysis;
  }

  function wordAtOffset(text, offset) {
    let start = offset;
    let end = offset;
    while (start > 0 && /[A-Za-z0-9_$]/.test(text[start - 1])) start--;
    while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end++;
    return { word: text.slice(start, end), start, end };
  }

  function resolveSymbolType(analysis, receiverName) {
    if (STD_TYPES[receiverName]) return receiverName;
    for (const sym of analysis.symbols) {
      if (sym.name === receiverName) {
        const cleanType = (sym.type || sym.returnType || '').replace(/[<|?].*$/, '');
        if (cleanType) return cleanType;
      }
    }
    return null;
  }

  // ── LSP Handlers ─────────────────────────────────────────────────────────
  function handleCompletion(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return { isIncomplete: false, items: [] };

    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const before = analysis.text.slice(0, offset);

    // 1. Inside import string literal
    const importMatch = before.match(/\bimport\s+['"]([^'"]*)$/);
    if (importMatch) {
      const items = [
        'dart:async', 'dart:collection', 'dart:convert', 'dart:core',
        'dart:io', 'dart:math', 'dart:typed_data',
        'package:flutter/material.dart', 'package:flutter/widgets.dart',
        'package:flutter/cupertino.dart',
      ].map((p) => ({ label: p, kind: 17, detail: 'Dart library URI' }));
      for (const wsUri of workspaceDocs.keys()) {
        if (wsUri !== uri && wsUri.endsWith('.dart')) {
          const fname = wsUri.split('/').pop();
          items.push({ label: fname, kind: 17, detail: 'Workspace Dart file' });
        }
      }
      return { isIncomplete: false, items };
    }

    // 2. Dot member completion: receiver.prefix
    const dotMatch = before.match(/([A-Za-z_$][A-Za-z0-9_$]*)\s*\.\s*([A-Za-z0-9_$]*)$/);
    if (dotMatch) {
      const receiver = dotMatch[1];
      const items = [];
      const resolvedType = resolveSymbolType(analysis, receiver);

      if (resolvedType && STD_TYPES[resolvedType]) {
        for (const m of STD_TYPES[resolvedType].members) {
          items.push({
            label: m.label,
            kind: m.kind,
            detail: m.detail,
            documentation: m.doc ? { kind: 'markdown', value: m.doc } : undefined,
            insertText: settings.completeFunctionCalls && m.insertText ? m.insertText : m.label,
            insertTextFormat: settings.completeFunctionCalls && m.insertText ? 2 : 1,
          });
        }
      }

      // Check user class members
      const allSyms = [...analysis.symbols];
      for (const [wsUri, wsText] of workspaceDocs.entries()) {
        if (wsUri !== uri && wsUri.endsWith('.dart')) {
          allSyms.push(...analyzeDart(wsUri, wsText).symbols);
        }
      }
      const clsSym = allSyms.find((s) => s.name === (resolvedType || receiver) && s.members);
      if (clsSym && Array.isArray(clsSym.members)) {
        for (const m of clsSym.members) {
          items.push({
            label: m.label,
            kind: m.kind || 2,
            detail: m.detail,
            documentation: m.doc ? { kind: 'markdown', value: m.doc } : undefined,
          });
        }
      }
      return { isIncomplete: false, items };
    }

    // 3. General completions: file + workspace symbols, stdlib, keywords, Flutter widgets
    const items = [];
    const seen = new Set();

    for (const sym of analysis.symbols) {
      if (seen.has(sym.name)) continue;
      seen.add(sym.name);
      items.push({
        label: sym.name,
        kind: sym.kind === 5 ? 7 : sym.kind === 12 ? 3 : sym.kind === 6 ? 2 : 6,
        detail: sym.detail,
        documentation: sym.doc ? { kind: 'markdown', value: sym.doc } : undefined,
        insertText:
          settings.completeFunctionCalls && (sym.kind === 12 || sym.kind === 6)
            ? sym.name + (sym.params?.length ? '(${1})' : '()')
            : undefined,
        insertTextFormat:
          settings.completeFunctionCalls && (sym.kind === 12 || sym.kind === 6) ? 2 : 1,
      });
    }

    for (const [wsUri, wsText] of workspaceDocs.entries()) {
      if (wsUri === uri || !wsUri.endsWith('.dart')) continue;
      const wsAnalysis = analyzeDart(wsUri, wsText);
      for (const sym of wsAnalysis.symbols) {
        if (sym.container || sym.name.startsWith('_') || seen.has(sym.name)) continue;
        seen.add(sym.name);
        items.push({
          label: sym.name,
          kind: sym.kind === 5 ? 7 : sym.kind === 12 ? 3 : 6,
          detail: sym.detail + ' (' + wsUri.split('/').pop() + ')',
        });
      }
    }

    for (const [gName, gInfo] of Object.entries(BUILTIN_GLOBALS)) {
      if (seen.has(gName)) continue;
      seen.add(gName);
      items.push({
        label: gName,
        kind: /^[A-Z]/.test(gName) ? 7 : 3,
        detail: gInfo.sig,
        documentation: { kind: 'markdown', value: gInfo.doc },
        insertText: settings.completeFunctionCalls ? gName + '($1)' : gName,
        insertTextFormat: settings.completeFunctionCalls ? 2 : 1,
      });
    }

    for (const [tName, tInfo] of Object.entries(STD_TYPES)) {
      if (seen.has(tName)) continue;
      seen.add(tName);
      items.push({
        label: tName,
        kind: 7,
        detail: 'dart:core',
        documentation: { kind: 'markdown', value: tInfo.doc },
      });
    }

    if (settings.suggestWidgets) {
      for (const w of FLUTTER_WIDGETS) {
        if (seen.has(w)) continue;
        seen.add(w);
        items.push({
          label: w,
          kind: 7,
          detail: 'Flutter Widget',
        });
      }
    }

    for (const kw of DART_KEYWORDS) {
      if (seen.has(kw)) continue;
      seen.add(kw);
      items.push({ label: kw, kind: 14, detail: 'keyword' });
    }

    return { isIncomplete: false, items };
  }

  function handleHover(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return null;

    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word, start, end } = wordAtOffset(analysis.text, offset);
    if (!word) return null;

    const range = makeRange(analysis.offsets, start, end);

    const sym = analysis.symbols.find((s) => s.name === word);
    if (sym) {
      const md = ['```dart\n' + (sym.detail || sym.name) + '\n```'];
      if (sym.doc) md.push(sym.doc);
      if (sym.container) md.push('*Member of `' + sym.container + '`*');
      return { contents: { kind: 'markdown', value: md.join('\n\n') }, range };
    }

    if (BUILTIN_GLOBALS[word]) {
      const g = BUILTIN_GLOBALS[word];
      return {
        contents: { kind: 'markdown', value: '```dart\n' + g.sig + '\n```\n\n' + g.doc },
        range,
      };
    }

    if (STD_TYPES[word]) {
      return {
        contents: { kind: 'markdown', value: '```dart\nclass ' + word + '\n```\n\n' + STD_TYPES[word].doc },
        range,
      };
    }

    // Check member access hover: receiver.member
    const beforeChar = analysis.text.slice(0, start).trimEnd();
    if (beforeChar.endsWith('.')) {
      const recMatch = beforeChar.slice(0, -1).match(/([A-Za-z_$][A-Za-z0-9_$]*)\s*$/);
      if (recMatch) {
        const rType = resolveSymbolType(analysis, recMatch[1]);
        const info = rType && STD_TYPES[rType];
        const m = info && info.members.find((x) => x.label === word);
        if (m) {
          return {
            contents: { kind: 'markdown', value: '```dart\n' + m.detail + '\n```\n\n' + (m.doc || '') },
            range,
          };
        }
      }
    }

    return null;
  }

  function handleSignatureHelp(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return null;

    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    let depth = 0;
    let commas = 0;
    let openParenPos = -1;

    for (let i = offset - 1; i >= 0; i--) {
      const ch = analysis.text[i];
      if (ch === ')' || ch === ']' || ch === '}') depth++;
      else if (ch === '(' || ch === '[' || ch === '{') {
        if (depth === 0) {
          if (ch === '(') openParenPos = i;
          break;
        }
        depth--;
      } else if (ch === ',' && depth === 0) {
        commas++;
      }
    }
    if (openParenPos === -1) return null;

    const beforeParen = analysis.text.slice(0, openParenPos).trimEnd();
    const callMatch = beforeParen.match(/(?:([A-Za-z_$][A-Za-z0-9_$]*)\s*\.\s*)?([A-Za-z_$][A-Za-z0-9_$]*)$/);
    if (!callMatch) return null;

    const receiver = callMatch[1];
    const fnName = callMatch[2];

    let label = null;
    let paramsList = [];
    let doc = '';

    if (receiver) {
      const rType = resolveSymbolType(analysis, receiver);
      const m = rType && STD_TYPES[rType]?.members.find((x) => x.label === fnName);
      if (m) {
        label = m.detail;
        paramsList = m.params || [];
        doc = m.doc || '';
      }
    }

    if (!label) {
      const sym = analysis.symbols.find((s) => s.name === fnName && Array.isArray(s.params));
      if (sym) {
        label = sym.detail;
        paramsList = sym.params;
        doc = sym.doc || '';
      } else if (BUILTIN_GLOBALS[fnName]) {
        label = BUILTIN_GLOBALS[fnName].sig;
        paramsList = BUILTIN_GLOBALS[fnName].params;
        doc = BUILTIN_GLOBALS[fnName].doc;
      }
    }

    if (!label) return null;

    return {
      signatures: [
        {
          label,
          documentation: doc ? { kind: 'markdown', value: doc } : undefined,
          parameters: paramsList.map((p) => ({ label: p })),
        },
      ],
      activeSignature: 0,
      activeParameter: Math.min(commas, Math.max(0, paramsList.length - 1)),
    };
  }

  function handleDefinition(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return null;

    const local = analysis.symbols.find((s) => s.name === word);
    if (local) {
      return { uri, range: makeRange(analysis.offsets, local.start, local.end) };
    }

    for (const [wsUri, wsText] of workspaceDocs.entries()) {
      if (wsUri === uri || !wsUri.endsWith('.dart')) continue;
      const wsAn = analyzeDart(wsUri, wsText);
      const hit = wsAn.symbols.find((s) => s.name === word);
      if (hit) {
        return { uri: wsUri, range: makeRange(wsAn.offsets, hit.start, hit.end) };
      }
    }
    return null;
  }

  function handleReferences(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return [];
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return [];

    const includeDecl = params?.context?.includeDeclaration !== false;
    const results = [];
    const localRefs = analysis.references.get(word) || [];
    for (const r of localRefs) {
      if (!includeDecl && r.isDecl) continue;
      results.push({ uri, range: makeRange(analysis.offsets, r.start, r.end) });
    }
    for (const [wsUri, wsText] of workspaceDocs.entries()) {
      if (wsUri === uri || !wsUri.endsWith('.dart')) continue;
      const wsAn = analyzeDart(wsUri, wsText);
      for (const r of wsAn.references.get(word) || []) {
        if (!includeDecl && r.isDecl) continue;
        results.push({ uri: wsUri, range: makeRange(wsAn.offsets, r.start, r.end) });
      }
    }
    return results;
  }

  function handleDocumentHighlight(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return [];
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return [];

    return (analysis.references.get(word) || []).map((r) => ({
      range: makeRange(analysis.offsets, r.start, r.end),
      kind: r.isDecl ? 3 : 2,
    }));
  }

  function handleRename(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis || !params.newName) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word || DART_KEYWORDS.includes(word)) return null;

    const changes = {};
    const localRefs = analysis.references.get(word) || [];
    if (localRefs.length) {
      changes[uri] = localRefs.map((r) => ({
        range: makeRange(analysis.offsets, r.start, r.end),
        newText: params.newName,
      }));
    }
    for (const [wsUri, wsText] of workspaceDocs.entries()) {
      if (wsUri === uri || !wsUri.endsWith('.dart')) continue;
      const wsAn = analyzeDart(wsUri, wsText);
      const wsRefs = wsAn.references.get(word) || [];
      if (wsRefs.length) {
        changes[wsUri] = wsRefs.map((r) => ({
          range: makeRange(wsAn.offsets, r.start, r.end),
          newText: params.newName,
        }));
      }
    }
    return { changes };
  }

  function handlePrepareRename(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word, start, end } = wordAtOffset(analysis.text, offset);
    if (!word || DART_KEYWORDS.includes(word)) return null;
    return { range: makeRange(analysis.offsets, start, end), placeholder: word };
  }

  function handleFoldingRange(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return [];
    const ranges = [];
    for (const br of analysis.blockRanges) {
      const sLine = offsetToPos(analysis.offsets, br.start).line;
      const eLine = offsetToPos(analysis.offsets, br.end).line;
      if (eLine > sLine) ranges.push({ startLine: sLine, endLine: eLine });
    }
    if (analysis.imports.length > 1) {
      ranges.push({
        startLine: analysis.imports[0].line,
        endLine: analysis.imports[analysis.imports.length - 1].line,
        kind: 'imports',
      });
    }
    for (const c of analysis.comments) {
      if (c.value.startsWith('/*')) {
        const sLine = offsetToPos(analysis.offsets, c.start).line;
        const eLine = offsetToPos(analysis.offsets, c.end).line;
        if (eLine > sLine) ranges.push({ startLine: sLine, endLine: eLine, kind: 'comment' });
      }
    }
    return ranges;
  }

  function handleCodeAction(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return [];
    const actions = [];
    const diags = params?.context?.diagnostics || [];

    for (const d of diags) {
      if (d.code === 'missing_semicolon' || d.code === 'expected_token') {
        actions.push({
          title: "Insert ';'",
          kind: 'quickfix',
          isPreferred: true,
          edit: {
            changes: {
              [uri]: [{ range: d.range, newText: ';' }],
            },
          },
        });
      } else if (d.code === 'unused_import' || d.code === 'duplicate_import') {
        const line = d.range.start.line;
        actions.push({
          title: 'Remove unused import',
          kind: 'quickfix',
          isPreferred: true,
          edit: {
            changes: {
              [uri]: [{ range: { start: { line, character: 0 }, end: { line: line + 1, character: 0 } }, newText: '' }],
            },
          },
        });
      } else if (d.code === 'unused_local_variable') {
        const m = String(d.message || '').match(/'([^']+)'/);
        if (m) {
          actions.push({
            title: "Prefix unused variable with '_'",
            kind: 'quickfix',
            edit: {
              changes: {
                [uri]: [{ range: d.range, newText: '_' + m[1] }],
              },
            },
          });
        }
      }
    }

    if (analysis.imports.length > 1) {
      const sorted = [...analysis.imports].sort((a, b) => {
        const rank = (p) => (p.startsWith('dart:') ? 0 : p.startsWith('package:') ? 1 : 2);
        return rank(a.path) - rank(b.path) || a.path.localeCompare(b.path);
      });
      const sortedText = sorted
        .map((imp) => analysis.text.slice(imp.start, imp.end).trim())
        .join('\n');
      const fullRange = makeRange(
        analysis.offsets,
        analysis.imports[0].start,
        analysis.imports[analysis.imports.length - 1].end,
      );
      actions.push({
        title: 'Organize Imports',
        kind: 'source.organizeImports',
        edit: {
          changes: {
            [uri]: [{ range: fullRange, newText: sortedText }],
          },
        },
      });
    }

    return actions;
  }

  function formatDartSource(source, tabSize) {
    const unit = ' '.repeat(Math.max(2, tabSize || 2));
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
      const stripped = trimmed.replace(/\/\/.*$/, '').replace(/'[^']*'|\"[^\"]*\"/g, '');
      const opens = (stripped.match(/[{\[(]/g) || []).length;
      const closes = (stripped.match(/[}\])]/g) || []).length;
      if (opens > closes && !/^[}\])]/.test(trimmed)) {
        indent += opens - closes;
      } else if (opens > closes && /^[}\])]/.test(trimmed)) {
        indent += opens - closes + 1;
      } else if (closes > opens && !/^[}\])]/.test(trimmed)) {
        indent = Math.max(0, indent - (closes - opens));
      }
    }
    return out.join('\n').trimEnd() + '\n';
  }

  function handleFormatting(params) {
    const uri = params?.textDocument?.uri;
    const doc = docs.get(uri);
    if (!doc || !settings.formatEnable) return [];
    const tabSize = params?.options?.tabSize || settings.tabSize || 2;
    const formatted = formatDartSource(doc.text, tabSize);
    if (formatted === doc.text) return [];
    const offsets = buildLineOffsets(doc.text);
    return [{ range: makeRange(offsets, 0, doc.text.length), newText: formatted }];
  }

  function handleInlayHints(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return [];
    const hints = [];

    if (settings.inlayVariableTypes) {
      for (const lv of analysis.localVars) {
        if ((lv.modifier === 'var' || lv.modifier === 'final') && lv.type && lv.type !== 'dynamic') {
          hints.push({
            position: offsetToPos(analysis.offsets, lv.end),
            label: ': ' + lv.type,
            kind: 1,
            paddingLeft: false,
            paddingRight: true,
          });
        }
      }
    }

    if (settings.inlayParameterNames) {
      const tokList = analysis.codeTokens;
      for (let i = 0; i < tokList.length - 2; i++) {
        const fnTok = tokList[i];
        const openTok = tokList[i + 1];
        if (fnTok.type === 'ident' && openTok.value === '(') {
          const sym = analysis.symbols.find((s) => s.name === fnTok.value && Array.isArray(s.paramNames));
          const paramsMeta = sym ? sym.paramNames : BUILTIN_GLOBALS[fnTok.value]?.params?.map((p) => p.split(/\s+/).pop().replace(/[?{}\[\]]/g, ''));
          if (paramsMeta && paramsMeta.length > 0) {
            let argIdx = 0;
            let j = i + 2;
            let depth = 1;
            let atArgStart = true;
            while (j < tokList.length && depth > 0) {
              const cur = tokList[j];
              if (cur.value === '(' || cur.value === '[' || cur.value === '{') depth++;
              else if (cur.value === ')' || cur.value === ']' || cur.value === '}') {
                depth--;
                if (depth === 0) break;
              } else if (cur.value === ',' && depth === 1) {
                argIdx++;
                atArgStart = true;
                j++;
                continue;
              } else if (atArgStart && depth === 1) {
                atArgStart = false;
                const nextIsNamedColon = tokList[j + 1]?.value === ':';
                if (!nextIsNamedColon && argIdx < paramsMeta.length && cur.value !== paramsMeta[argIdx]) {
                  hints.push({
                    position: offsetToPos(analysis.offsets, cur.start),
                    label: paramsMeta[argIdx] + ': ',
                    kind: 2,
                    paddingRight: true,
                  });
                }
              }
              j++;
            }
          }
        }
      }
    }

    return hints;
  }

  function handleSemanticTokens(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return { data: [] };

    const TOKEN_TYPES = {
      class: 2,
      enum: 3,
      function: 12,
      method: 13,
      variable: 8,
      property: 9,
      keyword: 15,
      comment: 17,
      string: 18,
      number: 19,
      decorator: 22,
    };

    const rawTokens = [];
    const declMap = new Map(analysis.symbols.map((s) => [s.name, s]));

    for (const t of analysis.allTokens) {
      let typeIdx = -1;
      if (t.type === 'keyword') typeIdx = TOKEN_TYPES.keyword;
      else if (t.type === 'comment') typeIdx = TOKEN_TYPES.comment;
      else if (t.type === 'string') typeIdx = TOKEN_TYPES.string;
      else if (t.type === 'number') typeIdx = TOKEN_TYPES.number;
      else if (t.type === 'decorator') typeIdx = TOKEN_TYPES.decorator;
      else if (t.type === 'ident') {
        const s = declMap.get(t.value);
        if (s) {
          if (s.kind === 5 || s.kind === 11) typeIdx = TOKEN_TYPES.class;
          else if (s.kind === 10) typeIdx = TOKEN_TYPES.enum;
          else if (s.kind === 12) typeIdx = TOKEN_TYPES.function;
          else if (s.kind === 6) typeIdx = TOKEN_TYPES.method;
          else typeIdx = TOKEN_TYPES.variable;
        } else if (KNOWN_TYPES_SET.has(t.value)) {
          typeIdx = TOKEN_TYPES.class;
        }
      }
      if (typeIdx === -1) continue;
      const pos = offsetToPos(analysis.offsets, t.start);
      const endPos = offsetToPos(analysis.offsets, t.end);
      if (pos.line !== endPos.line) continue;
      rawTokens.push({ line: pos.line, char: pos.character, len: t.end - t.start, typeIdx });
    }

    const data = [];
    let prevLine = 0;
    let prevChar = 0;
    for (const rt of rawTokens) {
      const deltaLine = rt.line - prevLine;
      const deltaChar = deltaLine === 0 ? rt.char - prevChar : rt.char;
      data.push(deltaLine, deltaChar, rt.len, rt.typeIdx, 0);
      prevLine = rt.line;
      prevChar = rt.char;
    }
    return { data };
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const flat = (k, fb) => (cfg[k] !== undefined ? cfg[k] : fb);
    settings = {
      diagnosticsEnable: flat('dart.diagnostics.enable', cfg.diagnosticsEnable ?? true) !== false,
      unusedImports: flat('dart.diagnostics.unusedImports', true) !== false,
      unusedVariables: flat('dart.diagnostics.unusedVariables', true) !== false,
      missingReturn: flat('dart.diagnostics.missingReturn', true) !== false,
      completeFunctionCalls: flat('dart.completeFunctionCalls', true) !== false,
      suggestWidgets: flat('dart.flutter.suggestWidgets', true) !== false,
      inlayParameterNames: flat('dart.inlayHints.parameterNames', cfg.inlayHints ?? true) !== false,
      inlayVariableTypes: flat('dart.inlayHints.variableTypes', cfg.inlayHints ?? true) !== false,
      formatEnable: flat('dart.format.enable', true) !== false,
      tabSize: Number(flat('dart.format.tabSize', flat('editor.tabSize', 2))) || 2,
    };
  }

  // ── JSON-RPC 2.0 Message Loop ────────────────────────────────────────────
  self.onmessage = function (ev) {
    const msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    const { id, method, params } = msg;

    try {
      if (method === 'initialize') {
        applyConfig(params?.initializationOptions);
        sendResult(id, {
          capabilities: {
            textDocumentSync: 1,
            completionProvider: { triggerCharacters: ['.', ':', "'", '"', '/'] },
            hoverProvider: true,
            signatureHelpProvider: { triggerCharacters: ['(', ','] },
            definitionProvider: true,
            referencesProvider: true,
            documentHighlightProvider: true,
            documentSymbolProvider: true,
            renameProvider: { prepareProvider: true },
            foldingRangeProvider: true,
            codeActionProvider: { codeActionKinds: ['quickfix', 'source.organizeImports'] },
            documentFormattingProvider: true,
            inlayHintProvider: true,
            semanticTokensProvider: {
              legend: {
                tokenTypes: [
                  'namespace', 'type', 'class', 'enum', 'interface', 'struct', 'typeParameter',
                  'parameter', 'variable', 'property', 'enumMember', 'event', 'function',
                  'method', 'macro', 'keyword', 'modifier', 'comment', 'string', 'number',
                  'regexp', 'operator', 'decorator',
                ],
                tokenModifiers: ['declaration', 'definition', 'readonly', 'static', 'deprecated'],
              },
              full: true,
            },
          },
        });
        return;
      }

      if (method === 'initialized') return;
      if (method === 'shutdown') {
        if (id != null) sendResult(id, null);
        return;
      }
      if (method === 'exit') {
        self.close?.();
        return;
      }

      if (method === 'mscode/syncFiles' || method === 'mscode/syncWorkspaceFiles') {
        const files = Array.isArray(params?.files) ? params.files : [];
        for (const f of files) {
          if (f && typeof f.uri === 'string' && typeof f.text === 'string') {
            workspaceDocs.set(f.uri, f.text);
          }
        }
        return;
      }

      if (method === 'workspace/didChangeConfiguration') {
        applyConfig(params?.settings);
        for (const uri of docs.keys()) analyzeAndPublish(uri);
        return;
      }

      if (method === 'textDocument/didOpen') {
        const td = params?.textDocument;
        if (td?.uri) {
          docs.set(td.uri, { uri: td.uri, text: td.text || '', version: td.version || 1 });
          workspaceDocs.set(td.uri, td.text || '');
          analyzeAndPublish(td.uri);
        }
        return;
      }

      if (method === 'textDocument/didChange') {
        const uri = params?.textDocument?.uri;
        const changes = params?.contentChanges;
        if (uri && Array.isArray(changes) && changes.length) {
          const prev = docs.get(uri) || { uri, text: '', version: 1 };
          const nextText = changes[changes.length - 1].text;
          if (typeof nextText === 'string') {
            prev.text = nextText;
            prev.version = params.textDocument.version || prev.version + 1;
            docs.set(uri, prev);
            workspaceDocs.set(uri, nextText);
            analyzeAndPublish(uri);
          }
        }
        return;
      }

      if (method === 'textDocument/didClose') {
        const uri = params?.textDocument?.uri;
        if (uri) docs.delete(uri);
        return;
      }

      if (id == null) return;

      switch (method) {
        case 'textDocument/completion':
          sendResult(id, handleCompletion(params));
          break;
        case 'textDocument/hover':
          sendResult(id, handleHover(params));
          break;
        case 'textDocument/signatureHelp':
          sendResult(id, handleSignatureHelp(params));
          break;
        case 'textDocument/definition':
          sendResult(id, handleDefinition(params));
          break;
        case 'textDocument/references':
          sendResult(id, handleReferences(params));
          break;
        case 'textDocument/documentHighlight':
          sendResult(id, handleDocumentHighlight(params));
          break;
        case 'textDocument/documentSymbol': {
          const an = getAnalysis(params?.textDocument?.uri);
          sendResult(id, an ? an.outlineTree : []);
          break;
        }
        case 'textDocument/prepareRename':
          sendResult(id, handlePrepareRename(params));
          break;
        case 'textDocument/rename':
          sendResult(id, handleRename(params));
          break;
        case 'textDocument/foldingRange':
          sendResult(id, handleFoldingRange(params));
          break;
        case 'textDocument/codeAction':
          sendResult(id, handleCodeAction(params));
          break;
        case 'textDocument/formatting':
          sendResult(id, handleFormatting(params));
          break;
        case 'textDocument/inlayHint':
          sendResult(id, handleInlayHints(params));
          break;
        case 'textDocument/semanticTokens/full':
          sendResult(id, handleSemanticTokens(params));
          break;
        default:
          sendResult(id, null);
      }
    } catch (err) {
      if (id != null) sendError(id, -32603, err && err.message ? err.message : String(err));
    }
  };
}

export const DART_WORKER_CODE = `(${dartLspWorkerMain.toString()})();`;
