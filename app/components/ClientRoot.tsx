"use client";

import dynamic from "next/dynamic";

// The wallet, Zama SDK (WASM + IndexedDB) and WebGL scene only exist in the browser.
const App = dynamic(() => import("./App"), {
  ssr: false,
  loading: () => <div className="stage" aria-busy="true" />,
});

export default function ClientRoot() {
  return <App />;
}
