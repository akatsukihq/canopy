import type { ToolResult, ToolResultSection } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { signJwt } from "./jwtCrypto.ts";

type Settings = {
  readonly algorithm: string;
  readonly secret: string;
  readonly privateKey: string;
  readonly headerJson: string;
};

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  ctx.signal.throwIfAborted();

  const signed = await signJwt({
    algorithm: ctx.settings.algorithm,
    payloadJson: ctx.input.text,
    headerJson: ctx.settings.headerJson,
    secret: ctx.settings.secret,
    privateKey: ctx.settings.privateKey,
  });

  ctx.signal.throwIfAborted();

  const sections: ToolResultSection[] = [
    {
      title: "Header",
      body: {
        render: "code",
        code: JSON.stringify(signed.header, null, 2),
        language: "json",
      },
    },
    {
      title: "Payload",
      body: {
        render: "code",
        code: JSON.stringify(signed.payload, null, 2),
        language: "json",
      },
    },
  ];

  if (signed.publicPem) {
    sections.push({
      title: "Public Key (PEM)",
      body: {
        render: "text",
        text: signed.publicPem,
        downloadName: `${signed.algorithm.toLowerCase()}-public.pem`,
      },
    });
  }

  if (signed.publicJwk) {
    sections.push({
      title: "Public Key (JWK)",
      body: {
        render: "code",
        code: signed.publicJwk,
        language: "json",
        downloadName: `${signed.algorithm.toLowerCase()}-public.jwk.json`,
      },
    });
  }

  const claimCount = Object.keys(signed.payload).length;

  return {
    render: "text",
    text: signed.token,
    language: "jwt",
    downloadName: "token.jwt",
    stats: [
      { label: "Algorithm", value: signed.algorithm },
      { label: "Claims", value: String(claimCount) },
      { label: "Token length", value: `${signed.token.length} chars` },
    ],
    sections,
  };
};

export default run;
