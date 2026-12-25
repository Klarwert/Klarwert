const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["selector", '[data-theme="dark"]'],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Alle Farben stehen in src/index.css, einmal für hell und einmal für dunkel.
      colors: {
        canvas: token("canvas"),
        surface: token("surface"),
        raised: token("raised"),
        fill: token("fill"),
        ink: token("ink"),
        subtle: token("subtle"),
        brand: token("brand"),
        "on-brand": token("on-brand"),
        action: token("action"),
        "on-action": token("on-action"),
        positive: token("positive"),
        negative: token("negative"),
        warning: token("warning"),
        border: token("line"),
        input: token("line"),
        ring: token("brand"),
        background: token("surface"),
        foreground: token("ink"),
        primary: { DEFAULT: token("action"), foreground: token("on-action") },
        secondary: { DEFAULT: token("fill"), foreground: token("ink") },
        destructive: { DEFAULT: token("negative"), foreground: token("on-brand") },
        muted: { DEFAULT: token("fill"), foreground: token("subtle") },
        accent: { DEFAULT: token("fill"), foreground: token("ink") },
        popover: { DEFAULT: token("raised"), foreground: token("ink") },
      },
      borderRadius: { card: "22px", control: "12px", pill: "999px", lg: "12px", md: "10px", sm: "7px" },
      boxShadow: {
        card: "var(--shadow-card)",
        raised: "var(--shadow-raised)",
      },
      fontFamily: {
        sans: ["-apple-system", "BlinkMacSystemFont", '"Segoe UI Variable Text"', '"Segoe UI"', "Inter", "Cantarell", "system-ui", "sans-serif"],
        mono: ["ui-monospace", '"SF Mono"', "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
