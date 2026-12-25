import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppRoot } from "@/AppRoot";
import { queryClient } from "@/lib/queryClient";

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppRoot />
        <Toaster position="bottom-center" />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
