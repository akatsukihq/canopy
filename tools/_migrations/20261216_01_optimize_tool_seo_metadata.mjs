import { parseToolSpec } from "../../lib/tool-framework/specSchema.ts";
import {
  extractToolMessages,
  overlayEnglishLists,
  validateToolTranslation,
} from "../../lib/tool-framework/translations.ts";

export const scope = "global";
export const summary =
  "Optimize English seoTitle and seoDescription across all 212 framework tools and remove internal-engine/brand keyword leaks while preserving published non-English translations.";

const TOOL_SEO_METADATA = {
  "design.border-radius-generator": {
    seoTitle: "CSS Border Radius Generator — Free Online",
    seoDescription:
      "Shape custom rounded corners visually with independent or linked corner sliders, preview live CSS shapes, and copy clean border-radius code instantly.",
  },
  "design.code-screenshot": {
    seoTitle: "Code Screenshot Generator — Free PNG & SVG",
    seoDescription:
      "Turn code snippets into crisp, shareable images with syntax highlighting, gradient backdrops, dark or light frames, and high-DPI PNG or SVG export.",
  },
  "design.color-converter": {
    seoTitle: "Color Converter — HEX, RGB, HSL & CSS Names",
    seoDescription:
      "Convert colors seamlessly between HEX, RGB, RGBA, HSL, and standard CSS color names in any direction with live swatches locally in your browser.",
  },
  "design.color-picker": {
    seoTitle: "Online Color Picker — HEX, RGB, HSL & CMYK",
    seoDescription:
      "Pick any color visually with alpha transparency control, inspect live contrast swatches, and copy HEX, RGB, HSL, HSV, or CMYK values in one click.",
  },
  "design.contrast-checker": {
    seoTitle: "Color Contrast Checker — WCAG AA & AAA Tool",
    seoDescription:
      "Test foreground and background color contrast against WCAG AA and AAA accessibility ratios, preview readable text, and find compliant color pairings.",
  },
  "design.css-box-shadow": {
    seoTitle: "CSS Box Shadow Generator — Free Visual Tool",
    seoDescription:
      "Design layered outer or inset CSS box shadows visually with offset, blur, spread, and opacity controls, then copy production-ready CSS in one click.",
  },
  "design.css-unit-converter": {
    seoTitle: "CSS Unit Converter — PX, REM, EM & Viewport",
    seoDescription:
      "Convert CSS lengths between px, rem, em, pt, percentages, and viewport units using custom root font sizes and container references right in your browser.",
  },
  "design.design-system-generator": {
    seoTitle: "Design System Generator — OKLCH & Tailwind",
    seoDescription:
      "Generate perceptual OKLCH 50-950 color ramps, WCAG and APCA contrast matrices, fluid clamp() type scales, and export Tailwind v4, CSS, or JSON tokens.",
  },
  "design.diagram-generator": {
    seoTitle: "Mermaid Diagram Generator — Free Live Editor",
    seoDescription:
      "Write and render Mermaid flowcharts, sequence diagrams, Gantt charts, and graphs live in your browser with instant SVG export and zero signup required.",
  },
  "design.flowchart-studio": {
    seoTitle: "Flowchart & Architecture Studio — Free SVG",
    seoDescription:
      "Create interactive flowcharts and system architecture diagrams with drag-and-drop shapes, smart connectors, auto-layout, and crisp SVG or PNG export.",
  },
  "design.gradient-generator": {
    seoTitle: "CSS Gradient Generator — Linear & Radial",
    seoDescription:
      "Build smooth linear and radial CSS background gradients visually with multi-stop color controls, custom angles, live previews, and instant CSS copy.",
  },
  "design.hex-to-hsl": {
    seoTitle: "HEX to HSL Color Converter — Free Online",
    seoDescription:
      "Convert 3-digit, 6-digit, and 8-digit HEX color codes into accurate CSS HSL and HSLA values with hue, saturation, and lightness breakdowns instantly.",
  },
  "design.hex-to-rgb": {
    seoTitle: "HEX to RGB Color Converter — Free Online",
    seoDescription:
      "Convert HEX color codes into exact CSS RGB and RGBA channel values with live color swatches and one-click code copy directly inside your browser.",
  },
  "design.image-color-picker": {
    seoTitle: "Image Color Picker — Extract Palette Local",
    seoDescription:
      "Upload any photo to pick exact pixel colors with an eyedropper and extract dominant color palettes in HEX, RGB, and HSL privately in your browser.",
  },
  "design.latex-editor": {
    seoTitle: "LaTeX Math Editor — Live SVG, PNG & MathML",
    seoDescription:
      "Write and preview LaTeX math equations live with a quick-insert symbol palette, copy clean MathML markup, and export crisp SVG or high-DPI PNG images.",
  },
  "design.palette-generator": {
    seoTitle: "Color Palette Generator — Harmonies & CSS",
    seoDescription:
      "Create harmonious color schemes using complementary, analogous, and triadic rules, lock favorite swatches, and export reusable CSS color tokens free.",
  },
  "design.rgb-to-hex": {
    seoTitle: "RGB to HEX Color Converter — Free Online",
    seoDescription:
      "Convert RGB and RGBA color channels into clean uppercase or lowercase HEX codes with live preview swatches and instant copy directly in your browser.",
  },
  "design.screenshot-studio": {
    seoTitle: "Screenshot Mockup & Redaction Studio — Free",
    seoDescription:
      "Frame screenshots with browser or window borders, gradients, numbered callouts, arrows, and pixel-destructive redaction, then export PNG or WebP locally.",
  },
  "design.svg-optimizer": {
    seoTitle: "SVG Optimizer — Minify SVG & React JSX/TSX",
    seoDescription:
      "Optimize and minify SVG files locally in your browser with side-by-side preview, convert SVGs to React JSX or TSX components, and export sharp PNGs.",
  },
  "devtools.api-key-generator": {
    seoTitle: "API Key Generator — Prefixed Secure Tokens",
    seoDescription:
      "Generate cryptographically secure API keys with custom prefixes, byte lengths, and hex or Base64URL encoding locally in your browser—zero storage.",
  },
  "devtools.base64-decoder": {
    seoTitle: "Base64 Decoder Online — Text & Binary Tool",
    seoDescription:
      "Decode standard Base64 and Base64URL strings back into UTF-8 text, previewable images, or downloadable binary files locally in your browser—no uploads.",
  },
  "devtools.base64-encoder": {
    seoTitle: "Base64 Encoder Online — UTF-8 & URL-Safe",
    seoDescription:
      "Encode UTF-8 text into standard Base64 or URL-safe Base64URL strings with optional padding and line-wrap controls locally in your browser—zero upload.",
  },
  "devtools.bash-compiler": {
    seoTitle: "Online Bash Compiler — Run Shell Scripts",
    seoDescription:
      "Write and execute Bash 5.2 shell scripts directly in your browser with stdin support, exit codes, and instant stdout/stderr output—nothing to install.",
  },
  "devtools.basic-auth-generator": {
    seoTitle: "Basic Auth Generator — Header & cURL Tool",
    seoDescription:
      "Encode credentials into HTTP Authorization Basic headers, Base64 tokens, and copyable cURL or fetch snippets locally in your browser—zero uploads.",
  },
  "devtools.bcrypt-compare": {
    seoTitle: "Bcrypt Compare — Verify Password Hashes",
    seoDescription:
      "Check any plaintext password or string against an existing bcrypt hash with cost-factor inspection completely locally in your browser—zero server logs.",
  },
  "devtools.bcrypt-generator": {
    seoTitle: "Bcrypt Hash Generator — Custom Cost Factor",
    seoDescription:
      "Generate salted bcrypt password hashes with configurable work factors locally in your browser so test passwords and hashes never leave your device.",
  },
  "devtools.bearer-token-parser": {
    seoTitle: "Bearer Token Parser — Extract & Decode Auth",
    seoDescription:
      "Strip the Bearer prefix from HTTP Authorization headers, validate token syntax, and decode embedded JWT claims locally in your browser—no uploads.",
  },
  "devtools.binary-to-text": {
    seoTitle: "Binary to Text Converter — 8-Bit UTF-8 Tool",
    seoDescription:
      "Decode 8-bit binary sequences into readable ASCII and UTF-8 text instantly in your browser with automatic space handling and clean error feedback.",
  },
  "devtools.c-compiler": {
    seoTitle: "Online C Compiler — Run GCC C Code Free",
    seoDescription:
      "Compile and run standard C programs with GCC right in your browser, supply custom stdin input, and inspect compiler warnings or output—no local setup.",
  },
  "devtools.character-counter": {
    seoTitle: "Character Counter — Chars, UTF-8 Bytes & More",
    seoDescription:
      "Count exact characters with or without spaces, UTF-8 byte lengths, words, and lines live in your browser to stay within SMS, meta tag, and form limits.",
  },
  "devtools.checksum-generator": {
    seoTitle: "Checksum Generator — MD5, SHA-1 & SHA-256",
    seoDescription:
      "Compute MD5, SHA-1, SHA-256, and SHA-512 digests simultaneously from any text input locally in your browser for side-by-side integrity verification.",
  },
  "devtools.chmod-calculator": {
    seoTitle: "Chmod Calculator — Linux Octal & Symbolic",
    seoDescription:
      "Calculate Linux and Unix file permissions visually with synced octal, symbolic notation, special setuid/sticky bits, and ready-to-copy chmod commands.",
  },
  "devtools.cidr-calculator": {
    seoTitle: "CIDR Calculator — IPv4 & IPv6 Subnet Tool",
    seoDescription:
      "Calculate IPv4 and IPv6 CIDR subnets with exact network, broadcast, wildcard mask, host range, binary view, IP membership checks, and subnet splitting.",
  },
  "devtools.cpp-compiler": {
    seoTitle: "Online C++ Compiler — Run Modern GCC C++",
    seoDescription:
      "Write, compile, and execute modern C++ code with GCC directly in your browser—pass custom stdin, debug exact compiler errors, and test algorithms fast.",
  },
  "devtools.cron-builder": {
    seoTitle: "Cron Expression Builder — Visual Schedule",
    seoDescription:
      "Build valid 5-field crontab schedules visually for minutes, hours, days, and weekdays with plain-English summaries and copyable cron syntax online.",
  },
  "devtools.cron-parser": {
    seoTitle: "Cron Expression Parser — Explain Crontab",
    seoDescription:
      "Validate 5-field cron expressions and translate cryptic crontab syntax into plain-English schedules and upcoming run times locally in your browser.",
  },
  "devtools.csharp-compiler": {
    seoTitle: "Online C# Compiler — Run .NET Code Free",
    seoDescription:
      "Write and run C# code on .NET directly inside your browser with stdin support, fast compilation feedback, and clear console output—nothing to install.",
  },
  "devtools.css-formatter": {
    seoTitle: "CSS Formatter & Beautifier — Free Online",
    seoDescription:
      "Beautify messy or minified CSS stylesheets with clean indentation, consistent braces, and readable selector spacing locally in your browser—no uploads.",
  },
  "devtools.css-minifier": {
    seoTitle: "CSS Minifier — Compress Stylesheets Free",
    seoDescription:
      "Strip CSS comments, redundant whitespace, and trailing semicolons to shrink stylesheet payloads for faster page loads locally inside your browser.",
  },
  "devtools.csv-column-extractor": {
    seoTitle: "CSV Column Extractor — Pull Fields by Name",
    seoDescription:
      "Extract specific CSV columns by header name or one-based column index while preserving quoted commas and line endings locally in your browser.",
  },
  "devtools.csv-delimiter-converter": {
    seoTitle: "CSV Delimiter Converter — Comma, Semicolon",
    seoDescription:
      "Switch CSV separators between commas, semicolons, pipes, and custom delimiters without corrupting quoted text values locally in your browser.",
  },
  "devtools.csv-duplicate-remover": {
    seoTitle: "CSV Duplicate Row Remover — Clean Data Free",
    seoDescription:
      "Deduplicate repeated CSV rows while keeping headers and first occurrences intact, with live preview and clean CSV download locally in your browser.",
  },
  "devtools.csv-filter": {
    seoTitle: "CSV Row Filter — Search & Keep Matching",
    seoDescription:
      "Filter large CSV files to keep rows matching specific text across all fields or a single chosen column privately in your browser with zero uploads.",
  },
  "devtools.csv-formatter": {
    seoTitle: "CSV Formatter — Normalize Quoting & Rows",
    seoDescription:
      "Clean up inconsistent CSV files by normalizing quotes, trimming extra spaces, and standardizing row structure locally in your browser—no uploads.",
  },
  "devtools.csv-sorter": {
    seoTitle: "CSV Sorter Online — Sort Rows by Column",
    seoDescription:
      "Sort CSV records ascending or descending by any named header or column number with numeric and text ordering locally in your browser—zero uploads.",
  },
  "devtools.csv-to-json": {
    seoTitle: "CSV to JSON Converter — Free Local Online",
    seoDescription:
      "Convert CSV and delimited spreadsheet data into structured JSON arrays of objects with automatic header mapping locally in your browser—no uploads.",
  },
  "devtools.csv-to-markdown-table": {
    seoTitle: "CSV to Markdown Table — Free Docs Converter",
    seoDescription:
      "Transform CSV spreadsheet rows into cleanly aligned Markdown pipe tables for README files and technical docs instantly in your browser—zero uploads.",
  },
  "devtools.csv-to-table": {
    seoTitle: "CSV to HTML Table Generator — Clean Markup",
    seoDescription:
      "Convert CSV data into accessible semantic HTML table markup with proper thead and tbody tags ready to paste into web pages locally in your browser.",
  },
  "devtools.csv-to-tsv": {
    seoTitle: "CSV to TSV Converter — Comma to Tab Local",
    seoDescription:
      "Convert comma-separated CSV files into tab-separated TSV format cleanly while handling embedded quotes and commas locally inside your browser.",
  },
  "devtools.csv-validator": {
    seoTitle: "CSV Validator — Check Headers & Row Widths",
    seoDescription:
      "Check CSV files for malformed quotes, missing headers, and mismatched column counts with clear line-level diagnostics locally in your browser.",
  },
  "devtools.csv-viewer": {
    seoTitle: "CSV Viewer Online — Inspect Delimited Data",
    seoDescription:
      "Open and inspect CSV or TSV datasets in a clean, readable spreadsheet-style table directly in your browser without uploading confidential records.",
  },
  "devtools.curl-to-axios": {
    seoTitle: "cURL to Axios Converter — JavaScript HTTP",
    seoDescription:
      "Translate cURL commands into clean Axios JavaScript request code with headers, auth, and JSON payloads while flagging unsupported cURL flags locally.",
  },
  "devtools.curl-to-code": {
    seoTitle: "cURL to Code — Python, Go, PHP, Rust & Node",
    seoDescription:
      "Convert cURL commands into idiomatic Python requests, Go net/http, PHP cURL, Rust reqwest, or Node.js code locally in your browser—secrets stay private.",
  },
  "devtools.curl-to-fetch": {
    seoTitle: "cURL to Fetch Converter — Browser JS API",
    seoDescription:
      "Convert cURL HTTP requests into native JavaScript fetch() code with method, headers, credentials, and body options directly in your browser—no upload.",
  },
  "devtools.data-pipeline": {
    seoTitle: "Workflow Studio — Local File & Data Chains",
    seoDescription:
      "Build reusable visual node pipelines chaining Image, PDF, Video, Audio, and Data transforms locally in your browser with live previews and ZIP export.",
  },
  "devtools.date-difference": {
    seoTitle: "Date Difference Calculator — Days & Duration",
    seoDescription:
      "Calculate exact elapsed years, months, days, hours, and seconds between any two dates or timestamps instantly in your browser with clear breakdowns.",
  },
  "devtools.dns-checker": {
    seoTitle: "DNS & Email Records Checker — MX, SPF, TXT",
    seoDescription:
      "Query live public DNS records including A, AAAA, CNAME, MX, NS, and TXT/SPF/DMARC entries via DNS-over-HTTPS to troubleshoot domain and email setup.",
  },
  "devtools.docker-compose-converter": {
    seoTitle: "Docker Run to Compose Converter — 2-Way",
    seoDescription:
      "Convert docker run CLI commands into clean docker-compose.yml files—or turn multi-service Compose YAML back into runnable docker run commands locally.",
  },
  "devtools.domain-age-checker": {
    seoTitle: "Domain Age & WHOIS Checker — Live RDAP Tool",
    seoDescription:
      "Look up domain creation date, exact age, expiry date, registrar, and status flags using public RDAP registration data right inside your browser.",
  },
  "devtools.domain-rating-checker": {
    seoTitle: "Domain Rating Checker — Website Authority",
    seoDescription:
      "Check the Domain Rating (DR) authority score for any website domain in seconds to evaluate backlink strength, SEO outreach targets, and competitors.",
  },
  "devtools.duplicate-line-remover": {
    seoTitle: "Duplicate Line Remover — Dedupe Text Lists",
    seoDescription:
      "Strip repeated lines from logs, keyword lists, or text files while preserving original order and case options locally in your browser—zero uploads.",
  },
  "devtools.duplicate-word-remover": {
    seoTitle: "Duplicate Word Remover — Clean Repeated Text",
    seoDescription:
      "Find and remove repeated words from sentences or keyword lists while preserving first occurrences and spacing directly in your browser—100% local.",
  },
  "devtools.env-to-json": {
    seoTitle: ".env to JSON Converter — Redact Secrets",
    seoDescription:
      "Convert .env files to JSON and back with multiline quote support, key sorting, type inference, and one-click secret redaction locally in your browser.",
  },
  "devtools.erd-studio": {
    seoTitle: "Database ERD Studio — SQL, DBML & Postgres",
    seoDescription:
      "Design, visualize, and lint database schemas from SQL DDL, DBML, or Prisma on an interactive ERD board, export ORM code, and run live local Postgres.",
  },
  "devtools.find-and-replace": {
    seoTitle: "Find and Replace Text — Literal & Regex",
    seoDescription:
      "Search and replace literal substrings or regular expression matches across large text blocks with live match counts locally in your browser—no upload.",
  },
  "devtools.gitignore-generator": {
    seoTitle: ".gitignore Generator — Multi-Stack Builder",
    seoDescription:
      "Build clean, deduplicated .gitignore files from curated templates for Node.js, Next.js, Python, Go, Rust, Docker, and 15+ stacks in your browser.",
  },
  "devtools.go-compiler": {
    seoTitle: "Online Go Compiler — Run Golang Code Free",
    seoDescription:
      "Write and run Go programs directly in your browser with fast compilation, stdin input, and clear error diagnostics—test Go packages with zero install.",
  },
  "devtools.graphql-formatter": {
    seoTitle: "GraphQL Formatter & Validator — Query & SDL",
    seoDescription:
      "Format, validate, minify, and sort GraphQL queries, mutations, fragments, and SDL schemas—or bundle operations into HTTP JSON payloads locally.",
  },
  "devtools.har-analyzer": {
    seoTitle: "HAR Analyzer & Secret Sanitizer — Local",
    seoDescription:
      "Inspect HAR network captures with timing waterfalls, slow-TTFB diagnostics, cURL replay, and auditable token redaction 100% locally in your browser.",
  },
  "devtools.hash-compare": {
    seoTitle: "Hash Compare — Constant-Time Digest Check",
    seoDescription:
      "Compare two cryptographic hashes or file checksums side by side using constant-time matching to verify integrity accurately locally in your browser.",
  },
  "devtools.hex-to-text": {
    seoTitle: "Hex to Text Converter — Decode UTF-8 Bytes",
    seoDescription:
      "Decode space-separated or raw hexadecimal byte strings back into readable UTF-8 and ASCII text instantly in your browser without sending data online.",
  },
  "devtools.hmac-generator": {
    seoTitle: "HMAC Signature Generator — SHA-256 & SHA-512",
    seoDescription:
      "Compute keyed HMAC-SHA1, HMAC-SHA256, and HMAC-SHA512 webhook and API signatures in hex or Base64 locally so your secret keys never leave your device.",
  },
  "devtools.html-compiler": {
    seoTitle: "Online HTML Compiler — Live HTML, CSS & JS",
    seoDescription:
      "Write HTML, CSS, and JavaScript side by side and preview interactive web pages live in your browser sandbox with instant reload and zero setup.",
  },
  "devtools.html-decoder": {
    seoTitle: "HTML Entity Decoder — Unescape Characters",
    seoDescription:
      "Decode named, decimal, and hexadecimal HTML entities back into readable plain text safely inside your browser with instant copy and zero uploads.",
  },
  "devtools.html-encoder": {
    seoTitle: "HTML Entity Encoder — Escape Reserved Chars",
    seoDescription:
      "Escape reserved HTML characters like angle brackets, quotes, and ampersands into safe HTML entities to prevent markup breaks locally in your browser.",
  },
  "devtools.html-formatter": {
    seoTitle: "HTML Formatter & Beautifier — Free Online",
    seoDescription:
      "Format minified or tangled HTML markup with clean nested indentation and readable tag structure directly inside your browser—instant copy, no upload.",
  },
  "devtools.html-viewer": {
    seoTitle: "HTML Viewer Online — Sandboxed Preview Tool",
    seoDescription:
      "Paste raw HTML snippets to render and inspect how they display inside an isolated sandboxed preview frame directly in your browser without hosting.",
  },
  "devtools.http-status-codes": {
    seoTitle: "HTTP Status Code Lookup — 1xx to 5xx Guide",
    seoDescription:
      "Search HTTP response status codes by number or phrase to understand 2xx success, 3xx redirect, 4xx client, and 5xx server meanings with API guidance.",
  },
  "devtools.iso-date-converter": {
    seoTitle: "ISO 8601 Date Converter — UTC & Local Tool",
    seoDescription:
      "Normalize date strings into standard ISO 8601, RFC 3339, UTC, local timezone, and Unix epoch representations with instant copy locally in your browser.",
  },
  "devtools.java-compiler": {
    seoTitle: "Online Java Compiler — Run Modern Java Code",
    seoDescription:
      "Compile and run Java classes directly in your browser with custom stdin input, clear javac error traces, and live console output—no JDK install needed.",
  },
  "devtools.javascript-compiler": {
    seoTitle: "Online JavaScript Compiler — Run Node JS",
    seoDescription:
      "Execute modern JavaScript and Node.js snippets right in your browser with stdin support, formatted stdout, and exact stack traces—zero local setup.",
  },
  "devtools.javascript-formatter": {
    seoTitle: "JavaScript Formatter & Beautifier — Online",
    seoDescription:
      "Beautify compact or unformatted JavaScript source code with clean indentation, line breaks, and readable block structure locally in your browser.",
  },
  "devtools.javascript-minifier": {
    seoTitle: "JavaScript Minifier — Strip Whitespace Free",
    seoDescription:
      "Remove comments and safe redundant whitespace from JavaScript files to reduce script size before deployment directly in your browser—zero uploads.",
  },
  "devtools.json-array-to-table": {
    seoTitle: "JSON Array to Table — Flatten to HTML Grid",
    seoDescription:
      "Turn an array of JSON objects into a clean, flattened HTML table with automatic column headers ready to inspect or copy locally in your browser.",
  },
  "devtools.json-diff": {
    seoTitle: "JSON Diff Checker — Compare Two JSON Files",
    seoDescription:
      "Compare two JSON payloads side by side to highlight added, removed, and modified keys and values regardless of formatting locally in your browser.",
  },
  "devtools.json-editor": {
    seoTitle: "JSON Editor — Fix Broken JSON & Edit Live",
    seoDescription:
      "Edit structured JSON interactively and auto-repair trailing commas, single quotes, or malformed syntax locally in your browser without uploading data.",
  },
  "devtools.json-escape": {
    seoTitle: "JSON String Escape — Quote & Backslash Tool",
    seoDescription:
      "Escape multiline text, quotes, tabs, and backslashes into valid JSON string literals for API payloads and config files locally in your browser.",
  },
  "devtools.json-formatter": {
    seoTitle: "JSON Formatter & Beautifier — Free Local",
    seoDescription:
      "Pretty-print and indent raw JSON with customizable spacing and instant syntax highlighting directly in your browser—100% private with zero uploads.",
  },
  "devtools.json-key-extractor": {
    seoTitle: "JSON Key Extractor — List All Object Paths",
    seoDescription:
      "Extract every nested property name and dot-notation key path from complex JSON documents to map API payloads quickly locally in your browser.",
  },
  "devtools.json-minifier": {
    seoTitle: "JSON Minifier — Compact Single-Line JSON",
    seoDescription:
      "Remove insignificant whitespace, newlines, and indentation from JSON payloads to produce compact single-line output locally in your browser—no upload.",
  },
  "devtools.json-path-tester": {
    seoTitle: "JSONPath Tester — Query Nested JSON Live",
    seoDescription:
      "Evaluate dot, bracket, array-index, and wildcard JSONPath expressions against sample JSON payloads and inspect matched results locally in your browser.",
  },
  "devtools.json-schema-generator": {
    seoTitle: "JSON Schema Generator — Infer Draft Schema",
    seoDescription:
      "Infer a clean JSON Schema with property types, nested objects, and required fields automatically from sample JSON data locally in your browser.",
  },
  "devtools.json-schema-validator": {
    seoTitle: "JSON Schema Validator — Verify Data Rules",
    seoDescription:
      "Validate JSON documents against JSON Schema type, required, enum, and pattern constraints with clear path-level error reports locally in your browser.",
  },
  "devtools.json-sorter": {
    seoTitle: "JSON Key Sorter — Alphabetize Nested Keys",
    seoDescription:
      "Recursively sort JSON object keys alphabetically in ascending or descending order to normalize config files for clean diffs locally in your browser.",
  },
  "devtools.json-to-csv": {
    seoTitle: "JSON to CSV Converter — Flatten & Export",
    seoDescription:
      "Convert JSON object arrays into spreadsheet-ready CSV files with nested-field flattening and instant download locally in your browser—zero uploads.",
  },
  "devtools.json-to-typescript": {
    seoTitle: "JSON to TypeScript — Generate Interfaces",
    seoDescription:
      "Infer strongly typed TypeScript interfaces and nested object types directly from sample API JSON responses locally in your browser with one-click copy.",
  },
  "devtools.json-to-xml": {
    seoTitle: "JSON to XML Converter — Free Local Online",
    seoDescription:
      "Convert nested JSON objects and arrays into well-formed, indented XML documents for SOAP APIs and legacy integrations locally in your browser.",
  },
  "devtools.json-to-yaml": {
    seoTitle: "JSON to YAML Converter — Clean Config Tool",
    seoDescription:
      "Translate JSON payloads into clean, readable YAML files for CI pipelines and container configs with accurate indentation locally in your browser.",
  },
  "devtools.json-unescape": {
    seoTitle: "JSON Unescape Tool — Decode String Escapes",
    seoDescription:
      "Unescape JSON string sequences including quotes, newlines, tabs, and Unicode escapes back into readable raw text instantly inside your browser.",
  },
  "devtools.json-validator": {
    seoTitle: "JSON Validator & Linter — Check Syntax Free",
    seoDescription:
      "Validate JSON syntax strictly against RFC 8259, pinpoint exact error locations, and inspect root data types locally in your browser with zero uploads.",
  },
  "devtools.json-viewer": {
    seoTitle: "JSON Tree Viewer — Search Nested Data Local",
    seoDescription:
      "Browse large nested JSON documents in a collapsible, searchable tree view with key counts and value filtering locally in your browser—zero uploads.",
  },
  "devtools.json-visualizer": {
    seoTitle: "JSON Visualizer — Interactive Node Graph",
    seoDescription:
      "Transform any JSON payload into a zoomable node-graph diagram with key-value search, subtree folding, JSONPath lookup, and crisp SVG or PNG export.",
  },
  "devtools.jwt-decoder": {
    seoTitle: "JWT Decoder Online — Inspect Token Claims",
    seoDescription:
      "Decode JSON Web Token headers and payloads locally in your browser to inspect claims, roles, and algorithms without ever sending tokens to a server.",
  },
  "devtools.jwt-expiration-checker": {
    seoTitle: "JWT Expiration Checker — Inspect exp & nbf",
    seoDescription:
      "Check whether a JWT is active, not yet valid, or expired by decoding iat, nbf, and exp timestamps into human-readable local and UTC times privately.",
  },
  "devtools.jwt-generator": {
    seoTitle: "JWT Generator & Signer — HS256, RS256, ES256",
    seoDescription:
      "Create and sign JSON Web Tokens locally with HS256, HS384, HS512, RS256, or ES256, generate test keys, and add standard claims without server uploads.",
  },
  "devtools.kotlin-compiler": {
    seoTitle: "Online Kotlin Compiler — Run Kotlin Code",
    seoDescription:
      "Write and execute Kotlin code directly in your browser with stdin support, fast compiler diagnostics, and live output—test coroutines or syntax fast.",
  },
  "devtools.log-sql-explorer": {
    seoTitle: "Log Viewer & SQL Explorer — JSONL & CSV",
    seoDescription:
      "Inspect JSONL, server logs, and CSV files locally with interactive error timelines, structured filtering, and full SQL queries—zero cloud log uploads.",
  },
  "devtools.lorem-ipsum-generator": {
    seoTitle: "Lorem Ipsum Generator — Paragraphs & Words",
    seoDescription:
      "Generate clean Lorem Ipsum placeholder paragraphs, sentences, or word counts for wireframes and design mockups with one-click copy in your browser.",
  },
  "devtools.markdown-previewer": {
    seoTitle: "Markdown Previewer — Live Split Editor",
    seoDescription:
      "Write and preview formatted Markdown documents live side by side inside a safe sandboxed renderer for READMEs and technical notes—free, zero signup.",
  },
  "devtools.markdown-to-html": {
    seoTitle: "Markdown to HTML Converter — Clean Markup",
    seoDescription:
      "Convert Markdown headings, lists, links, and code blocks into clean, standards-compliant HTML markup ready to copy or embed locally in your browser.",
  },
  "devtools.md5-generator": {
    seoTitle: "MD5 Hash Generator — Free Local Digest Tool",
    seoDescription:
      "Generate 32-character hexadecimal MD5 checksums from any UTF-8 text for legacy compatibility checks and cache keys directly inside your browser.",
  },
  "devtools.meta-tag-generator": {
    seoTitle: "SEO Meta Tag Generator — Title, OG & Robots",
    seoDescription:
      "Create clean HTML title, meta description, canonical, robots, and Open Graph social sharing tags ready to paste into your site head in seconds.",
  },
  "devtools.mock-data-generator": {
    seoTitle: "Mock Data Generator — SQL, JSON, CSV & TS",
    seoDescription:
      "Generate realistic multi-table relational test datasets with foreign keys and export clean JSON, CSV, SQL seeds, TypeScript, or SQLite files locally.",
  },
  "devtools.nanoid-generator": {
    seoTitle: "Nano ID Generator — URL-Safe Short IDs",
    seoDescription:
      "Generate compact, collision-resistant, URL-safe Nano IDs with custom lengths and alphabets using secure browser randomness—instant bulk copy free.",
  },
  "devtools.open-graph-preview": {
    seoTitle: "Open Graph Preview — Check Social Link Cards",
    seoDescription:
      "Inspect any page's Open Graph and social card metadata and preview how titles, descriptions, and images render when shared across social feeds.",
  },
  "devtools.openapi-viewer": {
    seoTitle: "OpenAPI Viewer & Validator — YAML & JSON",
    seoDescription:
      "Validate and explore OpenAPI 3.0, 3.1, and 2.0 YAML or JSON API specs interactively with resolved schemas, parameter tables, and one-click cURL.",
  },
  "devtools.password-generator": {
    seoTitle: "Secure Password Generator — Local CSPRNG",
    seoDescription:
      "Create strong, unpredictable passwords and passphrases with custom length and character sets using cryptographically secure local browser randomness.",
  },
  "devtools.php-compiler": {
    seoTitle: "Online PHP Compiler — Run PHP 8 Code Free",
    seoDescription:
      "Write and execute PHP 8 scripts right in your browser with stdin support, instant stdout output, and clear parse or runtime error messages—no setup.",
  },
  "devtools.python-compiler": {
    seoTitle: "Online Python Compiler — Run Python 3 Free",
    seoDescription:
      "Write and run Python 3 code directly in your browser with custom stdin input, fast execution, and exact traceback diagnostics—nothing to install.",
  },
  "devtools.qr-code-generator": {
    seoTitle: "Free QR Code Generator — Download Clean PNG",
    seoDescription:
      "Create crisp scannable QR codes for URLs, Wi-Fi credentials, emails, or plain text with configurable sizing and instant PNG download—no tracking.",
  },
  "devtools.random-number-generator": {
    seoTitle: "Random Number Generator — Int & Decimal",
    seoDescription:
      "Generate cryptographically unbiased random integers or decimals within any min-max range for testing, sampling, and draws locally in your browser.",
  },
  "devtools.random-string-generator": {
    seoTitle: "Random String Generator — Custom Charsets",
    seoDescription:
      "Generate bulk random alphanumeric, hex, or custom-charset strings with exact lengths using secure local browser randomness for test fixtures and keys.",
  },
  "devtools.react-compiler": {
    seoTitle: "Online React Compiler — Live JSX & TSX",
    seoDescription:
      "Prototype React JSX and TypeScript components with Tailwind CSS live in your browser—edit state, inspect instant UI updates, and share clean code.",
  },
  "devtools.regex-generator": {
    seoTitle: "Regex Generator — Common Validation Patterns",
    seoDescription:
      "Build tested regular expression patterns for emails, URLs, phone numbers, dates, and identifiers with clear syntax explanations right in your browser.",
  },
  "devtools.regex-tester": {
    seoTitle: "Regex Tester Online — Match & Capture Groups",
    seoDescription:
      "Test JavaScript regular expressions live with flag toggles, highlighted matches, numbered capture groups, and index positions locally in your browser.",
  },
  "devtools.robots-txt-generator": {
    seoTitle: "Robots.txt Generator — Crawl Rules & Sitemap",
    seoDescription:
      "Generate valid robots.txt files with user-agent allow and disallow directives plus XML sitemap references to control search engine crawling cleanly.",
  },
  "devtools.ruby-compiler": {
    seoTitle: "Online Ruby Compiler — Run Ruby Scripts",
    seoDescription:
      "Write and run Ruby scripts directly in your browser with stdin support and clear stdout or exception output—prototype Ruby logic with zero install.",
  },
  "devtools.rust-compiler": {
    seoTitle: "Online Rust Compiler — Run Rust Code Free",
    seoDescription:
      "Compile and run Rust code in your browser with custom stdin, full borrow-checker diagnostics, and live output—test Rust snippets with zero toolchain.",
  },
  "devtools.schema-type-generator": {
    seoTitle: "Schema & Type Generator — Zod, Go, Rust",
    seoDescription:
      "Convert JSON, OpenAPI, or SQL DDL into TypeScript, Zod, Python, Go, Rust, Prisma, and Drizzle models locally in your browser—instant multi-target code.",
  },
  "devtools.sha1-generator": {
    seoTitle: "SHA-1 Hash Generator — Free Local Checksum",
    seoDescription:
      "Compute 40-character hexadecimal SHA-1 digests from UTF-8 text locally in your browser for legacy verification and compatibility checks—zero uploads.",
  },
  "devtools.sha256-generator": {
    seoTitle: "SHA-256 Hash Generator — Free Local Digest",
    seoDescription:
      "Generate cryptographic 64-character SHA-256 hashes from text strings locally in your browser for integrity checks, tokens, and API verification.",
  },
  "devtools.sha512-generator": {
    seoTitle: "SHA-512 Hash Generator — Free Local Digest",
    seoDescription:
      "Compute high-strength 128-character SHA-512 cryptographic digests from any text directly in your browser with one-click copy and zero server transfer.",
  },
  "devtools.sitemap-generator": {
    seoTitle: "XML Sitemap Generator — Build sitemap.xml",
    seoDescription:
      "Convert a list of website URLs into a valid, search-engine-ready sitemap.xml file with optional lastmod, changefreq, and priority tags in seconds.",
  },
  "devtools.slug-generator": {
    seoTitle: "URL Slug Generator — Clean SEO Permalinks",
    seoDescription:
      "Convert article titles and headings into clean, lowercase, hyphenated URL-safe slugs with accent normalization and punctuation cleanup in your browser.",
  },
  "devtools.sql-compiler": {
    seoTitle: "Online SQL Compiler — SQLite & PostgreSQL",
    seoDescription:
      "Write and execute SQLite or PostgreSQL queries directly in your browser sandbox and inspect results in clean formatted tables—nothing to install.",
  },
  "devtools.sqlite-explorer": {
    seoTitle: "SQLite Explorer — Open .sqlite & .db Local",
    seoDescription:
      "Open .sqlite and .db database files locally in your browser to browse tables, schemas, and indexes, run SQL queries, and export CSV or JSON safely.",
  },
  "devtools.tailwind-playground": {
    seoTitle: "Tailwind CSS v4 Playground — Live Editor",
    seoDescription:
      "Prototype responsive HTML and Tailwind CSS v4 layouts live in your browser with custom CSS, viewport presets, starter templates, and HTML export.",
  },
  "devtools.text-case-converter": {
    seoTitle: "Text Case Converter — camelCase, snake_case",
    seoDescription:
      "Convert text and code identifiers between camelCase, PascalCase, snake_case, kebab-case, Title Case, and UPPERCASE instantly inside your browser.",
  },
  "devtools.text-diff-checker": {
    seoTitle: "Text Diff Checker — Compare Text Side by Side",
    seoDescription:
      "Compare two blocks of text or code line by line to spot insertions, deletions, and edits immediately inside your browser—100% private, no uploads.",
  },
  "devtools.text-reverser": {
    seoTitle: "Text Reverser Online — Flip Chars or Lines",
    seoDescription:
      "Reverse text character by character, word by word, or line by line in one click with live output and instant copy directly inside your browser.",
  },
  "devtools.text-sorter": {
    seoTitle: "Text Line Sorter — Alphabetical & Reverse",
    seoDescription:
      "Sort lines of text alphabetically, in reverse order, or by length with case-sensitivity controls locally in your browser—fast cleanup, zero uploads.",
  },
  "devtools.text-to-binary": {
    seoTitle: "Text to Binary Converter — UTF-8 to 8-Bit",
    seoDescription:
      "Encode ASCII and UTF-8 text strings into space-separated 8-bit binary bytes with instant output and one-click copy locally inside your browser.",
  },
  "devtools.text-to-hex": {
    seoTitle: "Text to Hex Converter — UTF-8 Hexadecimal",
    seoDescription:
      "Convert plain UTF-8 text into uppercase or lowercase hexadecimal byte sequences with configurable delimiters directly inside your browser—no uploads.",
  },
  "devtools.timestamp-converter": {
    seoTitle: "Unix Timestamp Converter — Epoch & Date",
    seoDescription:
      "Convert Unix epoch timestamps in seconds or milliseconds to UTC and local dates—or turn human-readable dates back into Unix timestamps instantly.",
  },
  "devtools.tsv-to-csv": {
    seoTitle: "TSV to CSV Converter — Tab to Comma Local",
    seoDescription:
      "Convert tab-separated TSV files into properly quoted comma-separated CSV spreadsheets directly in your browser with instant download and zero uploads.",
  },
  "devtools.typescript-compiler": {
    seoTitle: "Online TypeScript Compiler — Run TS Code",
    seoDescription:
      "Type-check and run TypeScript code live in your browser with stdin support, instant console output, and precise compiler error messages—zero setup.",
  },
  "devtools.unicode-decoder": {
    seoTitle: "Unicode Decoder — Unescape \\u Sequences",
    seoDescription:
      "Decode JavaScript and JSON Unicode escape sequences like \\u0041 and surrogate pairs back into readable UTF-8 characters locally in your browser.",
  },
  "devtools.unicode-encoder": {
    seoTitle: "Unicode Encoder — Text to Code-Point Escape",
    seoDescription:
      "Convert text and symbols into escaped Unicode code-point sequences for JavaScript, JSON, or CSS strings locally in your browser with one-click copy.",
  },
  "devtools.url-decoder": {
    seoTitle: "URL Decoder Online — Unescape Percent Text",
    seoDescription:
      "Decode percent-encoded URLs, query strings, and URI components back into clean readable UTF-8 text locally in your browser with zero server tracking.",
  },
  "devtools.url-encoder": {
    seoTitle: "URL Encoder Online — Percent-Encode URIs",
    seoDescription:
      "Percent-encode full URLs or query parameter values safely for HTTP requests and links directly inside your browser—instant copy and zero uploads.",
  },
  "devtools.url-query-builder": {
    seoTitle: "URL Query Builder — Append Encoded Params",
    seoDescription:
      "Assemble clean URLs by adding, editing, and percent-encoding key-value query parameters against any base endpoint locally inside your browser.",
  },
  "devtools.url-query-parser": {
    seoTitle: "URL Query Parser — Extract Params to JSON",
    seoDescription:
      "Parse complex URL query strings into readable key-value tables and structured JSON objects with automatic percent-decoding locally in your browser.",
  },
  "devtools.utm-builder": {
    seoTitle: "UTM Builder — Create Campaign Tracking URLs",
    seoDescription:
      "Generate properly formatted campaign tracking links with utm_source, utm_medium, utm_campaign, term, and content parameters ready to copy in seconds.",
  },
  "devtools.uuid-generator": {
    seoTitle: "UUID Generator — Bulk v1, v3, v4, v5 & v7",
    seoDescription:
      "Generate standard UUID v1, v3, v4, v5, v6, and sortable v7 GUID identifiers in bulk with uppercase or hyphen options locally inside your browser.",
  },
  "devtools.whitespace-remover": {
    seoTitle: "Whitespace Remover — Trim Spaces & Blanks",
    seoDescription:
      "Strip leading or trailing spaces, collapse repeated whitespace, remove blank lines, and normalize tabs across text blocks locally in your browser.",
  },
  "devtools.word-counter": {
    seoTitle: "Word Counter Online — Words & Reading Time",
    seoDescription:
      "Count words, characters, sentences, paragraphs, lines, and estimated reading time in real time as you write or paste text privately in your browser.",
  },
  "devtools.xml-to-json": {
    seoTitle: "XML to JSON Converter — Elements & Attrs",
    seoDescription:
      "Parse XML documents including nested elements and attributes into clean, formatted JSON structures directly inside your browser without file uploads.",
  },
  "devtools.yaml-to-json": {
    seoTitle: "YAML to JSON Converter — Free Local Online",
    seoDescription:
      "Convert YAML configuration files into strictly valid, pretty-printed JSON with syntax error checking locally in your browser—private with no uploads.",
  },
  "media.audio-converter": {
    seoTitle: "Audio Converter — MP3, WAV, FLAC, OGG, M4A",
    seoDescription:
      "Convert audio files between MP3, WAV, OGG, FLAC, and M4A with custom bitrates and mono or stereo output locally in your browser—no upload wait times.",
  },
  "media.audio-podcast-editor": {
    seoTitle: "Audio & Podcast Editor — Cut & Normalize",
    seoDescription:
      "Edit audio waveforms in your browser, trim clips, strip dead-air silence automatically, add fades, and normalize podcast loudness locally—no uploads.",
  },
  "media.avif-converter": {
    seoTitle: "AVIF Converter — AVIF to PNG, JPG & WebP",
    seoDescription:
      "Convert AVIF images to PNG, JPG, or WebP—or encode photos into modern AVIF—locally in your browser with batch processing and one-click ZIP export.",
  },
  "media.background-remover": {
    seoTitle: "Free Background Remover — Local HD Cutout",
    seoDescription:
      "Remove image backgrounds at full resolution locally in your browser with zero paywalls or uploads, and export transparent PNG, WebP, or solid cutouts.",
  },
  "media.barcode-generator": {
    seoTitle: "Barcode Generator — CODE 128, EAN-13 & UPC",
    seoDescription:
      "Create crisp vector barcodes in CODE 128, EAN-13, UPC-A, CODE 39, ITF-14, and MSI formats with live validation and instant SVG or 2x PNG download.",
  },
  "media.blur-image": {
    seoTitle: "Blur & Pixelate Image — Free Local Censor",
    seoDescription:
      "Blur, pixelate, or black out faces, license plates, and private text in photos using interactive region selection locally in your browser—zero upload.",
  },
  "media.combine-images": {
    seoTitle: "Combine Images Online — Horizontal & Grid",
    seoDescription:
      "Stitch multiple photos together horizontally, vertically, or in a custom grid collage with adjustable spacing and alignment locally in your browser.",
  },
  "media.compress-image": {
    seoTitle: "Compress Image Online — Free Local Shrink",
    seoDescription:
      "Shrink JPG, PNG, and WebP file sizes while preserving dimensions and sharp visual quality locally in your browser—batch compress with zero uploads.",
  },
  "media.compress-video": {
    seoTitle: "Compress Video Online — Shrink MP4 & MOV",
    seoDescription:
      "Reduce MP4, WebM, and MOV video file sizes with quality presets, optional width resizing, and audio removal locally in your browser—no slow uploads.",
  },
  "media.crop-image": {
    seoTitle: "Crop Image Online — Free Aspect Ratio Tool",
    seoDescription:
      "Crop JPG, PNG, and WebP photos freely or lock to standard 1:1, 16:9, 4:3, and portrait aspect ratios directly in your browser with zero uploads.",
  },
  "media.extract-audio": {
    seoTitle: "Extract Audio from Video — MP4 to MP3/WAV",
    seoDescription:
      "Rip MP3, WAV, OGG, or M4A audio tracks from MP4, WebM, and MOV videos with selectable bitrate directly in your browser—fast local export, no uploads.",
  },
  "media.favicon-generator": {
    seoTitle: "Favicon Generator — Multi-Size ICO & PNG",
    seoDescription:
      "Build a complete favicon kit with multi-size favicon.ico, desktop and mobile PNG icons, site.webmanifest, and HTML head tags locally in your browser.",
  },
  "media.flip-image": {
    seoTitle: "Flip Image Online — Mirror Horizontally",
    seoDescription:
      "Mirror JPG, PNG, or WebP photos horizontally or vertically in one click with lossless preview and instant download locally in your browser.",
  },
  "media.heic-to-jpg": {
    seoTitle: "HEIC to JPG Converter — Free Local Batch",
    seoDescription:
      "Convert HEIC and HEIF mobile photos into universally compatible JPG images locally in your browser with configurable quality and zero server uploads.",
  },
  "media.heic-to-png": {
    seoTitle: "HEIC to PNG Converter — Free Local Batch",
    seoDescription:
      "Convert HEIC and HEIF photos into lossless PNG images directly inside your browser for sharp editing and compatibility—100% private, zero uploads.",
  },
  "media.image-to-base64": {
    seoTitle: "Image to Base64 & Data URI — Free Local",
    seoDescription:
      "Encode PNG, JPG, WebP, SVG, GIF, or AVIF images into Base64 Data URIs, HTML image tags, and CSS backgrounds, or decode Base64 back into image files.",
  },
  "media.jpg-to-png": {
    seoTitle: "JPG to PNG Converter — Free Local Online",
    seoDescription:
      "Convert JPG and JPEG photos into lossless PNG files locally in your browser with batch processing and instant download—private with zero uploads.",
  },
  "media.jpg-to-webp": {
    seoTitle: "JPG to WebP Converter — Free Local Online",
    seoDescription:
      "Convert JPG images into lightweight WebP files with adjustable compression quality for faster web page loads locally in your browser—no uploads.",
  },
  "media.png-to-jpg": {
    seoTitle: "PNG to JPG Converter — Free Local Online",
    seoDescription:
      "Convert heavy PNG images into compact JPG files with custom quality and background fill directly in your browser—fast batch export, zero uploads.",
  },
  "media.png-to-webp": {
    seoTitle: "PNG to WebP Converter — Free Local Online",
    seoDescription:
      "Convert PNG graphics into smaller WebP images while preserving alpha transparency and crisp edges locally in your browser without uploading files.",
  },
  "media.qr-code-scanner": {
    seoTitle: "QR Code Scanner — Image, Screenshot & Cam",
    seoDescription:
      "Decode QR codes from uploaded images, pasted screenshots, or your live webcam locally in your browser with instant URL, Wi-Fi, and email detection.",
  },
  "media.remove-image-metadata": {
    seoTitle: "Remove Image Metadata — Strip EXIF & GPS",
    seoDescription:
      "Strip hidden EXIF camera details, GPS coordinates, ICC profiles, and comments from photos locally in your browser before sharing images online.",
  },
  "media.resize-image": {
    seoTitle: "Resize Image Online — Pixels & Percentage",
    seoDescription:
      "Resize single or multiple JPG, PNG, and WebP images by exact pixel dimensions or percentage scale locally in your browser without uploading files.",
  },
  "media.rotate-image": {
    seoTitle: "Rotate Image Online — 90, 180 & 270 Deg",
    seoDescription:
      "Fix sideways or upside-down photos by rotating JPG, PNG, and WebP images 90, 180, or 270 degrees instantly in your browser with zero uploads.",
  },
  "media.social-media-image-resizer": {
    seoTitle: "Social Media Image Resizer — Preset Sizes",
    seoDescription:
      "Resize and fit photos to standard square, story, banner, thumbnail, and profile dimensions across social platforms locally in your browser—no upload.",
  },
  "media.subtitle-editor": {
    seoTitle: "Subtitle Editor — SRT/VTT & Burn into MP4",
    seoDescription:
      "Edit, sync, and validate SRT and WebVTT captions on a live video timeline, then export clean subtitle files or burn captions into MP4 locally.",
  },
  "media.trim-video": {
    seoTitle: "Trim Video Online — Free Local MP4 Cutter",
    seoDescription:
      "Cut MP4, WebM, and MOV videos to exact start and end timestamps using fast lossless stream copy or frame-accurate re-encoding locally in your browser.",
  },
  "media.video-to-gif": {
    seoTitle: "Video to GIF Converter — MP4, WebM & MOV",
    seoDescription:
      "Turn MP4, WebM, and MOV clips into smooth, palette-optimized animated GIFs with custom FPS, width, and trim controls locally in your browser.",
  },
  "media.webp-to-jpg": {
    seoTitle: "WebP to JPG Converter — Free Local Online",
    seoDescription:
      "Convert modern WebP images into universally supported JPG files with adjustable quality locally in your browser—fast batch export and zero uploads.",
  },
  "media.webp-to-png": {
    seoTitle: "WebP to PNG Converter — Free Local Online",
    seoDescription:
      "Convert WebP files into lossless PNG images while preserving transparency for design and editing workflows directly in your browser—no uploads.",
  },
  "pdf.add-page-numbers": {
    seoTitle: "Add Page Numbers to PDF — Free Local Tool",
    seoDescription:
      "Insert customizable page numbers into PDF headers or footers with custom start numbers, margins, fonts, and alignment locally in your browser—no uploads.",
  },
  "pdf.compare-pdf": {
    seoTitle: "Compare PDF — Free Local Side-by-Side Diff",
    seoDescription:
      "Compare two PDF documents line by line in side-by-side or unified diff view to spot contract or revision changes privately in your browser—no uploads.",
  },
  "pdf.compress-pdf": {
    seoTitle: "Compress PDF Online — Free Local Size Tool",
    seoDescription:
      "Reduce PDF file sizes locally in your browser using lossless document-preserving or strong compression—shrink large PDFs fast with zero server uploads.",
  },
  "pdf.crop-pdf": {
    seoTitle: "Crop PDF Online — Trim PDF Margins Locally",
    seoDescription:
      "Trim unwanted white margins and set a custom visible crop area across all or selected PDF pages directly in your browser without uploading your files.",
  },
  "pdf.delete-pdf-pages": {
    seoTitle: "Delete PDF Pages Online — Free Local Tool",
    seoDescription:
      "Remove unwanted single pages or page ranges from any PDF visually with thumbnail previews directly in your browser—100% private with zero file uploads.",
  },
  "pdf.extract-pdf-pages": {
    seoTitle: "Extract PDF Pages Online — Free Local Tool",
    seoDescription:
      "Select specific pages or ranges from a PDF and save them into a new standalone PDF document directly in your browser without uploading private files.",
  },
  "pdf.image-to-pdf": {
    seoTitle: "Image to PDF Converter — JPG, PNG & HEIC",
    seoDescription:
      "Combine JPG, PNG, WebP, or HEIC images into a single ordered PDF document with custom page orientation and margins locally in your browser—no uploads.",
  },
  "pdf.markdown-to-pdf": {
    seoTitle: "Markdown to PDF Converter — Free Local Tool",
    seoDescription:
      "Convert Markdown and HTML into clean, auto-paginated PDFs with custom page sizes, margins, typography, and page numbers locally in your browser.",
  },
  "pdf.merge-pdf": {
    seoTitle: "Merge PDF Online — Free Local PDF Combiner",
    seoDescription:
      "Combine multiple PDF files into one document in any drag-and-drop order locally in your browser—instant merging with no file limits or server uploads.",
  },
  "pdf.pdf-editor": {
    seoTitle: "Free PDF Editor — Fill Forms & Annotate",
    seoDescription:
      "Fill interactive PDF forms, highlight text, add sticky notes or annotations, and extract tables to CSV or JSON locally in your browser—zero uploads.",
  },
  "pdf.pdf-metadata-editor": {
    seoTitle: "PDF Metadata Editor — Edit & Strip Info",
    seoDescription:
      "Inspect, update, or strip PDF title, author, subject, keywords, creator, and timestamps locally in your browser to sanitize documents before sharing.",
  },
  "pdf.pdf-ocr": {
    seoTitle: "PDF OCR Online — Extract Text from Scans",
    seoDescription:
      "Run optical character recognition on scanned PDFs and PNG, JPG, or WebP images to extract selectable text locally in your browser with zero uploads.",
  },
  "pdf.pdf-to-jpg": {
    seoTitle: "PDF to JPG Converter — Free Local Renderer",
    seoDescription:
      "Convert PDF pages into crisp downloadable JPG images with configurable resolution and quality locally in your browser—private batch export, no uploads.",
  },
  "pdf.pdf-to-png": {
    seoTitle: "PDF to PNG Converter — Free Local Renderer",
    seoDescription:
      "Render PDF pages as lossless high-DPI PNG images locally in your browser and download individual pages or a complete ZIP archive with zero uploads.",
  },
  "pdf.pdf-to-text": {
    seoTitle: "PDF to Text & Markdown — Free Local Tool",
    seoDescription:
      "Extract clean selectable text or structured Markdown with inferred headings from digital PDFs locally in your browser—fast copy and download, no upload.",
  },
  "pdf.protect-pdf": {
    seoTitle: "Protect PDF — Free Local AES-256 Encryption",
    seoDescription:
      "Lock any PDF with an AES-256 password and restrict printing, editing, or copying directly in your browser—neither your file nor password is uploaded.",
  },
  "pdf.redact-pdf": {
    seoTitle: "Redact PDF Online — Permanently Black Out",
    seoDescription:
      "Permanently black out or pixelate confidential text, SSNs, and sensitive regions in PDFs locally in your browser so hidden data can never be recovered.",
  },
  "pdf.reorder-pdf-pages": {
    seoTitle: "Reorder PDF Pages Online — Free Local Tool",
    seoDescription:
      "Rearrange PDF pages visually with drag-and-drop thumbnails and export the reordered document locally in your browser with zero server uploads.",
  },
  "pdf.resize-pdf-pages": {
    seoTitle: "Resize PDF Pages — Scale to A4 or Letter",
    seoDescription:
      "Scale PDF pages cleanly to A4, US Letter, Legal, or custom millimeter and inch dimensions directly in your browser without uploading sensitive files.",
  },
  "pdf.rotate-pdf-pages": {
    seoTitle: "Rotate PDF Pages Online — Free Local Tool",
    seoDescription:
      "Fix sideways or upside-down PDFs by rotating all or selected pages by 90, 180, or 270 degrees directly in your browser with zero file uploads.",
  },
  "pdf.sign-pdf": {
    seoTitle: "Sign PDF Online Free — Local E-Signature",
    seoDescription:
      "Draw, type, or upload your signature and place dates, text, or checkmarks onto any PDF page locally in your browser—no account or server uploads.",
  },
  "pdf.split-pdf": {
    seoTitle: "Split PDF Online — Divide Pages Locally",
    seoDescription:
      "Split a large PDF into separate files by individual pages, fixed page counts, or custom page ranges locally in your browser with instant ZIP export.",
  },
  "pdf.unlock-pdf": {
    seoTitle: "Unlock PDF — Remove Passwords Locally",
    seoDescription:
      "Decrypt password-protected PDFs and remove printing, editing, or copying restrictions directly in your browser—your document and password stay private.",
  },
  "pdf.watermark-pdf": {
    seoTitle: "Watermark PDF Online — Text & Image Stamp",
    seoDescription:
      "Stamp customizable text or logo watermarks with opacity, rotation, and tiling controls onto PDF pages locally in your browser without file uploads.",
  },
};

