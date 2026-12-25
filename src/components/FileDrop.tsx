import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { cn } from "@/lib/utils";

interface FileDropProps {
  title: string;
  hint: string;
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
}

/** Fläche zum Ablegen oder Auswählen von Dateien. */
export function FileDrop({ title, hint, accept, multiple = false, onFiles }: FileDropProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          take(e.target.files);
          // Dieselbe Datei soll sich nach einem Fehler noch einmal wählen lassen.
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files);
        }}
        className={cn(
          "flex w-full flex-col items-center gap-2 rounded-card border border-dashed px-6 py-9 text-center transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          over ? "border-brand bg-brand/5" : "border-subtle/40 hover:bg-ink/[0.04]",
        )}
      >
        <FileUp className="size-6 text-brand" />
        <span className="text-sm font-medium text-ink">{title}</span>
        <span className="text-xs text-subtle">{hint}</span>
      </button>
    </>
  );
}
