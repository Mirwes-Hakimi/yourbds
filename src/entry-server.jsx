/* eslint-disable react-refresh/only-export-components -- build-only file */
// Used only by the build (scripts/prerender.js) to turn a page into HTML.
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
export { buildLlmsText } from "./lib/llmsText";
export { ARTICLES } from "./data/articles";
import App, { preloadAllRoutes } from "./App.jsx";
import { AuthProvider } from "./components/AuthContext.jsx";
import { HeadContext } from "./components/HeadContext";

export async function render(url) {
  await preloadAllRoutes();
  let head = null;
  const html = renderToString(
    <HeadContext.Provider value={(values) => { head = values; }}>
      <StaticRouter location={url}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </StaticRouter>
    </HeadContext.Provider>
  );
  return { html, head };
}
