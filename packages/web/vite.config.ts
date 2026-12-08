import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: ["../.."] } },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks: they change far less often than the app.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|react-router|scheduler|@tanstack)[\\/]/ },
            // Enoki stays out: it's imported on demand, only when Google sign-in is configured.
            { name: "sui", test: (id: string) => /node_modules[\\/](@mysten|@noble|@scure|@wallet-standard|@lit|lit|valibot|bech32|graphql|gql\.tada)/.test(id) && !/[\\/]@mysten[\\/]enoki[\\/]/.test(id) },
          ],
        },
      },
    },
  },
  test: { environment: "node", include: ["test/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
