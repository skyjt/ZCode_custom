import type { Query, Result } from "./schema.js";

const MAX_LINE = 2048;
const MAX_ROWS = 48;
const MAX_FRAGMENT = 180;
const MAX_TEXT_BYTES = 12 * 1024;
const IMPORT =
  /^(?:import|from|using|use|require|package)\b|^#\s*include\b|^(?:export\s+)?(?:const|let|var)\b.*=\s*require\s*\(/u;
const PREFIX =
  /^(?:(?:export|default|declare|abstract|async|private|public|internal|protected|static|final|sealed|override|open|inline|suspend|readonly|extern|unsafe|pub(?:\([^)]*\))?)\s+)*/u;
const NAMED =
  /^(?:(?:class|interface|struct|enum|trait|type|namespace|record|object|def|fn|fun|val|var|const|let(?:\s+mut)?)\s+|function(?:\s*\*\s*|\s+)|func\s+(?:\([^)]*\)\s*)?)([$_\p{ID_Start}][$\p{ID_Continue}]*)/u;
const END_NAME = /([$_\p{ID_Start}][$\p{ID_Continue}]*)(?:\s*<[^<>]+>)?$/u;
const TYPED_SOURCE = /\.(?:[ch](?:pp|xx)?|cc|cs|java|kt|kts)$/iu;
const FLOW =
  /^(?:return|throw|break|continue|if|while|for|switch|catch|new|await|else|try|do|yield|case|super|this|assert|with|raise|except)\b/u;
const TOKEN = /[$_\p{ID_Start}][$\p{ID_Continue}]*/gu;
const priority = ["definition", "import", "call", "reference"] as const;
type Kind = (typeof priority)[number];

// 保持行号和列位置，保留跨行注释状态。只做词法筛选，不把同名命中解释成类型绑定。
function maskSource(python: boolean) {
  let closing = "";
  return (line: string) => {
    let code = "";
    let start = 0;
    for (let i = 0; i < line.length; ) {
      if (closing) {
        let end = line.indexOf(closing, i);
        while (end >= 0 && closing !== "*/" && line[end - 1] === "\\") {
          let back = end - 1;
          while (back > i && line[back - 1] === "\\") back--;
          if ((end - back) % 2 === 0) break;
          end = line.indexOf(closing, end + 1);
        }
        if (end < 0) {
          if (closing === "'" || closing === '"') closing = "";
          return code;
        }
        i = end + closing.length;
        code += " ".repeat(i - start);
        start = i;
        closing = "";
        continue;
      }
      const char = line[i];
      if (python ? char === "#" : line.startsWith("//", i)) return code + line.slice(start, i);
      if (!python && line.startsWith("/*", i)) closing = "*/";
      else if (char === "'" || char === '"' || char === "\x60") {
        closing = python && line.startsWith(char.repeat(3), i) ? char.repeat(3) : char;
      } else {
        i++;
        continue;
      }
      code += line.slice(start, i);
      start = i;
      i += closing.length;
    }
    if (closing === "'" || closing === '"') closing = "";
    return code + line.slice(start, closing ? start : undefined);
  };
}

function declaration(code: string, typed: boolean): string | undefined {
  const text = code.replace(PREFIX, "");
  if (FLOW.test(text)) return;
  const named = NAMED.exec(text);
  if (named) return named[1];
  const open = text.indexOf("(");
  if (open < 1) return;
  const head = text.slice(0, open).trimEnd();
  const name = END_NAME.exec(head);
  if (!name) return;
  const before = head.slice(0, name.index).trimEnd();
  if (!before || before === "get" || before === "set") {
    // 无返回类型的普通调用也以 foo( 开头。只在同一行出现函数体时当作方法。
    return /\)\s*(?::[^=;{}]+)?\s*\{/u.test(text) ? name[1] : undefined;
  }
  if (typed && /^[\p{ID_Continue}<>,\s:[\]*&?]+$/u.test(before)) return name[1];
}

function classify(code: string, query: Query, typed: boolean): Kind | undefined {
  const { symbol, mode } = query;
  if (symbol && !code.includes(symbol)) return;
  const text = code.trim();
  if (!text) return;
  const importing = IMPORT.test(text);
  if (!importing) {
    const name = declaration(text, typed);
    if (name && (!symbol || name === symbol)) return "definition";
  }
  if (mode === "definition") return;
  if (!symbol) return importing ? "import" : undefined;
  for (const match of code.matchAll(TOKEN)) {
    if (match[0] !== symbol) continue;
    if (importing) return "import";
    const tail = code.slice(match.index + symbol.length);
    return /^\s*(?:\?\.)?(?:<[^<>]+>)?\s*\(/u.test(tail) ? "call" : "reference";
  }
}

function fragment(line: string, symbol?: string) {
  const text = line.trim();
  if (text.length <= MAX_FRAGMENT) return text;
  const pos = symbol ? text.indexOf(symbol) : 0;
  const start = Math.max(0, pos - Math.floor((MAX_FRAGMENT - (symbol?.length ?? 0)) / 2));
  const end = start + MAX_FRAGMENT;
  return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

export function collectSymbols(query: Query, result: Result) {
  const groups: Record<Kind, string[]> = { definition: [], import: [], call: [], reference: [] };
  return {
    add(path: string, content: string) {
      const mask = maskSource(/\.pyi?$/iu.test(path));
      const typed = TYPED_SOURCE.test(path);
      let lineNumber = 0;
      for (const line of content.split("\n")) {
        lineNumber++;
        const code = mask(line);
        if (line.length > MAX_LINE) {
          result.partial = true;
          continue;
        }
        const kind = classify(code, query, typed);
        if (!kind) continue;
        // 大纲按源码次序展示，符号查询才优先输出声明。
        const group = query.mode === "outline" ? groups.definition : groups[kind];
        if (group.length >= MAX_ROWS) {
          result.partial = true;
          if (group === groups.definition) return true;
          continue;
        }
        group.push(
          "[" + kind + "] " + path + ":" + lineNumber + " " + fragment(line, query.symbol),
        );
      }
      return false;
    },
    finish() {
      let bytes = 0;
      for (const group of priority) {
        for (const row of groups[group]) {
          bytes += Buffer.byteLength(row) + 1;
          if (bytes > MAX_TEXT_BYTES || result.matches.length >= MAX_ROWS) {
            result.partial = true;
            return;
          }
          result.matches.push(row);
        }
      }
    },
  };
}
