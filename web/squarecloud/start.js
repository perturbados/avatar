// Ponto de entrada no Square Cloud: carrega o .env (variáveis do painel têm prioridade),
// força o bind em 0.0.0.0 (o container define HOSTNAME com o próprio nome) e sobe o Next standalone.
const fs = require("node:fs");
const path = require("node:path");
const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
process.env.HOSTNAME = "0.0.0.0";
process.env.PORT ||= "80";
require("./server.js");
