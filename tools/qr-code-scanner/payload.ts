export type ParsedQrPayload =
  | {
      readonly kind: "url";
      readonly label: "URL";
      readonly raw: string;
      readonly href: string;
      readonly host: string;
    }
  | {
      readonly kind: "wifi";
      readonly label: "Wi-Fi";
      readonly raw: string;
      readonly ssid: string;
      readonly security: string;
      readonly password: string;
      readonly hidden: boolean;
    }
  | {
      readonly kind: "email";
      readonly label: "Email";
      readonly raw: string;
      readonly to: string;
      readonly subject: string;
      readonly body: string;
    }
  | {
      readonly kind: "text";
      readonly label: "Plain Text";
      readonly raw: string;
    };

function unescapeQrField(value: string): string {
  return value.replace(/\\([\\;,:""])/g, "$1");
}

function splitUnescaped(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = "";
  let escaped = false;
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index];
    if (escaped) {
      current += `\\${ch}`;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === delimiter) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (escaped) current += "\\";
  if (current) parts.push(current);
  return parts;
}

function parseWifi(raw: string): Extract<ParsedQrPayload, { kind: "wifi" }> | null {
  if (!/^WIFI:/i.test(raw)) return null;
  const body = raw.slice(5);
  const fields: Record<string, string> = {};
  for (const token of splitUnescaped(body, ";")) {
    if (!token) continue;
    const colon = token.indexOf(":");
    if (colon <= 0) continue;
    const key = token.slice(0, colon).toUpperCase();
    const val = unescapeQrField(token.slice(colon + 1));
    fields[key] = val;
  }
  const ssid = fields.S ?? "";
  if (!ssid && !fields.P && !fields.T) return null;
  const securityRaw = (fields.T ?? "").trim();
  const security = !securityRaw || securityRaw.toLowerCase() === "nopass" ? "Open (No password)" : securityRaw;
  return {
    kind: "wifi",
    label: "Wi-Fi",
    raw,
    ssid,
    security,
    password: fields.P ?? "",
    hidden: (fields.H ?? "").toLowerCase() === "true",
  };
}

function parseEmail(raw: string): Extract<ParsedQrPayload, { kind: "email" }> | null {
  if (/^mailto:/i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const to = decodeURIComponent(parsed.pathname).trim();
      if (!to) return null;
      return {
        kind: "email",
        label: "Email",
        raw,
        to,
        subject: parsed.searchParams.get("subject") ?? "",
        body: parsed.searchParams.get("body") ?? "",
      };
    } catch {
      return null;
    }
  }

  if (/^MATMSG:/i.test(raw)) {
    const body = raw.slice(7);
    const fields: Record<string, string> = {};
    for (const token of splitUnescaped(body, ";")) {
      if (!token) continue;
      const colon = token.indexOf(":");
      if (colon <= 0) continue;
      fields[token.slice(0, colon).toUpperCase()] = unescapeQrField(token.slice(colon + 1));
    }
    if (!fields.TO) return null;
    return {
      kind: "email",
      label: "Email",
      raw,
      to: fields.TO,
      subject: fields.SUB ?? "",
      body: fields.BODY ?? "",
    };
  }

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return {
      kind: "email",
      label: "Email",
      raw,
      to: raw,
      subject: "",
      body: "",
    };
  }

  return null;
}

function parseSafeHttpUrl(raw: string): Extract<ParsedQrPayload, { kind: "url" }> | null {
  if (!/^https?:\/\//i.test(raw) || /\s/.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) return null;
    return {
      kind: "url",
      label: "URL",
      raw,
      href: parsed.href,
      host: parsed.hostname,
    };
  } catch {
    return null;
  }
}

export function classifyQrPayload(raw: string): ParsedQrPayload {
  const trimmed = raw.trim();
  const wifi = parseWifi(trimmed);
  if (wifi) return wifi;

  const email = parseEmail(trimmed);
  if (email) return email;

  const url = parseSafeHttpUrl(trimmed);
  if (url) return url;

  return {
    kind: "text",
    label: "Plain Text",
    raw,
  };
}
