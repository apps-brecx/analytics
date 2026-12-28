import type { Config } from "tailwindcss";

/** Half steps go to the 4 / 8 / 12 / 16 grid. */
const GRID = { "1.5": "8px", "2.5": "12px", "3.5": "16px" };

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    // Two text sizes on the pages: 13px for reading, 12px for the small print. (The page name and headline numbers have their own classes.)
    fontSize: { xs: ["var(--fs-xs)", "1rem"], sm: ["var(--fs-sm)", "1.25rem"], base: ["var(--fs-base)", "1.5rem"] },
    extend: {
      padding: GRID, margin: GRID, gap: GRID, space: GRID,
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
      },
    },
  },
  plugins: [],
};
export default config;
