import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    // Two text sizes on the pages: 13px for reading, 12px for the small print. (The page name and headline numbers have their own classes.)
    fontSize: { xs: ["12px", "16px"], sm: ["13px", "19px"], base: ["15px", "22px"] },
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
      },
    },
  },
  plugins: [],
};
export default config;
