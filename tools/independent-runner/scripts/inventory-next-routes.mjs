import path from "node:path";
import { readdir, readFile, writeFile } from "node:fs/promises";

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const output = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(target));
    else output.push(target);
  }
  return output;
}

function routeForAppFile(appDirectory, file) {
  const relative = path.relative(appDirectory, file).split(path.sep);
  const leaf = relative.pop();
  const segments = relative.filter((segment) => !segment.startsWith("("));
  if (leaf === "page.tsx" || leaf === "page.jsx") {
    return `/${segments.join("/")}${segments.length ? "/" : ""}`.replace(/\/+/g, "/");
  }
  if (leaf === "route.ts" || leaf === "route.js") {
    return `/${segments.join("/")}`.replace(/\/+/g, "/");
  }
  return null;
}

export async function inventoryNextRoutes({ appDirectory, outputFile }) {
  const files = (await walk(appDirectory)).filter((file) => /\/(page|route)\.(ts|tsx|js|jsx)$/.test(file));
  const routes = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    const route = routeForAppFile(appDirectory, file);
    if (!route) continue;
    const isApi = route.startsWith("/api/");
    const isDynamicPattern = /\[[^\]]+\]/.test(route);
    const forceDynamic = /force-dynamic|cookies\(|headers\(|NextRequest|NextResponse/.test(source);
    routes.push({
      route,
      kind: isApi ? "server_route" : "page",
      isDynamicPattern,
      forceDynamic,
      staticMigrationClass: isApi || forceDynamic
        ? "requires_static_replacement_or_external_workflow"
        : isDynamicPattern
          ? "requires_enumeration"
          : "static_candidate",
      sourceFile: path.relative(path.dirname(appDirectory), file).split(path.sep).join("/"),
    });
  }
  routes.sort((a, b) => a.route.localeCompare(b.route) || a.kind.localeCompare(b.kind));
  const summary = routes.reduce((acc, route) => {
    acc.total += 1;
    acc[route.staticMigrationClass] += 1;
    return acc;
  }, { total: 0, static_candidate: 0, requires_enumeration: 0, requires_static_replacement_or_external_workflow: 0 });
  const result = { schemaVersion: 1, generatedAt: new Date().toISOString(), appDirectory, summary, routes };
  await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  return result;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [appDirectory, outputFile] = process.argv.slice(2);
  if (!appDirectory || !outputFile) {
    console.error("usage: node inventory-next-routes.mjs <app-directory> <output-json>");
    process.exit(2);
  }
  const result = await inventoryNextRoutes({ appDirectory, outputFile });
  console.log(JSON.stringify(result.summary));
}
