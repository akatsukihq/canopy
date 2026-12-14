import type { ComponentProps } from "react";
import { cn } from "../lib/utils.ts";

export type SmartToolsLogoMarkProps = Omit<ComponentProps<"img">, "alt" | "src"> & {
  alt?: string;
  mode?: "light" | "dark";
  title?: string;
};

export function SmartToolsLogoMark({ alt, className, mode = "light", title, ...props }: SmartToolsLogoMarkProps) {
  return (
    <img
      alt={alt ?? title ?? ""}
      className={cn("block", className)}
      height={160}
      src={mode === "dark" ? "/logo-dark.svg" : "/logo.svg"}
      width={160}
      {...props}
    />
  );
}
