import { defineConfig } from "vitest/config";

// Next.js needs "jsx": "preserve" in tsconfig.json, but the tests need JSX compiled.
export default defineConfig({ oxc: { jsx: { runtime: "automatic" } } });
