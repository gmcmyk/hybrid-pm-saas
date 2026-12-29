/** Writes the import template to templates/. Run after changing the sheet schemas. */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "@hybrid-pm/db";
import { generateExcelTemplateBuffer, TEMPLATE_FILE_NAME } from "../services/excelIngestion.js";

const directory = new URL("../../../../templates/", import.meta.url);
await mkdir(directory, { recursive: true });
const file = fileURLToPath(new URL(TEMPLATE_FILE_NAME, directory));
await writeFile(file, await generateExcelTemplateBuffer());
console.log(`Wrote ${file}`);
await pool.end();
