import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider, useRouteError } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import ModuleCenter from "./pages/ModuleCenter";
import Grl053 from "./pages/Grl053";
import Grl019 from "./pages/Grl019.tsx";
import { TeamGate } from "@/components/grl019/TeamGate";
import NotFound from "./pages/NotFound.tsx";

const queryClient = new QueryClient();

function RouteError(): never {
  throw useRouteError();
}

const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      { path: "/", element: <ModuleCenter /> },
      { path: "/grl053", element: <Grl053 /> },
      { path: "/grl019", element: <TeamGate><Grl019 /></TeamGate> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
