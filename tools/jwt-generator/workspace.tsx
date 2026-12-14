"use client";

import { useId, useState } from "react";
import { Eye, EyeOff, KeyRound, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { CopyButton, ResultView } from "@/components/ResultView";
import { WorkspaceSurface } from "@/components/Surfaces";
import { ToolWorkspace, type WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  CodeBlock,
  FieldLabel,
  Input,
  Muted,
  Select,
  Strong,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from "@/components/ui/index.tsx";
import type { ToolResult } from "@/lib/tool-framework/result";

import {
  generateAsymmetricKeyPair,
  generateRandomSecret,
  isAsymmetricAlgorithm,
  isJwtAlgorithm,
  JWT_ALGORITHMS,
  type GeneratedKeyPair,
  type JwtAlgorithm,
} from "./jwtCrypto";

type KeyFormat = "pem" | "jwk";

const EXPIRY_PRESETS: readonly { readonly label: string; readonly seconds: number }[] = [
  { label: "+15m", seconds: 15 * 60 },
  { label: "+1h", seconds: 60 * 60 },
  { label: "+24h", seconds: 24 * 60 * 60 },
  { label: "+7d", seconds: 7 * 24 * 60 * 60 },
];

function extractSectionText(result: ToolResult, title: string): string | null {
  const section = result.sections?.find((item) => item.title === title);
  if (!section) return null;
  if (section.body.render === "text") return section.body.text;
  if (section.body.render === "code") return section.body.code;
  return null;
}

function formatClaimTimestamp(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function JwtPreview({ result, keyFormat }: { result: ToolResult; keyFormat: KeyFormat }) {
  if (result.render !== "text") {
    return <ResultView result={result} language="jwt" />;
  }

  const token = result.text.trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    return <ResultView result={result} language="jwt" />;
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const headerJson = extractSectionText(result, "Header");
  const payloadJson = extractSectionText(result, "Payload");
  const publicPem = extractSectionText(result, "Public Key (PEM)");
  const publicJwk = extractSectionText(result, "Public Key (JWK)");
  const activePublicKey = keyFormat === "jwk" ? (publicJwk ?? publicPem) : (publicPem ?? publicJwk);

  let parsedPayload: Record<string, unknown> | null = null;
  if (payloadJson) {
    try {
      const value = JSON.parse(payloadJson) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        parsedPayload = value as Record<string, unknown>;
      }
    } catch {
      parsedPayload = null;
    }
  }

  const timestamps = (["iat", "nbf", "exp"] as const)
    .map((claim) => ({
      claim,
      iso: parsedPayload ? formatClaimTimestamp(parsedPayload[claim]) : null,
    }))
    .filter((entry): entry is { claim: "iat" | "nbf" | "exp"; iso: string } => entry.iso !== null);

  return (
    <div className="min-h-0 min-w-0 flex-1 divide-y divide-border overflow-auto">
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <span aria-hidden="true" className="size-2 rounded-full bg-[var(--syntax-bracket-3)]" />
              Header
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <span aria-hidden="true" className="size-2 rounded-full bg-[var(--syntax-bracket-2)]" />
              Payload
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <span aria-hidden="true" className="size-2 rounded-full bg-[var(--syntax-string)]" />
              Signature
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyButton content={token} label="Copy Token" />
            {activePublicKey ? <CopyButton content={activePublicKey} label="Copy Public Key" /> : null}
          </div>
        </div>

        <CodeBlock className="rounded-lg border border-border bg-muted/45 p-3.5 whitespace-pre-wrap break-all font-mono text-code leading-relaxed">
          <span className="text-[var(--syntax-bracket-3)]">{headerPart}</span>
          <span className="text-muted-foreground">.</span>
          <span className="text-[var(--syntax-bracket-2)]">{payloadPart}</span>
          <span className="text-muted-foreground">.</span>
          <span className="text-[var(--syntax-string)]">{signaturePart}</span>
        </CodeBlock>

        {result.stats && result.stats.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {result.stats.map((stat) => (
              <Badge key={stat.label} variant="tag">
                {stat.label}: {stat.value}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      {publicPem || publicJwk ? (
        <Tabs key={keyFormat} defaultValue={keyFormat} className="gap-0">
          <WorkspaceSurface
            aria-label="Public key for verification"
            className="[&>[data-slot=workspace-header]]:py-0 [&>[data-slot=workspace-header]>div:last-child]:self-stretch"
            purpose="preview"
            title={
              <span className="flex items-center gap-2">
                <ShieldCheck aria-hidden="true" className="size-3.5 text-success" />
                <span>Verification Public Key</span>
              </span>
            }
            actions={
              <>
                <TabsList
                  aria-label="Public key format"
                  variant="line"
                  className="mr-2 items-stretch self-stretch border-0"
                >
                  {publicPem ? (
                    <TabsTrigger value="pem" className="px-2 py-1.5">
                      PEM
                    </TabsTrigger>
                  ) : null}
                  {publicJwk ? (
                    <TabsTrigger value="jwk" className="px-2 py-1.5">
                      JWK
                    </TabsTrigger>
                  ) : null}
                </TabsList>
                {activePublicKey ? <CopyButton content={activePublicKey} iconOnly label="Copy Public Key" /> : null}
              </>
            }
          >
            {publicPem ? (
              <TabsContent value="pem">
                <div className="relative">
                  <CodeBlock className="bg-muted/30 px-4 py-3 whitespace-pre-wrap break-all font-mono text-code">
                    {publicPem}
                  </CodeBlock>
                  <div className="flex justify-end border-t border-border bg-card px-4 py-2">
                    <CopyButton content={publicPem} label="Copy Public Key (PEM)" />
                  </div>
                </div>
              </TabsContent>
            ) : null}
            {publicJwk ? (
              <TabsContent value="jwk">
                <div className="relative">
                  <CodeBlock className="bg-muted/30 px-4 py-3 whitespace-pre-wrap break-words font-mono text-code">
                    <SyntaxHighlight code={publicJwk} language="json" />
                  </CodeBlock>
                  <div className="flex justify-end border-t border-border bg-card px-4 py-2">
                    <CopyButton content={publicJwk} label="Copy Public Key (JWK)" />
                  </div>
                </div>
              </TabsContent>
            ) : null}
          </WorkspaceSurface>
        </Tabs>
      ) : null}

      {headerJson ? (
        <WorkspaceSurface
          aria-label="Signed JWT header"
          purpose="preview"
          title={
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--syntax-bracket-3)]" />
              <span>Signed Header</span>
            </span>
          }
          actions={<CopyButton content={headerJson} iconOnly label="Copy Header JSON" />}
        >
          <CodeBlock className="bg-muted/30 px-4 py-3 whitespace-pre-wrap break-words">
            <SyntaxHighlight code={headerJson} language="json" />
          </CodeBlock>
        </WorkspaceSurface>
      ) : null}

      {payloadJson ? (
        <WorkspaceSurface
          aria-label="Signed JWT payload"
          purpose="preview"
          title={
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--syntax-bracket-2)]" />
              <span>Signed Payload</span>
            </span>
          }
          actions={<CopyButton content={payloadJson} iconOnly label="Copy Payload JSON" />}
        >
          <CodeBlock className="bg-muted/30 px-4 py-3 whitespace-pre-wrap break-words">
            <SyntaxHighlight code={payloadJson} language="json" />
          </CodeBlock>
          {timestamps.length > 0 ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border bg-card px-4 py-2">
              {timestamps.map((entry) => (
                <Caption key={entry.claim} className="text-muted-foreground">
                  <Strong className="font-mono text-foreground">{entry.claim}</Strong>: {entry.iso}
                </Caption>
              ))}
            </div>
          ) : null}
        </WorkspaceSurface>
      ) : null}
    </div>
  );
}

export default function JwtGeneratorWorkspace(props: WorkspaceProps) {
  const algId = useId();
  const secretId = useId();
  const privateKeyId = useId();
  const headerJsonId = useId();
  const keyFormatId = useId();

  const rawAlg = typeof props.settings.algorithm === "string" ? props.settings.algorithm : "HS256";
  const algorithm: JwtAlgorithm = isJwtAlgorithm(rawAlg) ? rawAlg : "HS256";
  const asymmetric = isAsymmetricAlgorithm(algorithm);

  const secret = typeof props.settings.secret === "string" ? props.settings.secret : "";
  const privateKey = typeof props.settings.privateKey === "string" ? props.settings.privateKey : "";
  const headerJson = typeof props.settings.headerJson === "string" ? props.settings.headerJson : "";

  const [showSecret, setShowSecret] = useState(false);
  const [keyFormat, setKeyFormat] = useState<KeyFormat>("pem");
  const [generatingKey, setGeneratingKey] = useState(false);
  const [lastPair, setLastPair] = useState<{
    readonly algorithm: "RS256" | "ES256";
    readonly pair: GeneratedKeyPair;
  } | null>(null);
  const [showHeaderEditor, setShowHeaderEditor] = useState(false);

  function updatePayloadClaim(mutator: (payload: Record<string, unknown>) => void, notice: string) {
    const trimmed = props.input.text.trim();
    let payload: Record<string, unknown> = {};
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          toast.error("Payload must be a JSON object before adding claims.");
          return;
        }
        payload = { ...(parsed as Record<string, unknown>) };
      } catch {
        toast.error("Fix the JSON syntax in the payload before using quick claim helpers.");
        return;
      }
    }
    mutator(payload);
    props.onInputChange({
      ...props.input,
      text: JSON.stringify(payload, null, 2),
    });
    toast.success(notice);
  }

  function handleGenerateSecret() {
    const generated = generateRandomSecret(32);
    props.onSettingChange("secret", generated);
    setShowSecret(true);
    toast.success("Generated a 256-bit random signing secret.");
  }

  async function handleGenerateKeyPair(targetAlg?: "RS256" | "ES256") {
    const alg = targetAlg ?? (isAsymmetricAlgorithm(algorithm) ? algorithm : "RS256");
    setGeneratingKey(true);
    try {
      const pair = await generateAsymmetricKeyPair(alg);
      setLastPair({ algorithm: alg, pair });
      props.onSettingChange("privateKey", keyFormat === "jwk" ? pair.privateJwk : pair.privatePem);
      toast.success(`Generated a fresh ${alg} keypair locally.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not generate keypair.";
      toast.error(message);
    } finally {
      setGeneratingKey(false);
    }
  }

  function handleKeyFormatChange(nextFormat: KeyFormat) {
    setKeyFormat(nextFormat);
    if (lastPair && lastPair.algorithm === algorithm) {
      props.onSettingChange("privateKey", nextFormat === "jwk" ? lastPair.pair.privateJwk : lastPair.pair.privatePem);
    }
  }

  function handleAlgorithmChange(nextValue: string) {
    if (!isJwtAlgorithm(nextValue)) return;
    props.onSettingChange("algorithm", nextValue);
    if (isAsymmetricAlgorithm(nextValue)) {
      if (lastPair && lastPair.algorithm === nextValue) {
        props.onSettingChange("privateKey", keyFormat === "jwk" ? lastPair.pair.privateJwk : lastPair.pair.privatePem);
      } else {
        void handleGenerateKeyPair(nextValue);
      }
    }
  }

  // Hide fields from the collapsible side drawer because we present them directly in the signing workbench.
  const strippedSpec = {
    ...props.spec,
    settings: { fields: {} },
  };

  return (
    <ToolWorkspace
      {...props}
      spec={strippedSpec}
      renderPreview={(result) => <JwtPreview result={result} keyFormat={keyFormat} />}
      renderInputSettings={() => (
        <div className="space-y-3 border-b border-border bg-card px-4 py-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
            <div className="space-y-1">
              <FieldLabel htmlFor={algId}>Algorithm</FieldLabel>
              <Select
                disabled={props.disabled}
                id={algId}
                onChange={(event) => handleAlgorithmChange(event.currentTarget.value)}
                size="sm"
                value={algorithm}
              >
                {JWT_ALGORITHMS.map((alg) => (
                  <option key={alg} value={alg}>
                    {alg} {isAsymmetricAlgorithm(alg) ? "(Keypair)" : "(HMAC)"}
                  </option>
                ))}
              </Select>
            </div>

            {asymmetric ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLabel htmlFor={privateKeyId}>Private Key ({keyFormat.toUpperCase()})</FieldLabel>
                  <div className="flex items-center gap-1.5">
                    <FieldLabel className="sr-only" htmlFor={keyFormatId}>
                      Key format
                    </FieldLabel>
                    <Select
                      className="w-24"
                      disabled={props.disabled || generatingKey}
                      id={keyFormatId}
                      onChange={(event) => handleKeyFormatChange(event.currentTarget.value === "jwk" ? "jwk" : "pem")}
                      size="xs"
                      value={keyFormat}
                    >
                      <option value="pem">PEM</option>
                      <option value="jwk">JWK</option>
                    </Select>
                    <Button
                      disabled={props.disabled}
                      loading={generatingKey}
                      onClick={() => void handleGenerateKeyPair()}
                      size="xs"
                      variant="outline"
                    >
                      <KeyRound aria-hidden="true" />
                      Generate keypair
                    </Button>
                  </div>
                </div>
                <Textarea
                  className="min-h-20 font-mono text-code"
                  disabled={props.disabled || generatingKey}
                  id={privateKeyId}
                  onChange={(event) => props.onSettingChange("privateKey", event.currentTarget.value)}
                  placeholder={`Click "Generate keypair" or paste a ${algorithm} PKCS#8 PEM or JWK private key`}
                  rows={3}
                  value={privateKey}
                />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLabel htmlFor={secretId}>Signing Secret</FieldLabel>
                  <Button disabled={props.disabled} onClick={handleGenerateSecret} size="xs" variant="outline">
                    <RefreshCw aria-hidden="true" />
                    Generate random secret
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    className="h-8 flex-1 font-mono text-code"
                    disabled={props.disabled}
                    id={secretId}
                    onChange={(event) => props.onSettingChange("secret", event.currentTarget.value)}
                    placeholder="Enter HMAC signing secret"
                    type={showSecret ? "text" : "password"}
                    value={secret}
                  />
                  <Button
                    aria-label={showSecret ? "Hide secret" : "Show secret"}
                    disabled={props.disabled}
                    onClick={() => setShowSecret((current) => !current)}
                    size="icon-sm"
                    variant="outline"
                  >
                    {showSecret ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Caption className="mr-0.5 text-muted-foreground">Quick claims:</Caption>
              <Button
                disabled={props.disabled}
                onClick={() =>
                  updatePayloadClaim((payload) => {
                    payload.iat = Math.floor(Date.now() / 1000);
                  }, "Set iat to current Unix timestamp.")
                }
                size="xs"
                variant="outline"
              >
                iat: now
              </Button>
              {EXPIRY_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  disabled={props.disabled}
                  onClick={() =>
                    updatePayloadClaim((payload) => {
                      const now = Math.floor(Date.now() / 1000);
                      if (typeof payload.iat !== "number") payload.iat = now;
                      payload.exp = now + preset.seconds;
                    }, `Set exp to ${preset.label} from now.`)
                  }
                  size="xs"
                  variant="outline"
                >
                  exp {preset.label}
                </Button>
              ))}
              <Button
                disabled={props.disabled}
                onClick={() =>
                  updatePayloadClaim((payload) => {
                    payload.jti = globalThis.crypto.randomUUID();
                  }, "Generated a new UUID for jti.")
                }
                size="xs"
                variant="outline"
              >
                <Sparkles aria-hidden="true" />
                jti: UUID
              </Button>
            </div>

            <Button
              aria-expanded={showHeaderEditor}
              disabled={props.disabled}
              onClick={() => setShowHeaderEditor((current) => !current)}
              size="xs"
              variant="ghost"
            >
              {showHeaderEditor ? "Hide custom header" : "Custom header (kid, typ)"}
            </Button>
          </div>

          {showHeaderEditor ? (
            <div className="space-y-1 border-t border-border pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={headerJsonId}>Custom Header JSON</FieldLabel>
                <Muted className="text-xs">The alg field is automatically synced to {algorithm}.</Muted>
              </div>
              <Textarea
                className="min-h-16 font-mono text-code"
                disabled={props.disabled}
                id={headerJsonId}
                onChange={(event) => props.onSettingChange("headerJson", event.currentTarget.value)}
                placeholder='{"typ": "JWT", "kid": "key-2026-01"}'
                rows={2}
                value={headerJson}
              />
            </div>
          ) : null}
        </div>
      )}
    />
  );
}
