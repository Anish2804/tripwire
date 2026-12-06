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
        // system fonts only: 0 bytes to download (no web font)
        sans: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
export default config;
