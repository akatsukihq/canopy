"use client";

import Link from "next/link";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@/components/ui/index.tsx";
import { appHref } from "@/lib/routing/subdomains.ts";
import { ExternalLink } from "lucide-react";
import { useAdminCompanionSettings } from "./AdminCompanionSettingsContext";
import { PetSettingsFields } from "./PetSettingsFields";

export function PetSettingsDialog() {
  const { settingsOpen, setSettingsOpen } = useAdminCompanionSettings();

  return (
    <AlertDialog open={settingsOpen} onOpenChange={setSettingsOpen}>
      <AlertDialogContent className="max-w-lg" data-admin-companion="">
        <AlertDialogHeader>
          <AlertDialogTitle>Pet settings</AlertDialogTitle>
          <AlertDialogDescription>
            Customize how the admin assistant pet looks, animates, and behaves across your browser.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="max-h-[65dvh] overflow-y-auto pr-1">
          <PetSettingsFields compact />
        </div>

        <AlertDialogFooter className="sm:justify-between">
          <Button asChild size="sm" variant="ghost" onClick={() => setSettingsOpen(false)}>
            <Link href={appHref("/admin/agents/pet")}>
              Open full Pet page
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          </Button>
          <AlertDialogCancel>Done</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
