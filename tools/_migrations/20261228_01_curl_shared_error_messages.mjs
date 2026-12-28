export const scope = "global";
export const summary = "Declare shared cURL parser error messages for curl-to-code, curl-to-axios, and curl-to-fetch.";

const MISSING_VALUE = { "sharedCurl.missingValue": "Flag {flag} is missing its argument value." };

const TOOL_MESSAGES = {
  "devtools.curl-to-axios": MISSING_VALUE,
  "devtools.curl-to-fetch": MISSING_VALUE,
  "devtools.curl-to-code": {
    "sharedCurl.quote": "cURL command contains an unfinished quote or escape.",
    "sharedCurl.start": "Command must start with curl.",
    "sharedCurl.header": "Every cURL header needs a name and value.",
    "sharedCurl.absolute": "cURL command needs an absolute http or https URL.",
    "sharedCurl.protocol": "cURL URL must use http or https.",
    ...MISSING_VALUE,
  },
};

export async function up({ helpers }) {
  for (const [toolId, additions] of Object.entries(TOOL_MESSAGES)) {
    const tool = await helpers.getToolForUpdate(toolId);
    if (!tool.spec || typeof tool.spec !== "object") continue;
    const existing =
      tool.spec.messages && typeof tool.spec.messages === "object" && !Array.isArray(tool.spec.messages)
        ? tool.spec.messages
        : {};
    await helpers.saveValidatedSpec(toolId, { ...tool.spec, messages: { ...additions, ...existing } });
  }
}
