export const scope = "global";
export const summary =
  "Declare runtime i18n error messages for favicon-generator, qr-code-scanner, and barcode-generator.";

const IMAGE_VALIDATION_MESSAGES = {
  "media.validateMediaSignature.invalidSignature": "The file does not have a supported signature.",
  "media.validateMediaSignature.unsupportedType": "This file type is not supported by this tool.",
  "media.validateMediaSignature.mimeMismatch": "The file contents do not match its reported type.",
  "media.validateMediaSignature.animatedImage": "Animated WebP files are not supported. Choose a static image.",
  "media.validateMediaSignature.imageSequence": "Multi-image HEIC sequences are not supported. Choose a single image.",
  "media.validateImageSelection.noFiles": "Choose at least one image.",
  "media.validateImageSelection.tooManyFiles": "Choose no more than {limit, plural, one {# image} other {# images}}.",
  "media.validateImageSelection.invalidSize": "A selected file has an invalid size.",
  "media.validateImageSelection.fileTooLarge": "Each image must be 25 MiB or smaller.",
  "media.validateImageSelection.totalTooLarge": "The selected images must total 100 MiB or less.",
  "media.validateDecodedImageDimensions.invalidDimensions": "The image dimensions are invalid.",
  "media.validateDecodedImageDimensions.tooManyPixels": "The decoded image must be 100 megapixels or less.",
};

const TOOL_MESSAGES = {
  "media.favicon-generator": IMAGE_VALIDATION_MESSAGES,
  "media.qr-code-scanner": IMAGE_VALIDATION_MESSAGES,
  "media.barcode-generator": {
    "errors.inputRequired": "Enter a barcode value.",
    "recovery.inputRequired": "Type text or digits to generate a barcode.",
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
    const nextSpec = {
      ...tool.spec,
      messages: {
        ...additions,
        ...existing,
      },
    };
    await helpers.saveValidatedSpec(toolId, nextSpec);
  }
}
