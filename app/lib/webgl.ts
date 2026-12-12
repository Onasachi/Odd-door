"use client";

import { useSyncExternalStore } from "react";

let supported: boolean | undefined;
const subscribe = () => () => {};

function browserSupport() {
  if (supported === undefined) {
    try {
      const context = document.createElement("canvas").getContext("webgl2");
      supported = context !== null;
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      supported = false;
    }
  }
  return supported;
}

export function useWebGL2() {
  return useSyncExternalStore(subscribe, browserSupport, () => null);
}
