import { ToolError } from "../../lib/tool-framework/run.ts";

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

type TokenKind =
  | "SOF"
  | "EOF"
  | "BANG"
  | "DOLLAR"
  | "AMP"
  | "PAREN_L"
  | "PAREN_R"
  | "SPREAD"
  | "COLON"
  | "EQUALS"
  | "AT"
  | "BRACKET_L"
  | "BRACKET_R"
  | "BRACE_L"
  | "PIPE"
  | "BRACE_R"
  | "NAME"
  | "INT"
  | "FLOAT"
  | "STRING"
  | "BLOCK_STRING";

type Token = {
  readonly kind: TokenKind;
  readonly value: string;
  readonly line: number;
  readonly column: number;
  readonly leadingComments: readonly string[];
};

function syntaxError(message: string, line: number, column: number): ToolError {
  return new ToolError(
    "graphql-syntax-error",
    `${message} (line ${line}, column ${column})`,
    "Check GraphQL syntax near the highlighted line and column.",
    { line, column },
  );
}

function isNameStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isNameContinue(code: number): boolean {
  return isNameStart(code) || (code >= 48 && code <= 57);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function dedentBlockString(raw: string): string {
  const lines = raw.split(/\r\n|[\r\n]/);
  let commonIndent = Infinity;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const match = /^[ \t]*/.exec(line);
    const indent = match ? match[0].length : 0;
    if (indent < line.length && indent < commonIndent) {
      commonIndent = indent;
    }
  }
  if (commonIndent !== Infinity && commonIndent > 0) {
    for (let i = 1; i < lines.length; i += 1) {
      lines[i] = lines[i].slice(commonIndent);
    }
  }
  while (lines.length > 0 && /^[ \t]*$/.test(lines[0])) lines.shift();
  while (lines.length > 0 && /^[ \t]*$/.test(lines[lines.length - 1])) lines.pop();
  return lines.join("\n");
}

