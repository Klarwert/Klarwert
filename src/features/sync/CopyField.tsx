import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Text zum Übernehmen in ein anderes Programm, mit Kopieren-Knopf. */
export function CopyField({ value }: { value: string }) {
  const { t } = useTranslation("sync");
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-1 rounded-control border border-border bg-fill pl-3">
      <code className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap py-2 font-mono text-xs text-ink">{value}</code>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={copied ? t("copied") : t("copy")}
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check className="size-4 text-positive" /> : <Copy className="size-4" />}
      </Button>
    </div>
  );
}
