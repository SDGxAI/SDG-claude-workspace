/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Hochgeladene HTML-Dateien mit eingebetteten Base64-Bildern können
    // mehrere MB groß sein - Standard-Limit (1 MB) für Server Actions anheben.
    serverActions: {
      bodySizeLimit: "15mb",
    },
    // MiniCMS-Export: Twig.js (Prüfung der Vorlage) und sharp (WebP → PNG/JPG)
    // nicht bündeln, sondern direkt aus node_modules laden.
    serverComponentsExternalPackages: ["twig", "sharp"],
    // sharp bringt seine Bild-Bibliothek (libvips, ~16 MB) je Linux-Variante
    // mit. Vercel läuft auf glibc – die musl-Variante (Alpine) wird dort nie
    // geladen und muss nicht in jede Funktion gepackt werden.
    outputFileTracingExcludes: {
      "*": [
        "node_modules/@img/sharp-libvips-linuxmusl-*/**",
        "node_modules/@img/sharp-linuxmusl-*/**",
      ],
    },
  },
};

export default nextConfig;
