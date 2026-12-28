/** SQLite-dialect statement helpers shared by the browser SQL tools. Pure: no DOM, Worker or network. */

export type SqlStatement = {
  readonly sql: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
};

export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

const isWordChar = (c: string) => /[A-Za-z0-9_$]/.test(c);

export function splitStatements(source: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let line = 1;
  let start = -1;
  let startLine = 1;
  const words: string[] = [];
  let triggerBody = false;
  let caseDepth = 0;

  const finish = (end: number) => {
    if (start >= 0) {
      let trimmedEnd = end;
      while (trimmedEnd > start && /\s/.test(source[trimmedEnd - 1])) trimmedEnd--;
      const sql = source.slice(start, trimmedEnd);
      if (sql.length > 0) statements.push({ sql, line: startLine, start, end: trimmedEnd });
    }
    start = -1;
    words.length = 0;
    triggerBody = false;
    caseDepth = 0;
  };
  const begin = (index: number) => {
    if (start < 0) {
      start = index;
      startLine = line;
    }
  };
  const isTrigger = () =>
    words[0] === "CREATE" &&
    (words[1] === "TRIGGER" || ((words[1] === "TEMP" || words[1] === "TEMPORARY") && words[2] === "TRIGGER"));

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === "-" && source[i + 1] === "-") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      i += 2;
    } else if (c === "'" || c === '"' || c === "`" || c === "[") {
      begin(i);
      const close = c === "[" ? "]" : c;
      i++;
      while (i < source.length) {
        if (source[i] === "\n") line++;
        if (source[i] === close) {
          if (close !== "]" && source[i + 1] === close) i++;
          else break;
        }
        i++;
      }
      i++;
    } else if (c === ";") {
      if (triggerBody) i++;
      else {
        finish(i);
        i++;
      }
    } else if (isWordChar(c)) {
      begin(i);
      let end = i;
      while (end < source.length && isWordChar(source[end])) end++;
      const word = source.slice(i, end).toUpperCase();
      if (words.length < 4) words.push(word);
      if (isTrigger()) {
        if (word === "BEGIN") triggerBody = true;
        else if (triggerBody && word === "CASE") caseDepth++;
        else if (triggerBody && word === "END") {
          if (caseDepth > 0) caseDepth--;
          else triggerBody = false;
        }
      }
      i = end;
    } else {
      if (!/\s/.test(c)) begin(i);
      i++;
    }
  }
  finish(source.length);
  return statements;
}
