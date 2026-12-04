import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0b1220", sub: "#475467", line: "#d0d5dd", paper: "#ffffff", wash: "#f5f7fa",
        down: "#b42318", up: "#067647", brand: "#1849a9", warn: "#93370d",
      },
      fontFamily: { sans: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"] },
    },
  },
  plugins: [],
};
export default config;
