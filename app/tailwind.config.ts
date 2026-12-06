import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}", "!./src/generated/**"], // generated/ holds the compiled CSS itself (D104)
  theme: {
    extend: {
      colors: {
        // tokens live in src/app/globals.css (light and dark)
        ...Object.fromEntries(["ink", "sub", "line", "edge", "paper", "wash", "brand", "up", "down", "warn", "upbg", "downbg", "warnbg"]
          .map((k) => [k, `rgb(var(--${k}) / <alpha-value>)`])),
      },
      fontFamily: {
        // system fonts for text; one 13 KB display face for headings
        sans: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
        // headings and big numbers: self-hosted Space Grotesk 500 (13 KB, font-display: optional, D113)
        display: ['"Space Grotesk"', "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
    },
  },
  plugins: [],
};
export default config;
