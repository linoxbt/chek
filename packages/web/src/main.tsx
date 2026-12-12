import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DAppKitProvider } from "@mysten/dapp-kit-react";
import { dAppKit } from "./lib/app.ts";
import { AppLayout, LandingLayout } from "./components/Layout.tsx";
import { SkeletonPage } from "./components/states.tsx";
const Dashboard = lazy(() => import("./pages/Dashboard.tsx").then((m) => ({ default: m.Dashboard })));
const Giveaways = lazy(() => import("./pages/Giveaways.tsx").then((m) => ({ default: m.Giveaways })));
const Home = lazy(() => import("./pages/Home.tsx").then((m) => ({ default: m.Home })));
const Create = lazy(() => import("./pages/Create.tsx").then((m) => ({ default: m.Create })));
const Post = lazy(() => import("./pages/Post.tsx").then((m) => ({ default: m.Post })));
const Verify = lazy(() => import("./pages/Verify.tsx").then((m) => ({ default: m.Verify })));
const Entries = lazy(() => import("./pages/Entries.tsx").then((m) => ({ default: m.Entries })));
const Admin = lazy(() => import("./pages/Admin.tsx").then((m) => ({ default: m.Admin })));
const Proof = lazy(() => import("./pages/Proof.tsx").then((m) => ({ default: m.Proof })));
const Try = lazy(() => import("./pages/Try.tsx").then((m) => ({ default: m.Try })));
const Judges = lazy(() => import("./pages/Judges.tsx").then((m) => ({ default: m.Judges })));
const BreakIt = lazy(() => import("./pages/BreakIt.tsx").then((m) => ({ default: m.BreakIt })));
const Mine = lazy(() => import("./pages/Mine.tsx").then((m) => ({ default: m.Mine })));
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

const router = createBrowserRouter([
  { element: <LandingLayout />, children: [{ path: "/", element: <Page><Home /></Page> }] },
  {
    element: <AppLayout />,
    children: [
      { path: "/app", element: <Page><Dashboard /></Page> },
      { path: "/giveaways", element: <Page><Giveaways /></Page> },
      { path: "/create", element: <Page><Create /></Page> },
      { path: "/mine", element: <Page><Mine /></Page> },
      { path: "/entries", element: <Page><Entries /></Page> },
      { path: "/admin", element: <Page><Admin /></Page> },
      { path: "/proof", element: <Page><Proof /></Page> },
      { path: "/try", element: <Page><Try /></Page> },
      { path: "/judges", element: <Page><Judges /></Page> },
      { path: "/break-it", element: <Page><BreakIt /></Page> },
      // Public giveaway links (/g/<id>) are what organizers post and the enclave checks for: keep this path.
      { path: "/g/:id", element: <Page><Verify /></Page> },
      { path: "/g/:id/post", element: <Page><Post /></Page> },
      { path: "*", element: <p className="dim">Page not found.</p> },
    ],
  },
]);

function Page({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<SkeletonPage />}>{children}</Suspense>;
}

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <DAppKitProvider dAppKit={dAppKit}>
        <RouterProvider router={router} />
      </DAppKitProvider>
    </QueryClientProvider>
  </StrictMode>,
);
