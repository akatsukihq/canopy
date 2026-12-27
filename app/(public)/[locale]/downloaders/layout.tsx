import config from "@/lib/config/config.ts";
import type { Metadata } from "next";

export const metadata: Metadata = {
  metadataBase: new URL(config.appUrl),
  title: { default: "Downloaders | SmartTools", template: "%s | SmartTools" },
  description: "View and download public shared media files online.",
};

export default function DownloadersLayout({ children }: { children: React.ReactNode }) {
  return <div className="media-shell min-h-screen">{children}</div>;
}
