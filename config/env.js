import { existsSync } from "node:fs";
import dotenv from "dotenv";

export function carregarEnv(envPath) {
  if (!existsSync(envPath)) return;

  const { error } = dotenv.config({ path: envPath, quiet: true });
  if (error) throw error;
}
