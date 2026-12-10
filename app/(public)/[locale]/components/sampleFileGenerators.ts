/**
 * Browser-side sample file builders so visitors can test real PNG and PDF
 * detection + zero-reupload handoff without hunting for a local file.
 */

export async function createSamplePngFile(): Promise<File> {
  const width = 1200;
  const height = 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // Crisp architectural light cobalt card
    ctx.fillStyle = "#F6F7F9";
    ctx.fillRect(0, 0, width, height);

    // Subtle grid lines
    ctx.strokeStyle = "rgba(0, 102, 255, 0.08)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Cobalt geometric accents
    ctx.fillStyle = "#0066FF";
    ctx.beginPath();
    ctx.roundRect(96, 96, 420, 528, 28);
    ctx.fill();

    ctx.fillStyle = "#E8F0FF";
    ctx.beginPath();
    ctx.roundRect(564, 96, 540, 240, 28);
    ctx.fill();

    ctx.fillStyle = "#111214";
    ctx.beginPath();
    ctx.roundRect(564, 384, 540, 240, 28);
    ctx.fill();

    // Sample typography inside graphic
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 56px Inter, system-ui, sans-serif";
    ctx.fillText("SmartTools", 140, 220);
    ctx.font = "500 26px Inter, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fillText("1200 × 720 Sample PNG", 140, 274);
    ctx.fillText("Ready to resize, crop,", 140, 340);
    ctx.fillText("compress, or convert.", 140, 378);

    ctx.fillStyle = "#0052CC";
    ctx.font = "700 32px Inter, system-ui, sans-serif";
    ctx.fillText("PNG → WebP / JPG", 612, 200);
    ctx.fillStyle = "#1A1A1A";
    ctx.font = "500 22px Inter, system-ui, sans-serif";
    ctx.fillText("Zero upload needed · Runs in browser", 612, 248);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "600 28px monospace";
    ctx.fillText("#0066FF  ·  #111214", 612, 514);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error("Could not create sample PNG."));
      },
      "image/png",
      1,
    );
  });

  return new File([blob], "smarttools-sample.png", {
    type: "image/png",
    lastModified: Date.now(),
  });
}

/**
 * Generates a minimal, spec-compliant 2-page PDF 1.4 file with a valid xref
 * table so every PDF tool (Split, Compress, Watermark, PDF to PNG, etc.)
 * inspects and renders it cleanly.
 */
export function createSamplePdfFile(): File {
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  const page1Stream =
    "BT\n/F1 24 Tf\n56 710 Td\n(SmartTools Sample Document - Page 1) Tj\n0 -36 Td\n/F1 13 Tf\n(Dropped directly from the interactive homepage workbench.) Tj\n0 -24 Td\n(Try Split PDF, Extract Pages, Compress PDF, Rotate, Watermark, or PDF to PNG.) Tj\nET\n";
  objects.push(`5 0 obj\n<< /Length ${page1Stream.length} >>\nstream\n${page1Stream}endstream\nendobj\n`);

  objects.push(
    "6 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>\nendobj\n",
  );

  const page2Stream =
    "BT\n/F1 24 Tf\n56 710 Td\n(SmartTools Sample Document - Page 2) Tj\n0 -36 Td\n/F1 13 Tf\n(Two pages make splitting, reordering, and page extraction immediately testable.) Tj\nET\n";
  objects.push(`7 0 obj\n<< /Length ${page2Stream.length} >>\nstream\n${page2Stream}endstream\nendobj\n`);

  const header = "%PDF-1.4\n";
  const offsets: number[] = [0];
  let body = header;
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }

  const xrefStart = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  const pdfText = body + xref + trailer;
  const bytes = new TextEncoder().encode(pdfText);

  return new File([bytes], "smarttools-sample-2pages.pdf", {
    type: "application/pdf",
    lastModified: Date.now(),
  });
}