function lexGraphQL(source: string): {
  readonly tokens: readonly Token[];
  readonly trailingComments: readonly string[];
} {
  const tokens: Token[] = [];
  let pos = 0;
  let line = 1;
  let col = 1;
  const len = source.length;
  let pendingComments: string[] = [];

  function advance(): string {
    const ch = source[pos++];
    if (ch === "\n") {
      line += 1;
      col = 1;
    } else if (ch === "\r") {
      if (source[pos] === "\n") pos += 1;
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
    return ch;
  }

  function skipIgnored(): void {
    while (pos < len) {
      const ch = source[pos];
      if (ch === " " || ch === "\t" || ch === "," || ch === "\uFEFF" || ch === "\n" || ch === "\r") {
        advance();
        continue;
      }
      if (ch === "#") {
        const start = pos;
        while (pos < len && source[pos] !== "\n" && source[pos] !== "\r") {
          advance();
        }
        pendingComments.push(source.slice(start, pos).trimEnd());
        continue;
      }
      break;
    }
  }

  function takeComments(): readonly string[] {
    if (pendingComments.length === 0) return [];
    const copy = pendingComments;
    pendingComments = [];
    return copy;
  }

  while (pos < len) {
    skipIgnored();
    if (pos >= len) break;

    const startLine = line;
    const startCol = col;
    const ch = source[pos];
    const code = ch.charCodeAt(0);

    // Single-char punctuators
    switch (ch) {
      case "!":
        advance();
        tokens.push({ kind: "BANG", value: "!", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "$":
        advance();
        tokens.push({ kind: "DOLLAR", value: "$", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "&":
        advance();
        tokens.push({ kind: "AMP", value: "&", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "(":
        advance();
        tokens.push({
          kind: "PAREN_L",
          value: "(",
          line: startLine,
          column: startCol,
          leadingComments: takeComments(),
        });
        continue;
      case ")":
        advance();
        tokens.push({
          kind: "PAREN_R",
          value: ")",
          line: startLine,
          column: startCol,
          leadingComments: takeComments(),
        });
        continue;
      case ":":
        advance();
        tokens.push({ kind: "COLON", value: ":", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "=":
        advance();
        tokens.push({ kind: "EQUALS", value: "=", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "@":
        advance();
        tokens.push({ kind: "AT", value: "@", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "[":
        advance();
        tokens.push({
          kind: "BRACKET_L",
          value: "[",
          line: startLine,
          column: startCol,
          leadingComments: takeComments(),
        });
        continue;
      case "]":
        advance();
        tokens.push({
          kind: "BRACKET_R",
          value: "]",
          line: startLine,
          column: startCol,
          leadingComments: takeComments(),
        });
        continue;
      case "{":
        advance();
        tokens.push({
          kind: "BRACE_L",
          value: "{",
          line: startLine,
          column: startCol,
          leadingComments: takeComments(),
        });
        continue;
      case "|":
        advance();
        tokens.push({ kind: "PIPE", value: "|", line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      case "}":
        advance();
        tokens.push({
          kind: "BRACE_R",
          value: "}",
          line: startLine,
          column: startCol,
          leadingComments: takeComments(),
        });
        continue;
      case ".": {
        if (source[pos + 1] === "." && source[pos + 2] === ".") {
          advance();
          advance();
          advance();
          tokens.push({
            kind: "SPREAD",
            value: "...",
            line: startLine,
            column: startCol,
            leadingComments: takeComments(),
          });
          continue;
        }
        throw syntaxError(`Unexpected character "." — did you mean "..."?`, startLine, startCol);
      }
      case '"': {
        // Block string """..."""
        if (source[pos + 1] === '"' && source[pos + 2] === '"') {
          advance();
          advance();
          advance();
          let raw = "";
          let closed = false;
          while (pos < len) {
            if (source[pos] === "\\" && source[pos + 1] === '"' && source[pos + 2] === '"' && source[pos + 3] === '"') {
              advance();
              advance();
              advance();
              advance();
              raw += '\\"""';
              continue;
            }
            if (source[pos] === '"' && source[pos + 1] === '"' && source[pos + 2] === '"') {
              advance();
              advance();
              advance();
              closed = true;
              break;
            }
            const c = source[pos];
            if (c === "\r") {
              advance();
              raw += "\n";
            } else {
              raw += advance();
            }
          }
          if (!closed) {
            throw syntaxError("Unterminated block string literal.", startLine, startCol);
          }
          tokens.push({
            kind: "BLOCK_STRING",
            value: dedentBlockString(raw),
            line: startLine,
            column: startCol,
            leadingComments: takeComments(),
          });
          continue;
        }

        // Regular single-line string "..."
        advance();
        let raw = '"';
        let closed = false;
        while (pos < len) {
          const c = source[pos];
          if (c === "\n" || c === "\r") {
            throw syntaxError("Unterminated string literal before end of line.", startLine, startCol);
          }
          if (c === "\\") {
            raw += advance();
            if (pos >= len) {
              throw syntaxError("Unterminated escape sequence in string literal.", line, col);
            }
            const esc = source[pos];
            if (!['"', "\\", "/", "b", "f", "n", "r", "t", "u"].includes(esc)) {
              throw syntaxError(`Invalid escape sequence "\\${esc}" in string literal.`, line, col);
            }
            raw += advance();
            if (esc === "u") {
              if (source[pos] === "{") {
                raw += advance();
                let hexDigits = 0;
                while (pos < len && /[0-9a-fA-F]/.test(source[pos])) {
                  raw += advance();
                  hexDigits += 1;
                }
                if (hexDigits === 0 || source[pos] !== "}") {
                  throw syntaxError("Invalid Unicode escape sequence in string literal.", line, col);
                }
                raw += advance();
              } else {
                for (let k = 0; k < 4; k += 1) {
                  if (pos >= len || !/[0-9a-fA-F]/.test(source[pos])) {
                    throw syntaxError("Invalid 4-digit Unicode escape sequence in string literal.", line, col);
                  }
                  raw += advance();
                }
              }
            }
            continue;
          }
          if (c === '"') {
            raw += advance();
            closed = true;
            break;
          }
          raw += advance();
        }
        if (!closed) {
          throw syntaxError("Unterminated string literal.", startLine, startCol);
        }
        tokens.push({ kind: "STRING", value: raw, line: startLine, column: startCol, leadingComments: takeComments() });
        continue;
      }
      default:
        break;
    }

    // Name
    if (isNameStart(code)) {
      const start = pos;
      advance();
      while (pos < len && isNameContinue(source.charCodeAt(pos))) {
        advance();
      }
      tokens.push({
        kind: "NAME",
        value: source.slice(start, pos),
        line: startLine,
        column: startCol,
        leadingComments: takeComments(),
      });
      continue;
    }

    // Int or Float
    if (ch === "-" || isDigit(code)) {
      const start = pos;
      let isFloat = false;
      if (ch === "-") advance();
      if (pos >= len || !isDigit(source.charCodeAt(pos))) {
        throw syntaxError(`Invalid number starting with "${source.slice(start, pos + 1)}".`, startLine, startCol);
      }
      if (source[pos] === "0") {
        advance();
        if (pos < len && isDigit(source.charCodeAt(pos))) {
          throw syntaxError("Invalid number: unexpected leading zero.", startLine, startCol);
        }
      } else {
        while (pos < len && isDigit(source.charCodeAt(pos))) advance();
      }
      if (pos < len && source[pos] === ".") {
        isFloat = true;
        advance();
        if (pos >= len || !isDigit(source.charCodeAt(pos))) {
          throw syntaxError("Invalid float: expected digit after decimal point.", line, col);
        }
        while (pos < len && isDigit(source.charCodeAt(pos))) advance();
      }
      if (pos < len && (source[pos] === "e" || source[pos] === "E")) {
        isFloat = true;
        advance();
        if (pos < len && (source[pos] === "+" || source[pos] === "-")) advance();
        if (pos >= len || !isDigit(source.charCodeAt(pos))) {
          throw syntaxError("Invalid float: expected digit in exponent.", line, col);
        }
        while (pos < len && isDigit(source.charCodeAt(pos))) advance();
      }
      if (pos < len && isNameStart(source.charCodeAt(pos))) {
        throw syntaxError(`Invalid number followed immediately by "${source[pos]}".`, line, col);
      }
      tokens.push({
        kind: isFloat ? "FLOAT" : "INT",
        value: source.slice(start, pos),
        line: startLine,
        column: startCol,
        leadingComments: takeComments(),
      });
      continue;
    }

    throw syntaxError(`Unexpected character ${JSON.stringify(ch)}.`, startLine, startCol);
  }

  const trailingComments = takeComments();
  tokens.push({ kind: "EOF", value: "", line, column: col, leadingComments: [] });
  return { tokens, trailingComments };
}

// ---------------------------------------------------------------------------
// AST Types
// ---------------------------------------------------------------------------

type TypeNode =
  | { readonly kind: "NamedType"; readonly name: string }
  | { readonly kind: "ListType"; readonly type: TypeNode }
  | { readonly kind: "NonNullType"; readonly type: TypeNode };

type ValueNode =
  | { readonly kind: "Variable"; readonly name: string }
  | { readonly kind: "IntValue"; readonly value: string }
  | { readonly kind: "FloatValue"; readonly value: string }
  | { readonly kind: "StringValue"; readonly value: string; readonly block: boolean }
  | { readonly kind: "BooleanValue"; readonly value: boolean }
  | { readonly kind: "NullValue" }
  | { readonly kind: "EnumValue"; readonly value: string }
  | { readonly kind: "ListValue"; readonly values: readonly ValueNode[] }
  | { readonly kind: "ObjectValue"; readonly fields: readonly { readonly name: string; readonly value: ValueNode }[] };

type ArgumentNode = { readonly name: string; readonly value: ValueNode };
type DirectiveNode = { readonly name: string; readonly arguments: readonly ArgumentNode[] };

type VariableDefinitionNode = {
  readonly name: string;
  readonly type: TypeNode;
  readonly defaultValue?: ValueNode;
  readonly directives: readonly DirectiveNode[];
};

type SelectionNode =
  | {
      readonly kind: "Field";
      readonly alias?: string;
      readonly name: string;
      readonly arguments: readonly ArgumentNode[];
      readonly directives: readonly DirectiveNode[];
      readonly selectionSet?: readonly SelectionNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "FragmentSpread";
      readonly name: string;
      readonly directives: readonly DirectiveNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "InlineFragment";
      readonly typeCondition?: string;
      readonly directives: readonly DirectiveNode[];
      readonly selectionSet: readonly SelectionNode[];
      readonly comments: readonly string[];
    };

type InputValueDefinitionNode = {
  readonly description?: { readonly value: string; readonly block: boolean };
  readonly name: string;
  readonly type: TypeNode;
  readonly defaultValue?: ValueNode;
  readonly directives: readonly DirectiveNode[];
  readonly comments: readonly string[];
};

type FieldDefinitionNode = {
  readonly description?: { readonly value: string; readonly block: boolean };
  readonly name: string;
  readonly arguments: readonly InputValueDefinitionNode[];
  readonly type: TypeNode;
  readonly directives: readonly DirectiveNode[];
  readonly comments: readonly string[];
};

type EnumValueDefinitionNode = {
  readonly description?: { readonly value: string; readonly block: boolean };
  readonly name: string;
  readonly directives: readonly DirectiveNode[];
  readonly comments: readonly string[];
};

type OperationDefinitionNode = {
  readonly kind: "OperationDefinition";
  readonly operation: "query" | "mutation" | "subscription";
  readonly shorthand: boolean;
  readonly name?: string;
  readonly variableDefinitions: readonly VariableDefinitionNode[];
  readonly directives: readonly DirectiveNode[];
  readonly selectionSet: readonly SelectionNode[];
  readonly comments: readonly string[];
};

type FragmentDefinitionNode = {
  readonly kind: "FragmentDefinition";
  readonly name: string;
  readonly typeCondition: string;
  readonly directives: readonly DirectiveNode[];
  readonly selectionSet: readonly SelectionNode[];
  readonly comments: readonly string[];
};

type DefinitionNode =
  | OperationDefinitionNode
  | FragmentDefinitionNode
  | {
      readonly kind: "SchemaDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly directives: readonly DirectiveNode[];
      readonly operationTypes: readonly { readonly operation: string; readonly type: string }[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "ScalarTypeDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly directives: readonly DirectiveNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "ObjectTypeDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly interfaces: readonly string[];
      readonly directives: readonly DirectiveNode[];
      readonly fields: readonly FieldDefinitionNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "InterfaceTypeDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly interfaces: readonly string[];
      readonly directives: readonly DirectiveNode[];
      readonly fields: readonly FieldDefinitionNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "UnionTypeDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly directives: readonly DirectiveNode[];
      readonly types: readonly string[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "EnumTypeDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly directives: readonly DirectiveNode[];
      readonly values: readonly EnumValueDefinitionNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "InputObjectTypeDefinition";
      readonly extend: boolean;
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly directives: readonly DirectiveNode[];
      readonly fields: readonly InputValueDefinitionNode[];
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "DirectiveDefinition";
      readonly description?: { readonly value: string; readonly block: boolean };
      readonly name: string;
      readonly arguments: readonly InputValueDefinitionNode[];
      readonly repeatable: boolean;
      readonly locations: readonly string[];
      readonly comments: readonly string[];
    };

export type GraphQLDocument = {
  readonly definitions: readonly DefinitionNode[];
  readonly trailingComments: readonly string[];
};

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

class Parser {
  private readonly tokens: readonly Token[];
  private index = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== "EOF") this.index += 1;
    return token;
  }

  private expect(kind: TokenKind, expectedLabel?: string): Token {
    const token = this.peek();
    if (token.kind !== kind) {
      const found = token.kind === "EOF" ? "end of input" : `"${token.value}"`;
      throw syntaxError(`Expected ${expectedLabel ?? kind}, found ${found}.`, token.line, token.column);
    }
    return this.next();
  }

  private expectKeyword(keyword: string): Token {
    const token = this.peek();
    if (token.kind !== "NAME" || token.value !== keyword) {
      const found = token.kind === "EOF" ? "end of input" : `"${token.value}"`;
      throw syntaxError(`Expected "${keyword}", found ${found}.`, token.line, token.column);
    }
    return this.next();
  }

  private parseDescription():
    { readonly value: string; readonly block: boolean; readonly comments: readonly string[] } | undefined {
    const token = this.peek();
    if (token.kind === "STRING" || token.kind === "BLOCK_STRING") {
      this.next();
      return {
        value: token.value,
        block: token.kind === "BLOCK_STRING",
        comments: token.leadingComments,
      };
    }
    return undefined;
  }

  parseDocument(): readonly DefinitionNode[] {
    const definitions: DefinitionNode[] = [];
    while (this.peek().kind !== "EOF") {
      definitions.push(this.parseDefinition());
    }
    if (definitions.length === 0) {
      const token = this.peek();
      throw syntaxError("GraphQL document contains no definitions.", token.line, token.column);
    }
    return definitions;
  }

  private parseDefinition(): DefinitionNode {
    const token = this.peek();

    if (token.kind === "BRACE_L") {
      const comments = token.leadingComments;
      return {
        kind: "OperationDefinition",
        operation: "query",
        shorthand: true,
        variableDefinitions: [],
        directives: [],
        selectionSet: this.parseSelectionSet(),
        comments,
      };
    }

    const description = this.parseDescription();
    const head = this.peek();
    const comments = [...(description?.comments ?? []), ...head.leadingComments];

    if (head.kind !== "NAME") {
      throw syntaxError(
        `Expected a GraphQL definition, found "${head.value || "end of input"}".`,
        head.line,
        head.column,
      );
    }

    if (!description) {
      if (head.value === "query" || head.value === "mutation" || head.value === "subscription") {
        return this.parseOperationDefinition(comments);
      }
      if (head.value === "fragment") {
        return this.parseFragmentDefinition(comments);
      }
      if (head.value === "extend") {
        this.next();
        return this.parseTypeSystemDefinition(true, undefined, comments);
      }
    }

    return this.parseTypeSystemDefinition(
      false,
      description ? { value: description.value, block: description.block } : undefined,
      comments,
    );
  }

  private parseOperationDefinition(comments: readonly string[]): OperationDefinitionNode {
    const opToken = this.next();
    const operation = opToken.value as "query" | "mutation" | "subscription";
    let name: string | undefined;
    if (this.peek().kind === "NAME") {
      name = this.next().value;
    }
    const variableDefinitions = this.peek().kind === "PAREN_L" ? this.parseVariableDefinitions() : [];
    const directives = this.parseDirectives(false);
    const selectionSet = this.parseSelectionSet();
    return {
      kind: "OperationDefinition",
      operation,
      shorthand: false,
      name,
      variableDefinitions,
      directives,
      selectionSet,
      comments,
    };
  }

  private parseFragmentDefinition(comments: readonly string[]): FragmentDefinitionNode {
    this.expectKeyword("fragment");
    const nameToken = this.expect("NAME", "fragment name");
    if (nameToken.value === "on") {
      throw syntaxError('Fragment name cannot be "on".', nameToken.line, nameToken.column);
    }
    this.expectKeyword("on");
    const typeCondition = this.expect("NAME", "type condition").value;
    const directives = this.parseDirectives(false);
    const selectionSet = this.parseSelectionSet();
    return {
      kind: "FragmentDefinition",
      name: nameToken.value,
      typeCondition,
      directives,
      selectionSet,
      comments,
    };
  }

  private parseVariableDefinitions(): readonly VariableDefinitionNode[] {
    this.expect("PAREN_L", '"("');
    const defs: VariableDefinitionNode[] = [];
    while (this.peek().kind !== "PAREN_R") {
      if (this.peek().kind === "EOF") {
        throw syntaxError('Expected ")" to close variable definitions.', this.peek().line, this.peek().column);
      }
      this.expect("DOLLAR", '"$"');
      const name = this.expect("NAME", "variable name").value;
      this.expect("COLON", '":"');
      const type = this.parseType();
      let defaultValue: ValueNode | undefined;
      if (this.peek().kind === "EQUALS") {
        this.next();
        defaultValue = this.parseValue(true);
      }
      const directives = this.parseDirectives(true);
      defs.push({ name, type, defaultValue, directives });
    }
    this.expect("PAREN_R", '")"');
    return defs;
  }

  private parseSelectionSet(): readonly SelectionNode[] {
    this.expect("BRACE_L", '"{"');
    const selections: SelectionNode[] = [];
    while (this.peek().kind !== "BRACE_R") {
      if (this.peek().kind === "EOF") {
        throw syntaxError('Expected "}" to close selection set.', this.peek().line, this.peek().column);
      }
      selections.push(this.parseSelection());
    }
    if (selections.length === 0) {
      const closing = this.peek();
      throw syntaxError("Selection set must contain at least one field or fragment.", closing.line, closing.column);
    }
    this.expect("BRACE_R", '"}"');
    return selections;
  }

  private parseSelection(): SelectionNode {
    const token = this.peek();
    const comments = token.leadingComments;
    if (token.kind === "SPREAD") {
      this.next();
      const nextTok = this.peek();
      if (nextTok.kind === "NAME" && nextTok.value !== "on") {
        this.next();
        const directives = this.parseDirectives(false);
        return { kind: "FragmentSpread", name: nextTok.value, directives, comments };
      }
      let typeCondition: string | undefined;
      if (nextTok.kind === "NAME" && nextTok.value === "on") {
        this.next();
        typeCondition = this.expect("NAME", 'type name after "on"').value;
      }
      const directives = this.parseDirectives(false);
      const selectionSet = this.parseSelectionSet();
      return { kind: "InlineFragment", typeCondition, directives, selectionSet, comments };
    }

    const first = this.expect("NAME", "field name");
    let alias: string | undefined;
    let name = first.value;
    if (this.peek().kind === "COLON") {
      this.next();
      alias = first.value;
      name = this.expect("NAME", "field name after alias").value;
    }
    const args = this.peek().kind === "PAREN_L" ? this.parseArguments(false) : [];
    const directives = this.parseDirectives(false);
    const selectionSet = this.peek().kind === "BRACE_L" ? this.parseSelectionSet() : undefined;
    return { kind: "Field", alias, name, arguments: args, directives, selectionSet, comments };
  }

  private parseArguments(isConst: boolean): readonly ArgumentNode[] {
    this.expect("PAREN_L", '"("');
    const args: ArgumentNode[] = [];
    while (this.peek().kind !== "PAREN_R") {
      if (this.peek().kind === "EOF") {
        throw syntaxError('Expected ")" to close argument list.', this.peek().line, this.peek().column);
      }
      const name = this.expect("NAME", "argument name").value;
      this.expect("COLON", '":"');
      const value = this.parseValue(isConst);
      args.push({ name, value });
    }
    this.expect("PAREN_R", '")"');
    return args;
  }

  private parseDirectives(isConst: boolean): readonly DirectiveNode[] {
    const directives: DirectiveNode[] = [];
    while (this.peek().kind === "AT") {
      this.next();
      const name = this.expect("NAME", "directive name").value;
      const args = this.peek().kind === "PAREN_L" ? this.parseArguments(isConst) : [];
      directives.push({ name, arguments: args });
    }
    return directives;
  }

  private parseValue(isConst: boolean): ValueNode {
    const token = this.peek();
    switch (token.kind) {
      case "DOLLAR": {
        if (isConst) {
          throw syntaxError("Variables are not allowed in constant values.", token.line, token.column);
        }
        this.next();
        const name = this.expect("NAME", "variable name").value;
        return { kind: "Variable", name };
      }
      case "INT":
        this.next();
        return { kind: "IntValue", value: token.value };
      case "FLOAT":
        this.next();
        return { kind: "FloatValue", value: token.value };
      case "STRING":
        this.next();
        return { kind: "StringValue", value: token.value, block: false };
      case "BLOCK_STRING":
        this.next();
        return { kind: "StringValue", value: token.value, block: true };
      case "NAME":
        this.next();
        if (token.value === "true") return { kind: "BooleanValue", value: true };
        if (token.value === "false") return { kind: "BooleanValue", value: false };
        if (token.value === "null") return { kind: "NullValue" };
        return { kind: "EnumValue", value: token.value };
      case "BRACKET_L": {
        this.next();
        const values: ValueNode[] = [];
        while (this.peek().kind !== "BRACKET_R") {
          if (this.peek().kind === "EOF") {
            throw syntaxError('Expected "]" to close list value.', this.peek().line, this.peek().column);
          }
          values.push(this.parseValue(isConst));
        }
        this.expect("BRACKET_R", '"]"');
        return { kind: "ListValue", values };
      }
      case "BRACE_L": {
        this.next();
        const fields: { readonly name: string; readonly value: ValueNode }[] = [];
        while (this.peek().kind !== "BRACE_R") {
          if (this.peek().kind === "EOF") {
            throw syntaxError('Expected "}" to close input object value.', this.peek().line, this.peek().column);
          }
          const name = this.expect("NAME", "input object field name").value;
          this.expect("COLON", '":"');
          const value = this.parseValue(isConst);
          fields.push({ name, value });
        }
        this.expect("BRACE_R", '"}"');
        return { kind: "ObjectValue", fields };
      }
      default:
        throw syntaxError(
          `Expected a GraphQL value, found "${token.value || "end of input"}".`,
          token.line,
          token.column,
        );
    }
  }

  private parseType(): TypeNode {
    let type: TypeNode;
    if (this.peek().kind === "BRACKET_L") {
      this.next();
      const inner = this.parseType();
      this.expect("BRACKET_R", '"]"');
      type = { kind: "ListType", type: inner };
    } else {
      const name = this.expect("NAME", "type name").value;
      type = { kind: "NamedType", name };
    }
    if (this.peek().kind === "BANG") {
      this.next();
      return { kind: "NonNullType", type };
    }
    return type;
  }

  private parseImplementsInterfaces(): readonly string[] {
    if (this.peek().kind !== "NAME" || this.peek().value !== "implements") return [];
    this.next();
    if (this.peek().kind === "AMP") this.next();
    const interfaces: string[] = [this.expect("NAME", "interface name").value];
    while (this.peek().kind === "AMP") {
      this.next();
      interfaces.push(this.expect("NAME", "interface name").value);
    }
    return interfaces;
  }

  private parseArgumentsDefinition(): readonly InputValueDefinitionNode[] {
    if (this.peek().kind !== "PAREN_L") return [];
    this.next();
    const args: InputValueDefinitionNode[] = [];
    while (this.peek().kind !== "PAREN_R") {
      if (this.peek().kind === "EOF") {
        throw syntaxError('Expected ")" to close argument definitions.', this.peek().line, this.peek().column);
      }
      args.push(this.parseInputValueDefinition());
    }
    this.expect("PAREN_R", '")"');
    return args;
  }

  private parseInputValueDefinition(): InputValueDefinitionNode {
    const desc = this.parseDescription();
    const nameTok = this.expect("NAME", "argument or input field name");
    const comments = [...(desc?.comments ?? []), ...nameTok.leadingComments];
    this.expect("COLON", '":"');
    const type = this.parseType();
    let defaultValue: ValueNode | undefined;
    if (this.peek().kind === "EQUALS") {
      this.next();
      defaultValue = this.parseValue(true);
    }
    const directives = this.parseDirectives(true);
    return {
      description: desc ? { value: desc.value, block: desc.block } : undefined,
      name: nameTok.value,
      type,
      defaultValue,
      directives,
      comments,
    };
  }

  private parseFieldDefinitions(): readonly FieldDefinitionNode[] {
    if (this.peek().kind !== "BRACE_L") return [];
    this.next();
    const fields: FieldDefinitionNode[] = [];
    while (this.peek().kind !== "BRACE_R") {
      if (this.peek().kind === "EOF") {
        throw syntaxError('Expected "}" to close field definitions.', this.peek().line, this.peek().column);
      }
      const desc = this.parseDescription();
      const nameTok = this.expect("NAME", "field name");
      const comments = [...(desc?.comments ?? []), ...nameTok.leadingComments];
      const args = this.parseArgumentsDefinition();
      this.expect("COLON", '":"');
      const type = this.parseType();
      const directives = this.parseDirectives(true);
      fields.push({
        description: desc ? { value: desc.value, block: desc.block } : undefined,
        name: nameTok.value,
        arguments: args,
        type,
        directives,
        comments,
      });
    }
    this.expect("BRACE_R", '"}"');
    return fields;
  }

  private parseTypeSystemDefinition(
    extend: boolean,
    description: { readonly value: string; readonly block: boolean } | undefined,
    comments: readonly string[],
  ): DefinitionNode {
    const kw = this.expect("NAME", "definition keyword");
    switch (kw.value) {
      case "schema": {
        const directives = this.parseDirectives(true);
        const operationTypes: { readonly operation: string; readonly type: string }[] = [];
        if (this.peek().kind === "BRACE_L") {
          this.next();
          while (this.peek().kind !== "BRACE_R") {
            const op = this.expect("NAME", "operation type (query, mutation, subscription)").value;
            this.expect("COLON", '":"');
            const type = this.expect("NAME", "root type name").value;
            operationTypes.push({ operation: op, type });
          }
          this.expect("BRACE_R", '"}"');
        }
        return { kind: "SchemaDefinition", extend, description, directives, operationTypes, comments };
      }
      case "scalar": {
        const name = this.expect("NAME", "scalar name").value;
        const directives = this.parseDirectives(true);
        return { kind: "ScalarTypeDefinition", extend, description, name, directives, comments };
      }
      case "type": {
        const name = this.expect("NAME", "object type name").value;
        const interfaces = this.parseImplementsInterfaces();
        const directives = this.parseDirectives(true);
        const fields = this.parseFieldDefinitions();
        return { kind: "ObjectTypeDefinition", extend, description, name, interfaces, directives, fields, comments };
      }
      case "interface": {
        const name = this.expect("NAME", "interface name").value;
        const interfaces = this.parseImplementsInterfaces();
        const directives = this.parseDirectives(true);
        const fields = this.parseFieldDefinitions();
        return { kind: "InterfaceTypeDefinition", extend, description, name, interfaces, directives, fields, comments };
      }
      case "union": {
        const name = this.expect("NAME", "union name").value;
        const directives = this.parseDirectives(true);
        const types: string[] = [];
        if (this.peek().kind === "EQUALS") {
          this.next();
          if (this.peek().kind === "PIPE") this.next();
          types.push(this.expect("NAME", "union member type").value);
          while (this.peek().kind === "PIPE") {
            this.next();
            types.push(this.expect("NAME", "union member type").value);
          }
        }
        return { kind: "UnionTypeDefinition", extend, description, name, directives, types, comments };
      }
      case "enum": {
        const name = this.expect("NAME", "enum name").value;
        const directives = this.parseDirectives(true);
        const values: EnumValueDefinitionNode[] = [];
        if (this.peek().kind === "BRACE_L") {
          this.next();
          while (this.peek().kind !== "BRACE_R") {
            if (this.peek().kind === "EOF") {
              throw syntaxError('Expected "}" to close enum definition.', this.peek().line, this.peek().column);
            }
            const desc = this.parseDescription();
            const valTok = this.expect("NAME", "enum value");
            if (valTok.value === "true" || valTok.value === "false" || valTok.value === "null") {
              throw syntaxError(`Enum value cannot be "${valTok.value}".`, valTok.line, valTok.column);
            }
            const valComments = [...(desc?.comments ?? []), ...valTok.leadingComments];
            const valDirectives = this.parseDirectives(true);
            values.push({
              description: desc ? { value: desc.value, block: desc.block } : undefined,
              name: valTok.value,
              directives: valDirectives,
              comments: valComments,
            });
          }
          this.expect("BRACE_R", '"}"');
        }
        return { kind: "EnumTypeDefinition", extend, description, name, directives, values, comments };
      }
      case "input": {
        const name = this.expect("NAME", "input object name").value;
        const directives = this.parseDirectives(true);
        const fields: InputValueDefinitionNode[] = [];
        if (this.peek().kind === "BRACE_L") {
          this.next();
          while (this.peek().kind !== "BRACE_R") {
            if (this.peek().kind === "EOF") {
              throw syntaxError('Expected "}" to close input object definition.', this.peek().line, this.peek().column);
            }
            fields.push(this.parseInputValueDefinition());
          }
          this.expect("BRACE_R", '"}"');
        }
        return { kind: "InputObjectTypeDefinition", extend, description, name, directives, fields, comments };
      }
      case "directive": {
        if (extend) {
          throw syntaxError("Directive definitions cannot be extended.", kw.line, kw.column);
        }
        this.expect("AT", '"@"');
        const name = this.expect("NAME", "directive name").value;
        const args = this.parseArgumentsDefinition();
        let repeatable = false;
        if (this.peek().kind === "NAME" && this.peek().value === "repeatable") {
          this.next();
          repeatable = true;
        }
        this.expectKeyword("on");
        if (this.peek().kind === "PIPE") this.next();
        const locations: string[] = [this.expect("NAME", "directive location").value];
        while (this.peek().kind === "PIPE") {
          this.next();
          locations.push(this.expect("NAME", "directive location").value);
        }
        return { kind: "DirectiveDefinition", description, name, arguments: args, repeatable, locations, comments };
      }
      default:
        throw syntaxError(`Unexpected definition keyword "${kw.value}".`, kw.line, kw.column);
    }
  }
}

export function parseGraphQL(source: string): GraphQLDocument {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new ToolError(
      "empty-input",
      "GraphQL input is empty.",
      "Paste a GraphQL query, mutation, subscription, fragment, or schema (SDL).",
    );
  }
  const { tokens, trailingComments } = lexGraphQL(source);
  const parser = new Parser(tokens);
  const definitions = parser.parseDocument();
  return { definitions, trailingComments };
}

// ---------------------------------------------------------------------------
// Formatter & Minifier
// ---------------------------------------------------------------------------

function formatType(type: TypeNode): string {
  switch (type.kind) {
    case "NamedType":
      return type.name;
    case "ListType":
      return `[${formatType(type.type)}]`;
    case "NonNullType":
      return `${formatType(type.type)}!`;
  }
}

function formatBlockString(value: string, pad: string, compact: boolean): string {
  const escaped = value.replaceAll('"""', '\\"""');
  if (compact) {
    return `"""${escaped}"""`;
  }
  if (!escaped.includes("\n") && escaped.length <= 60 && !escaped.endsWith('"')) {
    return `"""${escaped}"""`;
  }
  const lines = escaped.split("\n").map((line) => (line ? `${pad}${line}` : ""));
  return `"""\n${lines.join("\n")}\n${pad}"""`;
}

function formatValue(value: ValueNode, indentUnit: string, level: number, compact: boolean): string {
  switch (value.kind) {
    case "Variable":
      return `$${value.name}`;
    case "IntValue":
    case "FloatValue":
    case "EnumValue":
      return value.value;
    case "BooleanValue":
      return value.value ? "true" : "false";
    case "NullValue":
      return "null";
    case "StringValue":
      return value.block ? formatBlockString(value.value, indentUnit.repeat(level), compact) : value.value;
    case "ListValue": {
      if (value.values.length === 0) return "[]";
      if (compact) {
        return `[${value.values.map((v) => formatValue(v, indentUnit, level, true)).join(" ")}]`;
      }
      const inline = `[${value.values.map((v) => formatValue(v, indentUnit, level, false)).join(", ")}]`;
      if (inline.length <= 60 && !inline.includes("\n")) return inline;
      const childPad = indentUnit.repeat(level + 1);
      const closePad = indentUnit.repeat(level);
      const items = value.values.map((v) => `${childPad}${formatValue(v, indentUnit, level + 1, false)}`);
      return `[\n${items.join("\n")}\n${closePad}]`;
    }
    case "ObjectValue": {
      if (value.fields.length === 0) return "{}";
      if (compact) {
        return `{${value.fields.map((f) => `${f.name}:${formatValue(f.value, indentUnit, level, true)}`).join(" ")}}`;
      }
      const inline = `{ ${value.fields.map((f) => `${f.name}: ${formatValue(f.value, indentUnit, level, false)}`).join(", ")} }`;
      if (inline.length <= 60 && !inline.includes("\n")) return inline;
      const childPad = indentUnit.repeat(level + 1);
      const closePad = indentUnit.repeat(level);
      const entries = value.fields.map(
        (f) => `${childPad}${f.name}: ${formatValue(f.value, indentUnit, level + 1, false)}`,
      );
      return `{\n${entries.join("\n")}\n${closePad}}`;
    }
  }
}

function formatArguments(args: readonly ArgumentNode[], indentUnit: string, level: number, compact: boolean): string {
  if (args.length === 0) return "";
  if (compact) {
    return `(${args.map((a) => `${a.name}:${formatValue(a.value, indentUnit, level, true)}`).join(" ")})`;
  }
  const inline = `(${args.map((a) => `${a.name}: ${formatValue(a.value, indentUnit, level, false)}`).join(", ")})`;
  if (inline.length <= 72 && !inline.includes("\n")) return inline;
  const childPad = indentUnit.repeat(level + 1);
  const closePad = indentUnit.repeat(level);
  const lines = args.map((a) => `${childPad}${a.name}: ${formatValue(a.value, indentUnit, level + 1, false)}`);
  return `(\n${lines.join("\n")}\n${closePad})`;
}

function formatDirectives(
  directives: readonly DirectiveNode[],
  indentUnit: string,
  level: number,
  compact: boolean,
): string {
  if (directives.length === 0) return "";
  return directives
    .map((d) => `@${d.name}${formatArguments(d.arguments, indentUnit, level, compact)}`)
    .join(compact ? "" : " ");
}

function sortSelectionList(selections: readonly SelectionNode[]): readonly SelectionNode[] {
  const rank = (node: SelectionNode) => (node.kind === "Field" ? 0 : node.kind === "FragmentSpread" ? 1 : 2);
  const keyOf = (node: SelectionNode) =>
    node.kind === "Field"
      ? (node.alias ?? node.name)
      : node.kind === "FragmentSpread"
        ? node.name
        : (node.typeCondition ?? "");
  return [...selections].sort((a, b) => {
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : keyOf(a).localeCompare(keyOf(b));
  });
}

function formatSelectionSet(
  selections: readonly SelectionNode[],
  indentUnit: string,
  level: number,
  sortFields: boolean,
): string {
  const ordered = sortFields ? sortSelectionList(selections) : selections;
  const childPad = indentUnit.repeat(level + 1);
  const closePad = indentUnit.repeat(level);
  const lines: string[] = [];

  for (const selection of ordered) {
    for (const comment of selection.comments) {
      lines.push(`${childPad}${comment}`);
    }
    if (selection.kind === "Field") {
      const aliasPart = selection.alias ? `${selection.alias}: ` : "";
      const argsPart = formatArguments(selection.arguments, indentUnit, level + 1, false);
      const dirsPart = formatDirectives(selection.directives, indentUnit, level + 1, false);
      const head = `${childPad}${aliasPart}${selection.name}${argsPart}${dirsPart ? ` ${dirsPart}` : ""}`;
      if (selection.selectionSet) {
        lines.push(`${head} ${formatSelectionSet(selection.selectionSet, indentUnit, level + 1, sortFields)}`);
      } else {
        lines.push(head);
      }
    } else if (selection.kind === "FragmentSpread") {
      const dirsPart = formatDirectives(selection.directives, indentUnit, level + 1, false);
      lines.push(`${childPad}...${selection.name}${dirsPart ? ` ${dirsPart}` : ""}`);
    } else {
      const typePart = selection.typeCondition ? ` on ${selection.typeCondition}` : "";
      const dirsPart = formatDirectives(selection.directives, indentUnit, level + 1, false);
      const nested = formatSelectionSet(selection.selectionSet, indentUnit, level + 1, sortFields);
      lines.push(`${childPad}...${typePart}${dirsPart ? ` ${dirsPart}` : ""} ${nested}`);
    }
  }

  return `{\n${lines.join("\n")}\n${closePad}}`;
}

function formatDescription(desc: { readonly value: string; readonly block: boolean } | undefined, pad: string): string {
  if (!desc) return "";
  return desc.block ? `${pad}${formatBlockString(desc.value, pad, false)}\n` : `${pad}${desc.value}\n`;
}

function formatInputValueDef(def: InputValueDefinitionNode, indentUnit: string, level: number): string {
  const pad = indentUnit.repeat(level);
  const commentPrefix = def.comments.map((c) => `${pad}${c}\n`).join("");
  const descPrefix = formatDescription(def.description, pad);
  const defaultPart = def.defaultValue ? ` = ${formatValue(def.defaultValue, indentUnit, level, false)}` : "";
  const dirsPart = formatDirectives(def.directives, indentUnit, level, false);
  return `${commentPrefix}${descPrefix}${pad}${def.name}: ${formatType(def.type)}${defaultPart}${dirsPart ? ` ${dirsPart}` : ""}`;
}

function formatArgDefs(args: readonly InputValueDefinitionNode[], indentUnit: string, level: number): string {
  if (args.length === 0) return "";
  const hasRich = args.some((a) => a.description || a.comments.length > 0);
  if (!hasRich) {
    const inline = `(${args
      .map((a) => {
        const defPart = a.defaultValue ? ` = ${formatValue(a.defaultValue, indentUnit, level, false)}` : "";
        const dirs = formatDirectives(a.directives, indentUnit, level, false);
        return `${a.name}: ${formatType(a.type)}${defPart}${dirs ? ` ${dirs}` : ""}`;
      })
      .join(", ")})`;
    if (inline.length <= 72 && !inline.includes("\n")) return inline;
  }
  const closePad = indentUnit.repeat(level);
  const items = args.map((a) => formatInputValueDef(a, indentUnit, level + 1));
  return `(\n${items.join("\n")}\n${closePad})`;
}

function formatDefinition(def: DefinitionNode, indentUnit: string, sortFields: boolean): string {
  const commentPrefix = def.comments.length > 0 ? `${def.comments.join("\n")}\n` : "";

  switch (def.kind) {
    case "OperationDefinition": {
      if (def.shorthand) {
        return `${commentPrefix}${formatSelectionSet(def.selectionSet, indentUnit, 0, sortFields)}`;
      }
      const namePart = def.name ? ` ${def.name}` : "";
      const varsPart =
        def.variableDefinitions.length > 0
          ? `(${def.variableDefinitions
              .map((v) => {
                const defVal = v.defaultValue ? ` = ${formatValue(v.defaultValue, indentUnit, 0, false)}` : "";
                const dirs = formatDirectives(v.directives, indentUnit, 0, false);
                return `$${v.name}: ${formatType(v.type)}${defVal}${dirs ? ` ${dirs}` : ""}`;
              })
              .join(", ")})`
          : "";
      const dirsPart = formatDirectives(def.directives, indentUnit, 0, false);
      const body = formatSelectionSet(def.selectionSet, indentUnit, 0, sortFields);
      return `${commentPrefix}${def.operation}${namePart}${varsPart}${dirsPart ? ` ${dirsPart}` : ""} ${body}`;
    }

    case "FragmentDefinition": {
      const dirsPart = formatDirectives(def.directives, indentUnit, 0, false);
      const body = formatSelectionSet(def.selectionSet, indentUnit, 0, sortFields);
      return `${commentPrefix}fragment ${def.name} on ${def.typeCondition}${dirsPart ? ` ${dirsPart}` : ""} ${body}`;
    }

    case "SchemaDefinition": {
      const desc = formatDescription(def.description, "");
      const ext = def.extend ? "extend " : "";
      const dirs = formatDirectives(def.directives, indentUnit, 0, false);
      const ops =
        def.operationTypes.length > 0
          ? ` {\n${def.operationTypes.map((o) => `${indentUnit}${o.operation}: ${o.type}`).join("\n")}\n}`
          : "";
      return `${commentPrefix}${desc}${ext}schema${dirs ? ` ${dirs}` : ""}${ops}`;
    }

    case "ScalarTypeDefinition": {
      const desc = formatDescription(def.description, "");
      const ext = def.extend ? "extend " : "";
      const dirs = formatDirectives(def.directives, indentUnit, 0, false);
      return `${commentPrefix}${desc}${ext}scalar ${def.name}${dirs ? ` ${dirs}` : ""}`;
    }

    case "ObjectTypeDefinition":
    case "InterfaceTypeDefinition": {
      const keyword = def.kind === "ObjectTypeDefinition" ? "type" : "interface";
      const desc = formatDescription(def.description, "");
      const ext = def.extend ? "extend " : "";
      const impl = def.interfaces.length > 0 ? ` implements ${def.interfaces.join(" & ")}` : "";
      const dirs = formatDirectives(def.directives, indentUnit, 0, false);
      const orderedFields = sortFields ? [...def.fields].sort((a, b) => a.name.localeCompare(b.name)) : def.fields;
      const body =
        orderedFields.length > 0
          ? ` {\n${orderedFields
              .map((field) => {
                const fComments = field.comments.map((c) => `${indentUnit}${c}\n`).join("");
                const fDesc = formatDescription(field.description, indentUnit);
                const fArgs = formatArgDefs(field.arguments, indentUnit, 1);
                const fDirs = formatDirectives(field.directives, indentUnit, 1, false);
                return `${fComments}${fDesc}${indentUnit}${field.name}${fArgs}: ${formatType(field.type)}${fDirs ? ` ${fDirs}` : ""}`;
              })
              .join("\n")}\n}`
          : "";
      return `${commentPrefix}${desc}${ext}${keyword} ${def.name}${impl}${dirs ? ` ${dirs}` : ""}${body}`;
    }

    case "UnionTypeDefinition": {
      const desc = formatDescription(def.description, "");
      const ext = def.extend ? "extend " : "";
      const dirs = formatDirectives(def.directives, indentUnit, 0, false);
      const members = def.types.length > 0 ? ` = ${def.types.join(" | ")}` : "";
      return `${commentPrefix}${desc}${ext}union ${def.name}${dirs ? ` ${dirs}` : ""}${members}`;
    }

    case "EnumTypeDefinition": {
      const desc = formatDescription(def.description, "");
      const ext = def.extend ? "extend " : "";
      const dirs = formatDirectives(def.directives, indentUnit, 0, false);
      const body =
        def.values.length > 0
          ? ` {\n${def.values
              .map((val) => {
                const vComments = val.comments.map((c) => `${indentUnit}${c}\n`).join("");
                const vDesc = formatDescription(val.description, indentUnit);
                const vDirs = formatDirectives(val.directives, indentUnit, 1, false);
                return `${vComments}${vDesc}${indentUnit}${val.name}${vDirs ? ` ${vDirs}` : ""}`;
              })
              .join("\n")}\n}`
          : "";
      return `${commentPrefix}${desc}${ext}enum ${def.name}${dirs ? ` ${dirs}` : ""}${body}`;
    }

    case "InputObjectTypeDefinition": {
      const desc = formatDescription(def.description, "");
      const ext = def.extend ? "extend " : "";
      const dirs = formatDirectives(def.directives, indentUnit, 0, false);
      const orderedFields = sortFields ? [...def.fields].sort((a, b) => a.name.localeCompare(b.name)) : def.fields;
      const body =
        orderedFields.length > 0
          ? ` {\n${orderedFields.map((f) => formatInputValueDef(f, indentUnit, 1)).join("\n")}\n}`
          : "";
      return `${commentPrefix}${desc}${ext}input ${def.name}${dirs ? ` ${dirs}` : ""}${body}`;
    }

    case "DirectiveDefinition": {
      const desc = formatDescription(def.description, "");
      const args = formatArgDefs(def.arguments, indentUnit, 0);
      const rep = def.repeatable ? " repeatable" : "";
      return `${commentPrefix}${desc}directive @${def.name}${args}${rep} on ${def.locations.join(" | ")}`;
    }
  }
}

export function formatGraphQL(
  doc: GraphQLDocument,
  options: { readonly indent: string; readonly sortFields: boolean },
): string {
  const blocks = doc.definitions.map((def) => formatDefinition(def, options.indent, options.sortFields));
  if (doc.trailingComments.length > 0) {
    blocks.push(doc.trailingComments.join("\n"));
  }
  return blocks.join("\n\n");
}

function isWordLike(kind: TokenKind): boolean {
  return kind === "NAME" || kind === "INT" || kind === "FLOAT";
}

function needsSpace(prev: Token, next: Token): boolean {
  if (isWordLike(prev.kind) && isWordLike(next.kind)) return true;
  if (prev.kind === "NAME" && next.kind === "SPREAD") return true;
  if (prev.kind === "SPREAD" && next.kind === "NAME" && next.value === "on") return true;
  if (
    (prev.kind === "STRING" || prev.kind === "BLOCK_STRING") &&
    (next.kind === "NAME" || next.kind === "STRING" || next.kind === "BLOCK_STRING")
  ) {
    return true;
  }
  if (isWordLike(prev.kind) && (next.kind === "STRING" || next.kind === "BLOCK_STRING")) return true;
  if (prev.kind === "BANG" && isWordLike(next.kind)) return true;
  if (prev.kind === "PAREN_R" && isWordLike(next.kind)) return true;
  if (prev.kind === "BRACKET_R" && isWordLike(next.kind)) return true;
  if (prev.kind === "BRACE_R" && isWordLike(next.kind)) return true;
  return false;
}

export function minifyGraphQL(source: string, sortFields: boolean): string {
  // Always parse first to validate syntax cleanly and support sortFields before minifying.
  const doc = parseGraphQL(source);
  const canonical = sortFields ? formatGraphQL(doc, { indent: "  ", sortFields: true }) : source;
  const { tokens } = lexGraphQL(canonical);
  const parts: string[] = [];
  let prev: Token | null = null;

  for (const token of tokens) {
    if (token.kind === "EOF") break;
    if (prev && needsSpace(prev, token)) {
      parts.push(" ");
    }
    parts.push(token.kind === "BLOCK_STRING" ? formatBlockString(token.value, "", true) : token.value);
    prev = token;
  }
  return parts.join("");
}

export function buildGraphQLHttpPayload(
  source: string,
  options: { readonly indent: string; readonly sortFields: boolean; readonly variablesJson: string },
): string {
  const doc = parseGraphQL(source);
  const minified = minifyGraphQL(source, options.sortFields);

  const operations = doc.definitions.filter(
    (def): def is OperationDefinitionNode => def.kind === "OperationDefinition",
  );
  const namedOps = operations.filter((op) => Boolean(op.name));
  const operationName = namedOps.length === 1 ? namedOps[0].name : undefined;
  const hasVariableDefs = operations.some((op) => op.variableDefinitions.length > 0);

  let variables: Record<string, unknown> | undefined;
  const trimmedVars = options.variablesJson.trim();
  if (trimmedVars) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmedVars);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Invalid JSON.";
      throw new ToolError(
        "invalid-variables-json",
        `Variables JSON is invalid: ${detail}`,
        'Provide a valid JSON object for variables, for example {"id": "42"}.',
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ToolError(
        "invalid-variables-json",
        "Variables JSON must be a JSON object.",
        'Wrap GraphQL variables in curly braces, for example {"limit": 10}.',
      );
    }
    variables = parsed as Record<string, unknown>;
  } else if (hasVariableDefs) {
    variables = {};
  }

  const payload: Record<string, unknown> = {};
  if (operationName) payload.operationName = operationName;
  payload.query = minified;
  if (variables !== undefined) payload.variables = variables;

  return JSON.stringify(payload, null, options.indent);
}
