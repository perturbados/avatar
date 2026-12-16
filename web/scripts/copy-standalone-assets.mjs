// Copia public/ e .next/static para dentro do build standalone, para `npm start`
// (node .next/standalone/server.js) servir front-end e API na mesma porta.
import fs from "node:fs";
const out = ".next/standalone";
if (fs.existsSync("public")) fs.cpSync("public", `${out}/public`, { recursive: true });
fs.cpSync(".next/static", `${out}/.next/static`, { recursive: true });
console.log("standalone: assets copiados");
