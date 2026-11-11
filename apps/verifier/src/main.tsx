import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { parseRoute } from "./router.ts";
import { prefetch } from "./verify.ts";
import "./styles.css";

// The QR landing: fetch the bundle now, while React starts and the configuration loads.
const route = parseRoute(window.location.pathname);
if (route.name === "verify") prefetch(`${window.location.origin}/public/v1/coas/${route.id}`);

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
