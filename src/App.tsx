import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MoveToApplications } from "@/components/MoveToApplications";
import { AppRoot } from "@/AppRoot";
import { queryClient } from "@/lib/queryClient";

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppRoot />
        <MoveToApplications />
        <Toaster position="bottom-center" />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
