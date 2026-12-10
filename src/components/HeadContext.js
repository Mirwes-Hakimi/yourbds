import { createContext } from "react";

// Lets the build step (src/entry-server.jsx) read each page's SEOHead values.
// Nothing provides it in the browser, so there it is simply null.
export const HeadContext = createContext(null);
