import { ToolError } from "../../lib/tool-framework/run.ts";

export const JWT_ALGORITHMS = ["HS256", "HS384", "HS512", "RS256", "ES256"] as const;
export type JwtAlgorithm = (typeof JWT_ALGORITHMS)[number];

export type GeneratedKeyPair = {
  readonly privatePem: string;
  readonly publicPem: string;
  readonly privateJwk: string;
  readonly publicJwk: string;
};

export type SignedJwtResult = {
  readonly token: string;
  readonly headerPart: string;
  readonly payloadPart: string;
  readonly signaturePart: string;
  readonly header: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly algorithm: JwtAlgorithm;
  readonly publicPem?: string;
  readonly publicJwk?: string;
};

const HMAC_HASHES: Readonly<Record<"HS256" | "HS384" | "HS512", string>> = {
  HS256: "SHA-256",
  HS384: "SHA-384",
  HS512: "SHA-512",
};

export function isJwtAlgorithm(value: string): value is JwtAlgorithm {
  return (JWT_ALGORITHMS as readonly string[]).includes(value);
}

export function isAsymmetricAlgorithm(algorithm: JwtAlgorithm): algorithm is "RS256" | "ES256" {
  return algorithm === "RS256" || algorithm === "ES256";
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new ToolError(
      "crypto-unavailable",
      "Cryptographic signing is not available in this browser context.",
      "Open this tool over HTTPS or localhost to enable local JWT signing.",
    );
  }
  return subtle;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + step)));
  }
  return btoa(chunks.join(""));
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function utf8ToBase64Url(value: string): string {
  return bytesToBase64Url(new TextEncoder().encode(value));
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const compact = value.replace(/\s+/g, "");
  if (!compact || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new ToolError(
      "invalid-key",
      "The PEM key body contains invalid Base64 characters.",
      "Paste a complete PKCS#8 private key or click Generate keypair.",
    );
  }
  const binary = atob(compact);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function derToPem(der: ArrayBuffer, label: "PRIVATE KEY" | "PUBLIC KEY"): string {
  const base64 = bytesToBase64(new Uint8Array(der));
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const trimmed = pem.trim();
  if (/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(trimmed) && !/-----BEGIN PRIVATE KEY-----/.test(trimmed)) {
    throw new ToolError(
      "unsupported-pem-format",
      "Only PKCS#8 private keys (-----BEGIN PRIVATE KEY-----) or JWK keys are supported.",
      "Convert PKCS#1/SEC1 keys to PKCS#8 PEM, paste a JWK private key, or click Generate keypair.",
    );
  }
  const match = /-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/.exec(trimmed);
  if (!match) {
    throw new ToolError(
      "invalid-private-key",
      "Private key must be a PKCS#8 PEM block or a JSON Web Key (JWK).",
      "Click Generate keypair or paste a valid PKCS#8 PEM or JWK private key.",
    );
  }
  return base64ToBytes(match[1]);
}

function parseJsonObject(raw: string, label: string, code: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Invalid JSON syntax.";
    throw new ToolError(code, `${label} is not valid JSON: ${detail}`, `Fix the ${label.toLowerCase()} JSON syntax.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ToolError(
      code,
      `${label} must be a JSON object.`,
      `Wrap claims in curly braces, for example { "sub": "user_123" }.`,
    );
  }
  return parsed as Record<string, unknown>;
}

export function generateRandomSecret(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function generateAsymmetricKeyPair(algorithm: "RS256" | "ES256"): Promise<GeneratedKeyPair> {
  const subtle = getSubtle();
  const keyParams: RsaHashedKeyGenParams | EcKeyGenParams =
    algorithm === "RS256"
      ? {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        }
      : {
          name: "ECDSA",
          namedCurve: "P-256",
        };

  const pair = await subtle.generateKey(keyParams, true, ["sign", "verify"]);
  const [pkcs8, spki, privJwkObj, pubJwkObj] = await Promise.all([
    subtle.exportKey("pkcs8", pair.privateKey),
    subtle.exportKey("spki", pair.publicKey),
    subtle.exportKey("jwk", pair.privateKey),
    subtle.exportKey("jwk", pair.publicKey),
  ]);

  const enrichedPrivJwk = { ...privJwkObj, alg: algorithm, use: "sig" };
  const enrichedPubJwk = { ...pubJwkObj, alg: algorithm, use: "sig" };

  return {
    privatePem: derToPem(pkcs8, "PRIVATE KEY"),
    publicPem: derToPem(spki, "PUBLIC KEY"),
    privateJwk: JSON.stringify(enrichedPrivJwk, null, 2),
    publicJwk: JSON.stringify(enrichedPubJwk, null, 2),
  };
}

function sanitizePublicJwk(jwk: JsonWebKey, algorithm: "RS256" | "ES256"): JsonWebKey {
  const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, oth: _oth, key_ops: _ops, ...rest } = jwk;
  return {
    ...rest,
    alg: algorithm,
    use: "sig",
    ext: true,
    key_ops: ["verify"],
  };
}

async function importAsymmetricPrivateKey(
  rawKey: string,
  algorithm: "RS256" | "ES256",
): Promise<{
  readonly signingKey: CryptoKey;
  readonly publicPem: string;
  readonly publicJwk: string;
}> {
  const subtle = getSubtle();
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new ToolError(
      "missing-private-key",
      `A private key is required to sign with ${algorithm}.`,
      "Click Generate keypair or paste a PKCS#8 PEM or JWK private key.",
    );
  }

  const importParams: RsaHashedImportParams | EcKeyImportParams =
    algorithm === "RS256" ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } : { name: "ECDSA", namedCurve: "P-256" };

  let signingKey: CryptoKey;
  if (trimmed.startsWith("{")) {
    const jwk = parseJsonObject(trimmed, "Private Key JWK", "invalid-private-key") as JsonWebKey;
    const expectedKty = algorithm === "RS256" ? "RSA" : "EC";
    if (jwk.kty !== expectedKty) {
      throw new ToolError(
        "key-algorithm-mismatch",
        `Expected a ${expectedKty} private JWK for ${algorithm}, but received "${String(jwk.kty ?? "unknown")}".`,
        `Generate a new ${algorithm} keypair or switch the algorithm to match your key.`,
      );
    }
    if (!jwk.d) {
      throw new ToolError(
        "invalid-private-key",
        'The supplied JWK appears to be a public key (missing private component "d").',
        "Provide a private key JWK or click Generate keypair.",
      );
    }
    const importableJwk: JsonWebKey = {
      ...jwk,
      key_ops: ["sign"],
      ext: true,
    };
    try {
      signingKey = await subtle.importKey("jwk", importableJwk, importParams, true, ["sign"]);
    } catch {
      throw new ToolError(
        "invalid-private-key",
        `Could not import the ${algorithm} JWK private key.`,
        `Check that the JWK matches ${algorithm} (${algorithm === "ES256" ? "P-256 curve" : "RSA key"}) or generate a fresh keypair.`,
      );
    }
  } else {
    const der = pemToDer(trimmed);
    try {
      signingKey = await subtle.importKey("pkcs8", der, importParams, true, ["sign"]);
    } catch {
      throw new ToolError(
        "invalid-private-key",
        `Could not import the PEM private key for ${algorithm}.`,
        `Ensure the key is a valid PKCS#8 ${algorithm === "RS256" ? "RSA" : "P-256 EC"} private key, or click Generate keypair.`,
      );
    }
  }

  const exportedPrivateJwk = await subtle.exportKey("jwk", signingKey);
  const publicJwkObj = sanitizePublicJwk(exportedPrivateJwk, algorithm);
  const publicKey = await subtle.importKey("jwk", publicJwkObj, importParams, true, ["verify"]);
  const spki = await subtle.exportKey("spki", publicKey);

  const { key_ops: _ops, ext: _ext, ...cleanPublicJwk } = publicJwkObj;
  return {
    signingKey,
    publicPem: derToPem(spki, "PUBLIC KEY"),
    publicJwk: JSON.stringify(cleanPublicJwk, null, 2),
  };
}

