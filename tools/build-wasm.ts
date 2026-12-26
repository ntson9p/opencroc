// Builds the WebAssembly files: one with all engines, which the web app, tests and MCP
// server share, and one that paints pictures, which only programs without a browser need.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";

const target = "wasm32-unknown-unknown";

// One after the other: together, Cargo would give both the same features of shared
// libraries, so a change to pictures could change the engines.
function build(crate: string, folder: string, name: string): void {
  execFileSync("cargo", ["build", "--release", "--locked", "--target", target, "-p", crate], {
    stdio: "inherit",
  });
  mkdirSync(folder, { recursive: true });
  const built = `target/${target}/release/${crate.replaceAll("-", "_")}.wasm`;
  copyFileSync(built, `${folder}/${name}`);
}

build("lab-wasm", "packages/engine-client/dist", "lab.wasm");
build("lab-picture", "apps/mcp/dist", "picture.wasm");
