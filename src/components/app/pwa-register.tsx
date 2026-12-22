"use client";

// Enregistrement du Service Worker + manifest PWA (offline-first)
import { useEffect } from "react";

export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const manifest = document.createElement("link");
    manifest.rel = "manifest";
    manifest.href = "/manifest.webmanifest";
    if (!document.head.querySelector('link[rel="manifest"]')) {
      document.head.appendChild(manifest);
    }
  }, []);
  return null;
}
