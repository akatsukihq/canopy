import type { HTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";
import { Button, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import styles from "./Assistant.module.css";

export function AssistantHeader({
  title,
  leading,
  headerProps,
  children,
  onClose,
  closeLabel,
}: {
  title: string;
  leading?: ReactNode;
  headerProps?: HTMLAttributes<HTMLDivElement>;
  children?: ReactNode;
  onClose?: () => void;
  closeLabel: string;
}) {
  const { className, ...restHeaderProps } = headerProps ?? {};
  return (
    <div {...restHeaderProps} className={cn(styles.assistantPanelHeader, className)}>
      {leading}
      <h2 className={styles.assistantHeading}>{title}</h2>
      <div className={styles.assistantHeaderActions}>
        {children}
        {onClose && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label={closeLabel} onClick={onClose}>
                <X aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{closeLabel} (Escape)</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
