import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useTheme } from "@/hooks/useTheme";

export function Toaster(props: ToasterProps) {
  const theme = useTheme();
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast: "group toast group-[.toaster]:rounded-[14px] group-[.toaster]:border-0 group-[.toaster]:bg-raised group-[.toaster]:text-ink group-[.toaster]:shadow-raised",
          description: "group-[.toast]:text-subtle",
          actionButton: "group-[.toast]:bg-action group-[.toast]:text-on-action",
          cancelButton: "group-[.toast]:bg-fill group-[.toast]:text-subtle",
        },
      }}
      {...props}
    />
  );
}
