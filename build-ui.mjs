import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
await build({
  entryPoints: ["ui/material.jsx"],
  outfile: "ui/material.js",
  bundle: true,
  minify: true,
  format: "iife",
  target: "chrome110",
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "inline",
});
const notices = await Promise.all(
  ["glisse", "react", "react-dom", "scheduler"].map(
    async (name) =>
      `${name}\n${await readFile(`node_modules/${name}/LICENSE`, "utf8")}`,
  ),
);
await writeFile(
  "vendor/Glass-LICENSE.txt",
  notices.join("\n\n").trimEnd() + "\n",
);
