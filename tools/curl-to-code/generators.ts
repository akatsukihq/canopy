import type { ParsedCurlCommand } from "../../lib/devtools/shared/curl.ts";

export const CODE_TARGETS = ["python-requests", "go-http", "php-curl", "node-fetch", "rust-reqwest"] as const;

export type CodeTarget = (typeof CODE_TARGETS)[number];

export type GeneratedCode = {
  readonly code: string;
  readonly language: string;
  readonly downloadName: string;
  readonly targetLabel: string;
};

export function isCodeTarget(value: string): value is CodeTarget {
  return (CODE_TARGETS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function splitUrlAndQuery(rawUrl: string): {
  readonly baseUrl: string;
  readonly params: readonly [string, string][];
} {
  const parsed = new URL(rawUrl);
  const params: [string, string][] = [];
  parsed.searchParams.forEach((value, key) => params.push([key, value]));
  const baseUrl = `${parsed.origin}${parsed.pathname}${parsed.hash}`;
  return { baseUrl, params };
}

function escapeDoubleQuoted(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

function escapePhpSingle(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

function toPythonLiteral(value: unknown, level = 0): string {
  const indent = "    ".repeat(level);
  const childIndent = "    ".repeat(level + 1);

  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return `"${escapeDoubleQuoted(value)}"`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item) => `${childIndent}${toPythonLiteral(item, level + 1)}`);
    return `[\n${items.join(",\n")},\n${indent}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const lines = entries.map(([k, v]) => `${childIndent}"${escapeDoubleQuoted(k)}": ${toPythonLiteral(v, level + 1)}`);
    return `{\n${lines.join(",\n")},\n${indent}}`;
  }
  return '""';
}

function parseUrlEncodedPairs(body: string): [string, string][] | null {
  try {
    const params = new URLSearchParams(body);
    const entries: [string, string][] = [];
    params.forEach((value, key) => entries.push([key, value]));
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Python (requests)
// ---------------------------------------------------------------------------

function generatePythonRequests(req: ParsedCurlCommand): string {
  const lines: string[] = ["import requests", ""];
  const { baseUrl, params } = splitUrlAndQuery(req.url);
  lines.push(`url = "${escapeDoubleQuoted(params.length > 0 ? baseUrl : req.url)}"`);

  if (params.length > 0) {
    lines.push("params = [");
    for (const [key, value] of params) {
      lines.push(`    ("${escapeDoubleQuoted(key)}", "${escapeDoubleQuoted(value)}"),`);
    }
    lines.push("]");
  }

  // Filter out Content-Type: application/json if we pass json=payload cleanly
  const emittedHeaders = req.isJsonBody
    ? req.headers.filter((h) => !(h.name.toLowerCase() === "content-type" && h.value.toLowerCase().includes("json")))
    : req.headers;

  if (emittedHeaders.length > 0) {
    lines.push("headers = {");
    for (const header of emittedHeaders) {
      lines.push(`    "${escapeDoubleQuoted(header.name)}": "${escapeDoubleQuoted(header.value)}",`);
    }
    lines.push("}");
  }

  const textFormFields = req.formFields.filter((f) => f.kind === "text");
  const fileFormFields = req.formFields.filter((f) => f.kind === "file");

  if (req.isJsonBody) {
    lines.push(`payload = ${toPythonLiteral(req.jsonBody)}`);
  } else if (req.formFields.length > 0) {
    if (textFormFields.length > 0) {
      lines.push("data = {");
      for (const field of textFormFields) {
        lines.push(`    "${escapeDoubleQuoted(field.name)}": "${escapeDoubleQuoted(field.value)}",`);
      }
      lines.push("}");
    }
    if (fileFormFields.length > 0) {
      lines.push("files = {");
      for (const field of fileFormFields) {
        if (field.contentType) {
          lines.push(
            `    "${escapeDoubleQuoted(field.name)}": ("${escapeDoubleQuoted(field.filePath)}", open("${escapeDoubleQuoted(field.filePath)}", "rb"), "${escapeDoubleQuoted(field.contentType)}"),`,
          );
        } else {
          lines.push(`    "${escapeDoubleQuoted(field.name)}": open("${escapeDoubleQuoted(field.filePath)}", "rb"),`);
        }
      }
      lines.push("}");
    }
  } else if (req.body !== undefined) {
    const pairs = req.isUrlEncodedBody ? parseUrlEncodedPairs(req.body) : null;
    if (pairs) {
      lines.push("data = {");
      for (const [k, v] of pairs) {
        lines.push(`    "${escapeDoubleQuoted(k)}": "${escapeDoubleQuoted(v)}",`);
      }
      lines.push("}");
    } else {
      lines.push(`data = "${escapeDoubleQuoted(req.body)}"`);
    }
  }

  lines.push("");

  const methodLower = req.method.toLowerCase();
  const standardMethods = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
  const callArgs: string[] = [];

  if (standardMethods.has(methodLower)) {
    callArgs.push("url");
  } else {
    callArgs.push(`"${escapeDoubleQuoted(req.method)}"`, "url");
  }

  if (params.length > 0) callArgs.push("params=params");
  if (emittedHeaders.length > 0) callArgs.push("headers=headers");
  if (req.isJsonBody) {
    callArgs.push("json=payload");
  } else if (req.formFields.length > 0) {
    if (textFormFields.length > 0) callArgs.push("data=data");
    if (fileFormFields.length > 0) callArgs.push("files=files");
  } else if (req.body !== undefined) {
    callArgs.push("data=data");
  }

  if (req.auth) {
    callArgs.push(`auth=("${escapeDoubleQuoted(req.auth.username)}", "${escapeDoubleQuoted(req.auth.password)}")`);
  }
  if (req.followRedirects) callArgs.push("allow_redirects=True");
  if (req.insecure) callArgs.push("verify=False");
  if (req.timeoutSeconds !== undefined) callArgs.push(`timeout=${req.timeoutSeconds}`);

  const fnName = standardMethods.has(methodLower) ? `requests.${methodLower}` : "requests.request";
  if (callArgs.length <= 2) {
    lines.push(`response = ${fnName}(${callArgs.join(", ")})`);
  } else {
    lines.push(`response = ${fnName}(`);
    for (const arg of callArgs) {
      lines.push(`    ${arg},`);
    }
    lines.push(")");
  }

  lines.push("response.raise_for_status()");
  lines.push("print(response.status_code)");
  lines.push("print(response.text)");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Go (net/http)
// ---------------------------------------------------------------------------

function goStringLiteral(value: string): string {
  if (!value.includes("`") && value.includes("\n")) {
    return `\`${value}\``;
  }
  return `"${escapeDoubleQuoted(value)}"`;
}

function generateGoHttp(req: ParsedCurlCommand): string {
  const hasMultipart = req.formFields.length > 0;
  const hasFileUpload = req.formFields.some((f) => f.kind === "file");
  const hasBody = !hasMultipart && req.body !== undefined;

  const imports = new Set<string>(["fmt", "io", "net/http"]);
  if (hasMultipart) {
    imports.add("bytes");
    imports.add("mime/multipart");
    if (hasFileUpload) {
      imports.add("os");
      imports.add("path/filepath");
    }
  } else if (hasBody) {
    imports.add("strings");
  }
  if (req.insecure) imports.add("crypto/tls");
  if (req.timeoutSeconds !== undefined) imports.add("time");

  const sortedImports = [...imports].sort();
  const lines: string[] = ["package main", "", "import ("];
  for (const imp of sortedImports) {
    lines.push(`\t"${imp}"`);
  }
  lines.push(")", "", "func main() {");

  let bodyExpr = "nil";
  if (hasMultipart) {
    lines.push("\tvar payload bytes.Buffer");
    lines.push("\twriter := multipart.NewWriter(&payload)");
    for (const field of req.formFields) {
      if (field.kind === "text") {
        lines.push(
          `\tif err := writer.WriteField("${escapeDoubleQuoted(field.name)}", "${escapeDoubleQuoted(field.value)}"); err != nil {`,
        );
        lines.push("\t\tpanic(err)");
        lines.push("\t}");
      } else {
        lines.push(`\tfile, err := os.Open("${escapeDoubleQuoted(field.filePath)}")`);
        lines.push("\tif err != nil {");
        lines.push("\t\tpanic(err)");
        lines.push("\t}");
        lines.push("\tdefer file.Close()");
        lines.push(
          `\tpart, err := writer.CreateFormFile("${escapeDoubleQuoted(field.name)}", filepath.Base("${escapeDoubleQuoted(field.filePath)}"))`,
        );
        lines.push("\tif err != nil {");
        lines.push("\t\tpanic(err)");
        lines.push("\t}");
        lines.push("\tif _, err := io.Copy(part, file); err != nil {");
        lines.push("\t\tpanic(err)");
        lines.push("\t}");
      }
    }
    lines.push("\tif err := writer.Close(); err != nil {");
    lines.push("\t\tpanic(err)");
    lines.push("\t}");
    lines.push("");
    bodyExpr = "&payload";
  } else if (hasBody) {
    const formatted = req.isJsonBody ? JSON.stringify(req.jsonBody, null, 2) : req.body!;
    lines.push(`\tbody := strings.NewReader(${goStringLiteral(formatted)})`);
    bodyExpr = "body";
  }

  lines.push(
    `\treq, err := http.NewRequest("${escapeDoubleQuoted(req.method)}", "${escapeDoubleQuoted(req.url)}", ${bodyExpr})`,
  );
  lines.push("\tif err != nil {");
  lines.push("\t\tpanic(err)");
  lines.push("\t}");

  if (hasMultipart) {
    lines.push('\treq.Header.Set("Content-Type", writer.FormDataContentType())');
  }
  for (const header of req.headers) {
    if (hasMultipart && header.name.toLowerCase() === "content-type") continue;
    lines.push(`\treq.Header.Set("${escapeDoubleQuoted(header.name)}", "${escapeDoubleQuoted(header.value)}")`);
  }
  if (req.auth) {
    lines.push(
      `\treq.SetBasicAuth("${escapeDoubleQuoted(req.auth.username)}", "${escapeDoubleQuoted(req.auth.password)}")`,
    );
  }

  lines.push("");
  if (req.insecure || req.timeoutSeconds !== undefined) {
    lines.push("\tclient := &http.Client{");
    if (req.timeoutSeconds !== undefined) {
      lines.push(`\t\tTimeout: ${req.timeoutSeconds} * time.Second,`);
    }
    if (req.insecure) {
      lines.push("\t\tTransport: &http.Transport{");
      lines.push("\t\t\tTLSClientConfig: &tls.Config{InsecureSkipVerify: true},");
      lines.push("\t\t},");
    }
    lines.push("\t}");
  } else {
    lines.push("\tclient := &http.Client{}");
  }

  lines.push("\tresp, err := client.Do(req)");
  lines.push("\tif err != nil {");
  lines.push("\t\tpanic(err)");
  lines.push("\t}");
  lines.push("\tdefer resp.Body.Close()");
  lines.push("");
  lines.push("\trespBody, err := io.ReadAll(resp.Body)");
  lines.push("\tif err != nil {");
  lines.push("\t\tpanic(err)");
  lines.push("\t}");
  lines.push('\tfmt.Printf("Status: %d\\n%s\\n", resp.StatusCode, string(respBody))');
  lines.push("}");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// PHP (cURL)
// ---------------------------------------------------------------------------

function generatePhpCurl(req: ParsedCurlCommand): string {
  const lines: string[] = ["<?php", "", "$ch = curl_init();", ""];

  const opts: string[] = [
    `    CURLOPT_URL => '${escapePhpSingle(req.url)}',`,
    "    CURLOPT_RETURNTRANSFER => true,",
    `    CURLOPT_CUSTOMREQUEST => '${escapePhpSingle(req.method)}',`,
  ];

  if (req.followRedirects) {
    opts.push("    CURLOPT_FOLLOWLOCATION => true,");
  }
  if (req.insecure) {
    opts.push("    CURLOPT_SSL_VERIFYPEER => false,");
    opts.push("    CURLOPT_SSL_VERIFYHOST => 0,");
  }
  if (req.timeoutSeconds !== undefined) {
    opts.push(`    CURLOPT_TIMEOUT => ${Math.ceil(req.timeoutSeconds)},`);
  }
  if (req.auth) {
    opts.push(`    CURLOPT_USERPWD => '${escapePhpSingle(`${req.auth.username}:${req.auth.password}`)}',`);
  }

  if (req.headers.length > 0) {
    const headerLines = req.headers.map((h) => `        '${escapePhpSingle(`${h.name}: ${h.value}`)}',`);
    opts.push(`    CURLOPT_HTTPHEADER => [\n${headerLines.join("\n")}\n    ],`);
  }

  if (req.formFields.length > 0) {
    const fieldLines = req.formFields.map((field) => {
      if (field.kind === "text") {
        return `        '${escapePhpSingle(field.name)}' => '${escapePhpSingle(field.value)}',`;
      }
      const mimeArg = field.contentType ? `, '${escapePhpSingle(field.contentType)}'` : "";
      return `        '${escapePhpSingle(field.name)}' => new CURLFile('${escapePhpSingle(field.filePath)}'${mimeArg}),`;
    });
    opts.push(`    CURLOPT_POSTFIELDS => [\n${fieldLines.join("\n")}\n    ],`);
  } else if (req.body !== undefined) {
    if (req.isJsonBody) {
      lines.push(`$payload = json_encode(${phpArrayLiteral(req.jsonBody)}, JSON_THROW_ON_ERROR);`, "");
      opts.push("    CURLOPT_POSTFIELDS => $payload,");
    } else {
      opts.push(`    CURLOPT_POSTFIELDS => '${escapePhpSingle(req.body)}',`);
    }
  }

  lines.push("curl_setopt_array($ch, [");
  lines.push(...opts);
  lines.push("]);", "");
  lines.push("$response = curl_exec($ch);");
  lines.push("if ($response === false) {");
  lines.push("    throw new RuntimeException('cURL error: ' . curl_error($ch));");
  lines.push("}", "");
  lines.push("$statusCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);");
  lines.push("curl_close($ch);", "");
  lines.push('echo "Status: {$statusCode}\\n{$response}\\n";');

  return lines.join("\n");
}

function phpArrayLiteral(value: unknown, level = 0): string {
  const indent = "    ".repeat(level);
  const childIndent = "    ".repeat(level + 1);
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return `'${escapePhpSingle(value)}'`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item) => `${childIndent}${phpArrayLiteral(item, level + 1)},`);
    return `[\n${items.join("\n")}\n${indent}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "[]";
    const items = entries.map(([k, v]) => `${childIndent}'${escapePhpSingle(k)}' => ${phpArrayLiteral(v, level + 1)},`);
    return `[\n${items.join("\n")}\n${indent}]`;
  }
  return "''";
}

// ---------------------------------------------------------------------------
// Node.js (fetch)
// ---------------------------------------------------------------------------

function generateNodeFetch(req: ParsedCurlCommand): string {
  const lines: string[] = [];
  const hasFileUpload = req.formFields.some((f) => f.kind === "file");

  if (hasFileUpload) {
    lines.push('import { openAsBlob } from "node:fs";', 'import path from "node:path";', "");
  }

  if (req.insecure) {
    lines.push("// Note: -k/--insecure skips TLS certificate verification.");
    lines.push("// For local testing in Node.js, run with: NODE_TLS_REJECT_UNAUTHORIZED=0 node request.mjs");
    lines.push("");
  }

  const { baseUrl, params } = splitUrlAndQuery(req.url);
  if (params.length > 0) {
    lines.push(`const url = new URL(${JSON.stringify(baseUrl)});`);
    for (const [k, v] of params) {
      lines.push(`url.searchParams.append(${JSON.stringify(k)}, ${JSON.stringify(v)});`);
    }
  } else {
    lines.push(`const url = ${JSON.stringify(req.url)};`);
  }

  const headerLines: string[] = [];
  for (const h of req.headers) {
    if (req.formFields.length > 0 && h.name.toLowerCase() === "content-type") continue;
    headerLines.push(`  ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`);
  }
  if (req.auth) {
    const creds = `${req.auth.username}:${req.auth.password}`;
    headerLines.push(`  Authorization: \`Basic \${Buffer.from(${JSON.stringify(creds)}).toString("base64")}\`,`);
  }

  if (headerLines.length > 0) {
    lines.push("const headers = {");
    lines.push(...headerLines);
    lines.push("};");
  }

  let bodyProp: string | undefined;
  if (req.formFields.length > 0) {
    lines.push("const form = new FormData();");
    for (const field of req.formFields) {
      if (field.kind === "text") {
        lines.push(`form.append(${JSON.stringify(field.name)}, ${JSON.stringify(field.value)});`);
      } else {
        const blobOpts = field.contentType ? `, { type: ${JSON.stringify(field.contentType)} }` : "";
        lines.push(
          `form.append(${JSON.stringify(field.name)}, await openAsBlob(${JSON.stringify(field.filePath)}${blobOpts}), path.basename(${JSON.stringify(field.filePath)}));`,
        );
      }
    }
    bodyProp = "form";
  } else if (req.isJsonBody) {
    lines.push(`const payload = ${JSON.stringify(req.jsonBody, null, 2)};`);
    bodyProp = "JSON.stringify(payload)";
  } else if (req.body !== undefined) {
    const pairs = req.isUrlEncodedBody ? parseUrlEncodedPairs(req.body) : null;
    if (pairs) {
      lines.push("const body = new URLSearchParams([");
      for (const [k, v] of pairs) {
        lines.push(`  [${JSON.stringify(k)}, ${JSON.stringify(v)}],`);
      }
      lines.push("]);");
      bodyProp = "body";
    } else {
      bodyProp = JSON.stringify(req.body);
    }
  }

  lines.push("");

  const initLines: string[] = [];
  if (req.method !== "GET") initLines.push(`  method: ${JSON.stringify(req.method)},`);
  if (headerLines.length > 0) initLines.push("  headers,");
  if (bodyProp) initLines.push(`  body: ${bodyProp},`);
  if (req.followRedirects) initLines.push('  redirect: "follow",');
  if (req.timeoutSeconds !== undefined) {
    initLines.push(`  signal: AbortSignal.timeout(${Math.round(req.timeoutSeconds * 1000)}),`);
  }

  if (initLines.length > 0) {
    lines.push("const response = await fetch(url, {");
    lines.push(...initLines);
    lines.push("});");
  } else {
    lines.push("const response = await fetch(url);");
  }

  lines.push("");
  lines.push("if (!response.ok) {");
  lines.push("  throw new Error(`HTTP ${response.status} ${response.statusText}`);");
  lines.push("}");
  lines.push("const text = await response.text();");
  lines.push("console.log(text);");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Rust (reqwest)