export async function signJwt(options: {
  readonly algorithm: string;
  readonly payloadJson: string;
  readonly headerJson: string;
  readonly secret: string;
  readonly privateKey: string;
}): Promise<SignedJwtResult> {
  const algorithm: JwtAlgorithm = isJwtAlgorithm(options.algorithm) ? options.algorithm : "HS256";
  const trimmedPayload = options.payloadJson.trim();
  if (!trimmedPayload) {
    throw new ToolError(
      "empty-payload",
      "JWT payload JSON is required.",
      'Enter a JSON object such as { "sub": "user_123", "name": "Ada Lovelace" }.',
    );
  }

  const payload = parseJsonObject(trimmedPayload, "JWT payload", "invalid-payload-json");
  const trimmedHeader = options.headerJson.trim();
  const customHeader = trimmedHeader
    ? parseJsonObject(trimmedHeader, "JWT header", "invalid-header-json")
    : { typ: "JWT" };

  const header: Record<string, unknown> = {
    typ: "JWT",
    ...customHeader,
    alg: algorithm,
  };

  const headerPart = utf8ToBase64Url(JSON.stringify(header));
  const payloadPart = utf8ToBase64Url(JSON.stringify(payload));
  const signingInput = `${headerPart}.${payloadPart}`;
  const signingBytes = new TextEncoder().encode(signingInput);
  const subtle = getSubtle();

  if (isAsymmetricAlgorithm(algorithm)) {
    const { signingKey, publicPem, publicJwk } = await importAsymmetricPrivateKey(options.privateKey, algorithm);
    const signParams: AlgorithmIdentifier | EcdsaParams =
      algorithm === "RS256" ? { name: "RSASSA-PKCS1-v1_5" } : { name: "ECDSA", hash: "SHA-256" };
    const signatureBuffer = await subtle.sign(signParams, signingKey, signingBytes);
    const signaturePart = bytesToBase64Url(new Uint8Array(signatureBuffer));
    return {
      token: `${signingInput}.${signaturePart}`,
      headerPart,
      payloadPart,
      signaturePart,
      header,
      payload,
      algorithm,
      publicPem,
      publicJwk,
    };
  }

  if (!options.secret) {
    throw new ToolError(
      "missing-secret",
      `A signing secret is required for ${algorithm}.`,
      "Enter a shared secret or click Generate random secret.",
    );
  }

  const secretBytes = new TextEncoder().encode(options.secret);
  const hmacKey = await subtle.importKey("raw", secretBytes, { name: "HMAC", hash: HMAC_HASHES[algorithm] }, false, [
    "sign",
  ]);
  const signatureBuffer = await subtle.sign("HMAC", hmacKey, signingBytes);
  const signaturePart = bytesToBase64Url(new Uint8Array(signatureBuffer));

  return {
    token: `${signingInput}.${signaturePart}`,
    headerPart,
    payloadPart,
    signaturePart,
    header,
    payload,
    algorithm,
  };
}