// Order more-specific patterns first (e.g. decomposerize before composerize).
const KEYWORD_REPLACEMENTS = {
  "devtools.erd-studio": [[/pglite/i, "browser postgresql sandbox"]],
  "pdf.compress-pdf": [[/qpdf/i, "local pdf compression"]],
  "pdf.unlock-pdf": [[/qpdf/i, "local pdf unlock"]],
  "devtools.json-visualizer": [[/json\s*crack/i, "json graph viewer"]],
  "devtools.docker-compose-converter": [
    [/decomposerize/i, "docker run generator"],
    [/composerize/i, "docker compose generator"],
  ],
  "devtools.domain-rating-checker": [[/ahrefs/i, "website authority"]],
};

function cleanKeyword(toolId, value) {
  const rules = KEYWORD_REPLACEMENTS[toolId];
  if (!rules || typeof value !== "string") return value;
  for (const [pattern, replacement] of rules) {
    if (pattern.test(value)) return replacement;
  }
  return value;
}

export async function up({ tx }) {
  const toolIds = Object.keys(TOOL_SEO_METADATA);
  const { rows } = await tx.query(
    `SELECT tool_id, app, name, description, spec, translations, enabled
     FROM managed_tools
     WHERE tool_id = ANY($1)
     FOR UPDATE`,
    [toolIds],
  );

  for (const row of rows) {
    const meta = TOOL_SEO_METADATA[row.tool_id];
    if (!meta || row.app === "paperwork" || !row.spec || typeof row.spec !== "object") continue;

    const translations = row.translations && typeof row.translations === "object" ? row.translations : {};
    const en = translations.en;
    if (!en || typeof en !== "object" || !en.messages || typeof en.messages !== "object") {
      throw new Error(`Missing English translations for ${row.tool_id}.`);
    }

    const nextEnMessages = { ...en.messages };
    nextEnMessages.seoTitle = meta.seoTitle;
    nextEnMessages.seoDescription = meta.seoDescription;

    if (KEYWORD_REPLACEMENTS[row.tool_id]) {
      for (const key of Object.keys(nextEnMessages)) {
        if (key.startsWith("keywords.")) {
          nextEnMessages[key] = cleanKeyword(row.tool_id, nextEnMessages[key]);
        }
      }
    }

    // Preserve every non-English locale entry and its published status verbatim.
    const nextTranslations = {
      ...translations,
      en: {
        ...en,
        messages: nextEnMessages,
      },
    };

    const nextSpec = structuredClone(row.spec);
    if (nextSpec.content && typeof nextSpec.content === "object" && !Array.isArray(nextSpec.content)) {
      nextSpec.content.seoTitle = meta.seoTitle;
    }
    if (KEYWORD_REPLACEMENTS[row.tool_id] && Array.isArray(nextSpec.keywords)) {
      nextSpec.keywords = nextSpec.keywords.map((kw) => cleanKeyword(row.tool_id, kw));
    }

    const parsedSpec = parseToolSpec(nextSpec);
    if (!parsedSpec.ok) {
      throw new Error(`Invalid spec for ${row.tool_id}: ${parsedSpec.issues.join("; ")}`);
    }
    if (parsedSpec.spec.toolId !== row.tool_id || parsedSpec.spec.app !== row.app) {
      throw new Error(`Spec identity mismatch for ${row.tool_id}.`);
    }

    const requiredEnglish = extractToolMessages(
      overlayEnglishLists({ ...parsedSpec.spec, name: row.name, description: row.description }, nextEnMessages),
    );
    const issues = validateToolTranslation("en", nextEnMessages, requiredEnglish, {
      publish: Boolean(row.enabled) || en.status === "published",
    });
    if (issues.length > 0) {
      throw new Error(
        `Invalid English translations for ${row.tool_id}: ${issues.map((i) => `${i.key}: ${i.message}`).join("; ")}`,
      );
    }

    await tx.query(
      `UPDATE managed_tools
       SET spec = $1::json,
           translations = $2::jsonb,
           updated_at = now()
       WHERE tool_id = $3`,
      [JSON.stringify(nextSpec), JSON.stringify(nextTranslations), row.tool_id],
    );
  }
}