// ---------------------------------------------------------------------------

function rustRawString(value: string): string {
  if (!value.includes('"#')) return `r#"${value}"#`;
  if (!value.includes('"##')) return `r##"${value}"##`;
  return `"${escapeDoubleQuoted(value)}"`;
}

function generateRustReqwest(req: ParsedCurlCommand): string {
  const lines: string[] = [];
  const hasMultipart = req.formFields.length > 0;
  const hasFileUpload = req.formFields.some((f) => f.kind === "file");

  lines.push("use std::error::Error;");
  if (req.timeoutSeconds !== undefined) lines.push("use std::time::Duration;");
  lines.push("use reqwest::{Client, Method};");
  if (hasMultipart) lines.push("use reqwest::multipart;");
  if (req.isJsonBody) lines.push("use serde_json::json;");
  lines.push("");
  lines.push("#[tokio::main]");
  lines.push("async fn main() -> Result<(), Box<dyn Error>> {");

  const needsBuilder = req.insecure || req.followRedirects || req.timeoutSeconds !== undefined;
  if (needsBuilder) {
    lines.push("    let client = Client::builder()");
    if (req.followRedirects) {
      lines.push("        .redirect(reqwest::redirect::Policy::limited(10))");
    }
    if (req.insecure) {
      lines.push("        .danger_accept_invalid_certs(true)");
    }
    if (req.timeoutSeconds !== undefined) {
      lines.push(`        .timeout(Duration::from_secs(${Math.ceil(req.timeoutSeconds)}))`);
    }
    lines.push("        .build()?;");
  } else {
    lines.push("    let client = Client::new();");
  }

  if (hasMultipart) {
    lines.push("");
    lines.push("    let form = multipart::Form::new()");
    for (const field of req.formFields) {
      if (field.kind === "text") {
        lines.push(`        .text("${escapeDoubleQuoted(field.name)}", "${escapeDoubleQuoted(field.value)}")`);
      } else {
        lines.push(
          `        .file("${escapeDoubleQuoted(field.name)}", "${escapeDoubleQuoted(field.filePath)}").await?`,
        );
      }
    }
    lines[lines.length - 1] += ";";
    if (hasFileUpload) {
      lines.push('    // Note: reqwest multipart file uploads require the "multipart" and "stream" features.');
    }
  }

  lines.push("");

  const standardMethods: Readonly<Record<string, string>> = {
    GET: "get",
    POST: "post",
    PUT: "put",
    PATCH: "patch",
    DELETE: "delete",
    HEAD: "head",
  };

  const methodHelper = standardMethods[req.method];
  if (methodHelper) {
    lines.push(`    let response = client`);
    lines.push(`        .${methodHelper}("${escapeDoubleQuoted(req.url)}")`);
  } else {
    lines.push(`    let response = client`);
    lines.push(
      `        .request(Method::from_bytes(b"${escapeDoubleQuoted(req.method)}")?, "${escapeDoubleQuoted(req.url)}")`,
    );
  }

  for (const header of req.headers) {
    if (hasMultipart && header.name.toLowerCase() === "content-type") continue;
    if (req.isJsonBody && header.name.toLowerCase() === "content-type" && header.value.toLowerCase().includes("json")) {
      continue;
    }
    lines.push(`        .header("${escapeDoubleQuoted(header.name)}", "${escapeDoubleQuoted(header.value)}")`);
  }

  if (req.auth) {
    const passExpr = req.auth.password ? `Some("${escapeDoubleQuoted(req.auth.password)}")` : "None::<&str>";
    lines.push(`        .basic_auth("${escapeDoubleQuoted(req.auth.username)}", ${passExpr})`);
  }

  if (hasMultipart) {
    lines.push("        .multipart(form)");
  } else if (req.isJsonBody) {
    const jsonLines = JSON.stringify(req.jsonBody, null, 4)
      .split("\n")
      .map((line, idx) => (idx === 0 ? line : `        ${line}`))
      .join("\n");
    lines.push(`        .json(&json!(${jsonLines}))`);
  } else if (req.body !== undefined) {
    lines.push(`        .body(${rustRawString(req.body)})`);
  }

  lines.push("        .send()");
  lines.push("        .await?");
  lines.push("        .error_for_status()?;");
  lines.push("");
  lines.push("    let body = response.text().await?;");
  lines.push('    println!("{body}");');
  lines.push("    Ok(())");
  lines.push("}");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

export function generateCodeFromCurl(req: ParsedCurlCommand, rawTarget: string): GeneratedCode {
  const target: CodeTarget = isCodeTarget(rawTarget) ? rawTarget : "python-requests";
  switch (target) {
    case "python-requests":
      return {
        code: generatePythonRequests(req),
        language: "python",
        downloadName: "request.py",
        targetLabel: "Python (requests)",
      };
    case "go-http":
      return {
        code: generateGoHttp(req),
        language: "go",
        downloadName: "request.go",
        targetLabel: "Go (net/http)",
      };
    case "php-curl":
      return {
        code: generatePhpCurl(req),
        language: "php",
        downloadName: "request.php",
        targetLabel: "PHP (cURL)",
      };
    case "node-fetch":
      return {
        code: generateNodeFetch(req),
        language: "javascript",
        downloadName: "request.mjs",
        targetLabel: "Node.js (fetch)",
      };
    case "rust-reqwest":
      return {
        code: generateRustReqwest(req),
        language: "rust",
        downloadName: "request.rs",
        targetLabel: "Rust (reqwest)",
      };
  }
}
