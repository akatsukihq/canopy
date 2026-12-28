import { getTranslations } from "next-intl/server";
import type { Metadata, Viewport } from "next";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Catalog");
  return {
    title: { default: t("downloadersMetadataTitle") + " | SmartTools", template: "%s | SmartTools" },
    description: t("downloadersMetadataDescription"),
  };
}

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#f8fafc",
};

export default function DownloadersLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
