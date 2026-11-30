import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const typescriptPackageDir = path.join(root, "packages/sdk-typescript");
const typescriptCompatDir = path.join(root, "packages/sdk-typescript-compat");
const pythonPackageDir = path.join(root, "packages/sdk-python");
const pythonCompatDir = path.join(root, "packages/sdk-python-compat");
const artifactsDir = path.join(root, "artifacts/sdk");
const npmArtifactsDir = path.join(artifactsDir, "npm");
const pythonArtifactsDir = path.join(artifactsDir, "python");
const tempRoot = await mkdtemp(path.join(tmpdir(), "runprism-sdk-verify-"));
const commandEnvironment = {
  ...process.env,
  npm_config_cache: path.join(tempRoot, "npm-cache"),
  npm_config_loglevel: "error",
  npm_config_userconfig: path.join(tempRoot, "npmrc"),
  UV_CACHE_DIR: path.join(tempRoot, "uv-cache"),
};

try {
  await rm(artifactsDir, { recursive: true, force: true });
  await mkdir(npmArtifactsDir, { recursive: true });
  await mkdir(pythonArtifactsDir, { recursive: true });

  run("pnpm", ["sdk:check"], { env: commandEnvironment });
  run("pnpm", ["contracts:build"], { env: commandEnvironment });
  run(
    "pnpm",
    [
      "--filter",
      "runprism-otel-sdk",
      "--filter",
      "agent-ops-otel-sdk",
      "build",
    ],
    { env: commandEnvironment },
  );

  await packNpm(typescriptPackageDir);
  await packNpm(typescriptCompatDir);
  const npmArchive = await findFile(npmArtifactsDir, "runprism-otel-sdk-", ".tgz");
  const npmCompatArchive = await findFile(
    npmArtifactsDir,
    "agent-ops-otel-sdk-",
    ".tgz",
  );
  await verifyNpmArchive(npmArchive, "runprism-otel-sdk");
  await verifyNpmArchive(
    npmCompatArchive,
    "agent-ops-otel-sdk",
    "runprism-otel-sdk",
  );
  await smokeTypeScript(
    npmArchive,
    npmCompatArchive,
    tempRoot,
    commandEnvironment,
  );

  await buildPython(pythonPackageDir);
  await buildPython(pythonCompatDir);
  const wheel = await findFile(
    pythonArtifactsDir,
    "runprism_otel_sdk-",
    ".whl",
  );
  const sourceArchive = await findFile(
    pythonArtifactsDir,
    "runprism_otel_sdk-",
    ".tar.gz",
  );
  const compatWheel = await findFile(
    pythonArtifactsDir,
    "agent_ops_otel_sdk-",
    ".whl",
  );
  const compatSourceArchive = await findFile(
    pythonArtifactsDir,
    "agent_ops_otel_sdk-",
    ".tar.gz",
  );
  await verifyPythonArtifacts(wheel, sourceArchive, false);
  await verifyPythonArtifacts(compatWheel, compatSourceArchive, true);
  await smokePython(wheel, compatWheel, tempRoot, commandEnvironment);

  const version = JSON.parse(
    await readFile(path.join(typescriptPackageDir, "package.json"), "utf8"),
  ).version;
  const releaseFiles = [
    npmArchive,
    npmCompatArchive,
    wheel,
    sourceArchive,
    compatWheel,
    compatSourceArchive,
  ];
  const checksums = [];
  for (const file of releaseFiles) {
    checksums.push(
      `${createHash("sha256").update(await readFile(file)).digest("hex")}  ` +
        path.basename(file),
    );
  }
  await writeFile(
    path.join(artifactsDir, "SHA256SUMS"),
    `${checksums.join("\n")}\n`,
  );

  process.stdout.write(
    `Runprism SDK ${version} and legacy compatibility packages verified in ${artifactsDir}.\n`,
  );
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}

async function packNpm(packageDir) {
  run(
    "pnpm",
    ["pack", "--pack-destination", npmArtifactsDir],
    { cwd: packageDir, env: commandEnvironment },
  );
}

async function buildPython(projectDir) {
  run(
    "uv",
    ["build", "--project", projectDir, "--out-dir", pythonArtifactsDir],
    { env: commandEnvironment },
  );
}

async function verifyNpmArchive(archive, expectedName, dependency) {
  const packageJsonSource = command(
    "tar",
    ["-xOf", archive, "package/package.json"],
    {},
  );
  const packageJson = JSON.parse(packageJsonSource);
  assertEqual(packageJson.name, expectedName, "npm package name");
  assertEqual(packageJson.private, undefined, "npm private flag");
  assertEqual(packageJson.license, "Apache-2.0", "npm license");
  if (JSON.stringify(packageJson.dependencies ?? {}).includes("workspace:")) {
    throw new Error("npm package still contains a workspace dependency");
  }
  if (dependency !== undefined) {
    if (!(dependency in (packageJson.dependencies ?? {}))) {
      throw new Error(`npm compatibility package is missing ${dependency}`);
    }
  }

  const files = command("tar", ["-tf", archive], {}).split("\n");
  for (const required of [
    "package/README.md",
    "package/LICENSE",
    "package/dist/index.js",
    "package/dist/index.d.ts",
  ]) {
    if (!files.includes(required)) {
      throw new Error(`npm package is missing ${required}`);
    }
  }
  process.stdout.write(`${expectedName} package contents passed.\n`);
}

