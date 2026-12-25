// Runs commands at the same time. Shows the output of those that fail.
import { exec } from "node:child_process";

const env = { ...process.env, PATH: `node_modules/.bin:${process.env.PATH}` };
const results = await Promise.all(
  process.argv.slice(2).map(
    (command) =>
      new Promise<boolean>((resolve) => {
        exec(command, { env, maxBuffer: 2 ** 26 }, (error, stdout, stderr) => {
          process.stdout.write(`${error ? "FAILED" : "ok    "} ${command}\n`);
          if (error) process.stdout.write(`${stdout}${stderr}\n`);
          resolve(error === null);
        });
      }),
  ),
);
process.exitCode = results.every(Boolean) ? 0 : 1;
