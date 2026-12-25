// Builds the one WebAssembly file that the web app, tests and MCP server share.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";

const target = "wasm32-unknown-unknown";
execFileSync("cargo", ["build", "--release", "--locked", "--target", target, "-p", "lab-wasm"], {
  stdio: "inherit",
});
mkdirSync("packages/engine-client/dist", { recursive: true });
copyFileSync(`target/${target}/release/lab_wasm.wasm`, "packages/engine-client/dist/lab.wasm");