async function verifyPythonArtifacts(wheel, sourceArchive, compat) {
  const wheelFiles = command("unzip", ["-Z1", wheel], {}).split("\n");
  const metadataPath = wheelFiles.find((file) =>
    compat
      ? /agent_ops_otel_sdk-[^/]+\.dist-info\/METADATA$/.test(file)
      : /runprism_otel_sdk-[^/]+\.dist-info\/METADATA$/.test(file),
  );
  if (metadataPath === undefined) {
    throw new Error("Python wheel is missing package metadata");
  }
  const metadata = command("unzip", ["-p", wheel, metadataPath], {});
  assertIncludes(
    metadata,
    `\nName: ${compat ? "agent-ops-otel-sdk" : "runprism-otel-sdk"}\n`,
    "Python package name",
  );
  assertIncludes(
    metadata,
    "\nLicense-File: LICENSE\n",
    "Python wheel license",
  );
  assertIncludes(
    metadata,
    "\nLicense-Expression: Apache-2.0\n",
    "Python license expression",
  );
  assertIncludes(
    metadata,
    "\nRequires-Python: >=3.11\n",
    "Python minimum version",
  );
  if (compat) {
    assertIncludes(
      metadata,
      "\nRequires-Dist: runprism-otel-sdk==0.2.0\n",
      "Python compatibility dependency",
    );
  }

  for (const required of compat
    ? ["agent_ops/py.typed", "agent_ops/_version.py"]
    : ["runprism/py.typed", "runprism/_version.py"]) {
    if (!wheelFiles.includes(required)) {
      throw new Error(`Python wheel is missing ${required}`);
    }
  }
  const sourceFiles = command("tar", ["-tzf", sourceArchive], {}).split("\n");
  const sourceName = compat ? "agent_ops_otel_sdk" : "runprism_otel_sdk";
  if (
    !sourceFiles.some((file) =>
      new RegExp(`^${sourceName}-[^/]+/LICENSE$`).test(file),
    )
  ) {
    throw new Error("Python source distribution is missing LICENSE");
  }
  process.stdout.write(
    `${compat ? "Python compatibility" : "Python"} package contents passed.\n`,
  );
}

async function smokeTypeScript(archive, compatArchive, tempRoot, environment) {
  const directory = await mkdtemp(path.join(tempRoot, "typescript-"));
  await writeFile(
    path.join(directory, "package.json"),
    `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`,
  );
  run(
    "npm",
    ["install", "--ignore-scripts", archive, compatArchive],
    { cwd: directory, env: environment },
  );
  await copyFile(
    path.join(root, "scripts/sdk-smoke/typescript.mjs"),
    path.join(directory, "smoke-new.mjs"),
  );
  await copyFile(
    path.join(root, "scripts/sdk-smoke/typescript-legacy.mjs"),
    path.join(directory, "smoke-legacy.mjs"),
  );
  run("node", ["smoke-new.mjs", "success"], {
    cwd: directory,
    env: environment,
  });
  run("node", ["smoke-new.mjs", "failure"], {
    cwd: directory,
    env: environment,
  });
  run("node", ["smoke-legacy.mjs"], {
    cwd: directory,
    env: environment,
  });
}

async function smokePython(wheel, compatWheel, tempRoot, environment) {
  const directory = await mkdtemp(path.join(tempRoot, "python-"));
  const venv = path.join(directory, ".venv");
  run("uv", ["venv", "--python", "3.12", venv], { env: environment });
  const python = path.join(venv, "bin/python");
  run(
    "uv",
    ["pip", "install", "--python", python, wheel, compatWheel],
    { env: environment },
  );
  await copyFile(
    path.join(root, "scripts/sdk-smoke/python.py"),
    path.join(directory, "smoke-new.py"),
  );
  await copyFile(
    path.join(root, "scripts/sdk-smoke/python-legacy.py"),
    path.join(directory, "smoke-legacy.py"),
  );
  run(python, ["smoke-new.py", "success"], {
    cwd: directory,
    env: environment,
  });
  run(python, ["smoke-new.py", "failure"], {
    cwd: directory,
    env: environment,
  });
  run(python, ["smoke-legacy.py"], {
    cwd: directory,
    env: environment,
  });
}

async function findFile(directory, prefix, suffix) {
  const matches = (await readdir(directory)).filter(
    (file) => file.startsWith(prefix) && file.endsWith(suffix),
  );
  if (matches.length !== 1) {
    throw new Error(
      `Expected one ${prefix}*${suffix} file in ${directory}, found ${matches.length}`,
    );
  }
  return path.join(directory, matches[0]);
}

function run(commandName, args, options) {
  const result = spawnSync(commandName, args, {
    cwd: options.cwd ?? root,
    env: options.env ?? process.env,
    encoding: "utf8",
  });
  if (result.stdout !== "") {
    process.stdout.write(result.stdout);
  }
  if (result.stderr !== "") {
    process.stderr.write(result.stderr);
  }
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${commandName} ${args.join(" ")} failed with ${String(result.status)}`,
    );
  }
}

function command(commandName, args, options) {
  const result = spawnSync(commandName, args, {
    cwd: options.cwd ?? root,
    env: options.env ?? process.env,
    encoding: "utf8",
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${commandName} ${args.join(" ")} failed: ${result.stderr}`,
    );
  }
  return result.stdout;
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertIncludes(source, fragment, label) {
  if (!source.includes(fragment)) {
    throw new Error(`${label} is missing ${JSON.stringify(fragment)}`);
  }
}
