
  import { createRoot } from "react-dom/client";
  import { Component, lazy, Suspense, type ReactNode } from "react";
  import { BrowserRouter, Routes, Route } from "react-router";
  import App from "./app/App.tsx";
  import NotFound from "./app/NotFound.tsx";
  import "./styles/index.css";

  // After a new deploy, a cached tab's lazy() import can request an old chunk hash that no longer
  // exists on Vercel. Reload once cleanly to pick up the new index.html and asset hashes.
  const RELOAD_KEY = "vite-preload-reload";
  window.addEventListener("vite:preloadError", () => {
    try {
      if (!sessionStorage.getItem(RELOAD_KEY)) {
        sessionStorage.setItem(RELOAD_KEY, "1");
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
  window.setTimeout(() => {
    try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* ignore */ }
  }, 5000);

  class RouteErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
    state = { hasError: false };
    static getDerivedStateFromError() { return { hasError: true }; }
    render() {
      if (!this.state.hasError) return this.props.children;
      return (
        <div style={{ minHeight: "100vh", background: "#33323b", color: "#fefefe", display: "grid", placeItems: "center", padding: 24, textAlign: "center", fontFamily: "system-ui, sans-serif" }}>
          <div>
            <p style={{ fontSize: 18, marginBottom: 12 }}>Something went wrong loading this page.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{ padding: "10px 20px", borderRadius: 999, border: "1px solid #c39e7b", background: "transparent", color: "#c39e7b", cursor: "pointer" }}
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
  }

  // Case studies are split into their own chunks so the homepage ("/") doesn't ship their
  // JS (or pull in their large image/video assets) until that route is actually visited.
  const CaseStudyBrushBuddy = lazy(() => import("./app/CaseStudyBrushBuddy.tsx"));
  const CaseStudyRinesk = lazy(() => import("./app/CaseStudyRinesk.tsx"));
  const CaseStudyFincube = lazy(() => import("./app/CaseStudyFincube.tsx"));
  const CaseStudyJukrassic = lazy(() => import("./app/CaseStudyJukrassic.tsx"));
  // The Playground carries Three.js and its own fonts, so it loads only when visited.
  const Playground = lazy(() => import("./playground/Playground.tsx"));

  createRoot(document.getElementById("root")!).render(
    <BrowserRouter>
      <RouteErrorBoundary>
        {/* Dark fallback matches the site background, so a chunk fetch never flashes white. */}
        <Suspense fallback={<div style={{ minHeight: "100vh", background: "#33323b" }} />}>
          <Routes>
            <Route path="/" element={<App />} />
            <Route path="/work/brushbuddy" element={<CaseStudyBrushBuddy />} />
            <Route path="/work/rinesk" element={<CaseStudyRinesk />} />
            <Route path="/work/fincube" element={<CaseStudyFincube />} />
            <Route path="/work/jukrassic" element={<CaseStudyJukrassic />} />
            <Route path="/playground" element={<Playground />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </BrowserRouter>
  );
