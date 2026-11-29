#!/usr/bin/env node
// npm runs a package's bin through a link in node_modules/.bin, where bin/install's own dirname would name the
// wrong folder; Node resolves the link for this file, so the installer runs from the package folder.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const install = join(dirname(fileURLToPath(import.meta.url)), "install");
const run = spawnSync("sh", [install, ...process.argv.slice(2)], { stdio: "inherit" });
if (run.error) process.stderr.write(`${run.error.message}\n`);
process.exit(run.status ?? 1);
