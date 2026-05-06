import { defineConfig } from "drizzle-kit";
import { getDatabaseUrl } from "./src/config/database-url.js";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dbCredentials: {
    url: getDatabaseUrl()
  },
  strict: true,
  verbose: true
});
