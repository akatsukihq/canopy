import type { ToolResult, ToolValidationIssue } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Direction = "auto" | "run-to-compose" | "compose-to-run";

type Settings = {
  readonly direction: string;
};

type ComposeService = Record<string, unknown>;

const SHORT_VALUE_FLAGS = new Set(["p", "v", "e", "w", "u", "l", "h", "m"]);
const SHORT_BOOL_FLAGS = new Set(["d", "i", "t"]);

const LONG_VALUE_FLAGS = new Set([
  "name",
  "publish",
  "volume",
  "mount",
  "env",
  "env-file",
  "restart",
  "network",
  "net",
  "workdir",
  "user",
  "label",
  "hostname",
  "cap-add",
  "cap-drop",
  "memory",
  "cpus",
  "entrypoint",
  "add-host",
  "dns",
  "expose",
  "shm-size",
  "tmpfs",
  "platform",
  "pull",
]);

const LONG_BOOL_FLAGS = new Set(["detach", "interactive", "tty", "privileged", "read-only", "rm"]);

function stripCommentsAndNormalize(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

function detectDirection(input: string): "run-to-compose" | "compose-to-run" {
  const firstMeaningful = input
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("#"));

  if (!firstMeaningful) return "run-to-compose";
  if (/^(?:sudo\s+)?(?:docker|podman)\s+(?:container\s+)?run\b/i.test(firstMeaningful)) {
    return "run-to-compose";
  }
  return "compose-to-run";
}

function tokenizeShell(command: string): string[] {
  // Collapse backslash-newline continuations before tokenizing.
  const joined = command.replace(/\\\n[ \t]*/g, " ");
  const tokens: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let index = 0; index < joined.length; index += 1) {
    const ch = joined[index];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === "\\" && index + 1 < joined.length) {
        const next = joined[index + 1];
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          index += 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === "\\" && index + 1 < joined.length) {
      current += joined[index + 1];
      inToken = true;
      index += 1;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (quote !== null) {
    throw new ToolError(
      "unclosed-quote",
      `Unclosed ${quote === "'" ? "single" : "double"} quote in docker run command.`,
      "Close the quoted value and try again.",
    );
  }

  if (inToken) tokens.push(current);
  return tokens;
}

function splitDockerRunCommands(raw: string): string[] {
  const lines = raw.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current.length > 0) {
        blocks.push(current.join("\n"));
        current = [];
      }
      continue;
    }
    if (trimmed.startsWith("#") && current.length === 0) continue;
    // Start a new block if a new docker run command begins without a continuation backslash on the previous line.
    const prev = current[current.length - 1];
    if (
      current.length > 0 &&
      prev &&
      !prev.trimEnd().endsWith("\\") &&
      /^(?:sudo\s+)?(?:docker|podman)\s+(?:container\s+)?run\b/i.test(trimmed)
    ) {
      blocks.push(current.join("\n"));
      current = [line];
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join("\n"));
  return blocks;
}

function sanitizeServiceName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/^.*\//, "")
    .replace(/:.*$/, "")
    .replace(/@.*$/, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return cleaned || "app";
}

function isNamedVolumeSource(source: string): boolean {
  if (!source) return false;
  if (source.startsWith("/") || source.startsWith("./") || source.startsWith("../") || source.startsWith("~")) {
    return false;
  }
  if (/^[A-Za-z]:[\\/]/.test(source) || source.includes("/") || source.includes("\\")) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(source);
}

function parseMountSpec(
  raw: string,
  volumes: string[],
  namedVolumes: Set<string>,
  tmpfsList: string[],
  issues: ToolValidationIssue[],
): void {
  const map = new Map<string, string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      map.set(trimmed.toLowerCase(), "true");
    } else {
      map.set(trimmed.slice(0, eq).trim().toLowerCase(), trimmed.slice(eq + 1).trim());
    }
  }

  const type = (map.get("type") ?? "volume").toLowerCase();
  const source = map.get("source") ?? map.get("src") ?? "";
  const target = map.get("target") ?? map.get("dst") ?? map.get("destination") ?? "";
  const readOnly = map.has("readonly") || map.has("ro") || map.get("readonly") === "true" || map.get("ro") === "true";

  if (!target) {
    issues.push({ target: "input", message: `Skipped --mount "${raw}" because no target/destination was specified.` });
    return;
  }

  if (type === "tmpfs") {
    tmpfsList.push(target);
    return;
  }

  if (type === "volume" && source && isNamedVolumeSource(source)) {
    namedVolumes.add(source);
  }

  const base = source ? `${source}:${target}` : target;
  volumes.push(readOnly ? `${base}:ro` : base);
}

function parseSingleDockerRun(
  block: string,
  issues: ToolValidationIssue[],
): {
  readonly serviceName: string;
  readonly service: ComposeService;
  readonly namedVolumes: ReadonlySet<string>;
  readonly customNetworks: ReadonlySet<string>;
  readonly optionCount: number;
} {
  const tokens = tokenizeShell(block);
  let cursor = 0;

  if (tokens[cursor]?.toLowerCase() === "sudo") cursor += 1;
  if (tokens[cursor]?.toLowerCase() === "docker" || tokens[cursor]?.toLowerCase() === "podman") cursor += 1;
  if (tokens[cursor]?.toLowerCase() === "container") cursor += 1;
  if (tokens[cursor]?.toLowerCase() === "run") {
    cursor += 1;
  } else {
    throw new ToolError(
      "expected-docker-run",
      "Expected a `docker run` command.",
      "Start with `docker run ...` or switch Direction to `docker-compose.yml → docker run`.",
    );
  }

  let containerName = "";
  const ports: string[] = [];
  const volumes: string[] = [];
  const namedVolumes = new Set<string>();
  const env: string[] = [];
  const envFiles: string[] = [];
  const labels: string[] = [];
  const capAdd: string[] = [];
  const capDrop: string[] = [];
  const extraHosts: string[] = [];
  const dns: string[] = [];
  const expose: string[] = [];
  const tmpfs: string[] = [];
  const networks: string[] = [];
  const customNetworks = new Set<string>();
  let networkMode = "";
  let restart = "";
  let workdir = "";
  let user = "";
  let hostname = "";
  let memory = "";
  let cpus = "";
  let entrypoint = "";
  let shmSize = "";
  let platform = "";
  let pullPolicy = "";
  let privileged = false;
  let readOnly = false;
  let stdinOpen = false;
  let tty = false;
  let optionCount = 0;

  const consumeValue = (flagLabel: string, inlineValue?: string): string => {
    if (inlineValue !== undefined) return inlineValue;
    cursor += 1;
    if (cursor >= tokens.length) {
      throw new ToolError(
        "missing-flag-value",
        `Flag ${flagLabel} requires a value.`,
        `Provide a value immediately after ${flagLabel}.`,
      );
    }
    return tokens[cursor];
  };

  const applyFlag = (flag: string, inlineValue?: string) => {
    optionCount += 1;
    switch (flag) {
      case "name":
        containerName = consumeValue("--name", inlineValue);
        break;
      case "p":
      case "publish":
        ports.push(consumeValue("-p/--publish", inlineValue));
        break;
      case "v":
      case "volume": {
        const vol = consumeValue("-v/--volume", inlineValue);
        volumes.push(vol);
        const firstColon = vol.indexOf(":");
        if (firstColon > 0) {
          const src = vol.slice(0, firstColon);
          if (isNamedVolumeSource(src)) namedVolumes.add(src);
        }
        break;
      }
      case "mount":
        parseMountSpec(consumeValue("--mount", inlineValue), volumes, namedVolumes, tmpfs, issues);
        break;
      case "e":
      case "env":
        env.push(consumeValue("-e/--env", inlineValue));
        break;
      case "env-file":
        envFiles.push(consumeValue("--env-file", inlineValue));
        break;
      case "restart":
        restart = consumeValue("--restart", inlineValue);
        break;
      case "network":
      case "net": {
        const net = consumeValue("--network", inlineValue);
        if (net === "host" || net === "none" || net === "bridge" || net.startsWith("container:")) {
          networkMode = net;
        } else {
          networks.push(net);
          customNetworks.add(net);
        }
        break;
      }
      case "w":
      case "workdir":
        workdir = consumeValue("-w/--workdir", inlineValue);
        break;
      case "u":
      case "user":
        user = consumeValue("-u/--user", inlineValue);
        break;
      case "l":
      case "label":
        labels.push(consumeValue("-l/--label", inlineValue));
        break;
      case "h":
      case "hostname":
        hostname = consumeValue("-h/--hostname", inlineValue);
        break;
      case "privileged":
        privileged = inlineValue !== "false";
        break;
      case "read-only":
        readOnly = inlineValue !== "false";
        break;
      case "cap-add":
        capAdd.push(consumeValue("--cap-add", inlineValue));
        break;
      case "cap-drop":
        capDrop.push(consumeValue("--cap-drop", inlineValue));
        break;
      case "m":
      case "memory":
        memory = consumeValue("-m/--memory", inlineValue);
        break;
      case "cpus":
        cpus = consumeValue("--cpus", inlineValue);
        break;
      case "entrypoint":
        entrypoint = consumeValue("--entrypoint", inlineValue);
        break;
      case "i":
      case "interactive":
        stdinOpen = inlineValue !== "false";
        break;
      case "t":
      case "tty":
        tty = inlineValue !== "false";
        break;
      case "d":
      case "detach":
        // Detached mode is default when running `docker compose up -d`.
        break;
      case "rm":
        issues.push({
          target: "input",
          message:
            "`--rm` has no direct Compose service equivalent (use `docker compose run --rm` for one-off containers).",
        });
        break;
      case "add-host":
        extraHosts.push(consumeValue("--add-host", inlineValue));
        break;
      case "dns":
        dns.push(consumeValue("--dns", inlineValue));
        break;
      case "expose":
        expose.push(consumeValue("--expose", inlineValue));
        break;
      case "shm-size":
        shmSize = consumeValue("--shm-size", inlineValue);
        break;
      case "tmpfs":
        tmpfs.push(consumeValue("--tmpfs", inlineValue));
        break;
      case "platform":
        platform = consumeValue("--platform", inlineValue);
        break;
      case "pull":
        pullPolicy = consumeValue("--pull", inlineValue);
        break;
      default:
        issues.push({
          target: "input",
          message: `Unrecognized flag "${flag.length === 1 ? `-${flag}` : `--${flag}`}" was omitted from the generated Compose service.`,
        });
        break;
    }
  };

  let image = "";
  const commandArgs: string[] = [];

  for (; cursor < tokens.length; cursor += 1) {
    const token = tokens[cursor];

    if (image) {
      commandArgs.push(token);
      continue;
    }

    if (token === "--") {
      if (cursor + 1 < tokens.length) {
        image = tokens[cursor + 1];
        commandArgs.push(...tokens.slice(cursor + 2));
      }
      break;
    }

    if (token.startsWith("--") && token.length > 2) {
      const eq = token.indexOf("=");
      const name = (eq === -1 ? token.slice(2) : token.slice(2, eq)).toLowerCase();
      const inlineValue = eq === -1 ? undefined : token.slice(eq + 1);
      if (LONG_VALUE_FLAGS.has(name) || LONG_BOOL_FLAGS.has(name)) {
        applyFlag(name, inlineValue);
      } else {
        // Unknown long flag: if it had no =value and next token does not start with -, leave next token unless it's clearly a value? Safer: report and skip flag only when inline value present or report cleanly.
        if (
          inlineValue === undefined &&
          cursor + 1 < tokens.length &&
          !tokens[cursor + 1].startsWith("-") &&
          cursor + 2 < tokens.length
        ) {
          cursor += 1;
        }
        issues.push({
          target: "input",
          message: `Unsupported flag "${token}" was skipped.`,
        });
      }
      continue;
    }

    if (token.startsWith("-") && token.length > 1) {
      const shorts = token.slice(1);
      let shortIdx = 0;
      while (shortIdx < shorts.length) {
        const flagChar = shorts[shortIdx];
        if (SHORT_VALUE_FLAGS.has(flagChar)) {
          const rest = shorts.slice(shortIdx + 1);
          applyFlag(flagChar, rest.length > 0 ? rest : undefined);
          break;
        }
        if (SHORT_BOOL_FLAGS.has(flagChar)) {
          applyFlag(flagChar);
          shortIdx += 1;
          continue;
        }
        issues.push({
          target: "input",
          message: `Unsupported short flag "-${flagChar}" was skipped.`,
        });
        shortIdx += 1;
      }
      continue;
    }

    image = token;
  }

  if (!image) {
    throw new ToolError(
      "missing-image",
      "No container image was found in the `docker run` command.",
      "Include an image name such as `nginx:alpine` or `postgres:16`.",
    );
  }

  const serviceName = sanitizeServiceName(containerName || image);
  const service: ComposeService = { image };

  if (containerName) service.container_name = containerName;
  if (platform) service.platform = platform;
  if (pullPolicy) service.pull_policy = pullPolicy;
  if (hostname) service.hostname = hostname;
  if (user) service.user = user;
  if (workdir) service.working_dir = workdir;
  if (restart) service.restart = restart;
  if (privileged) service.privileged = true;
  if (readOnly) service.read_only = true;
  if (stdinOpen) service.stdin_open = true;
  if (tty) service.tty = true;
  if (shmSize) service.shm_size = shmSize;
  if (ports.length > 0) service.ports = ports;
  if (expose.length > 0) service.expose = expose;
  if (env.length > 0) service.environment = env;
  if (envFiles.length === 1) service.env_file = envFiles[0];
  else if (envFiles.length > 1) service.env_file = envFiles;
  if (volumes.length > 0) service.volumes = volumes;
  if (tmpfs.length > 0) service.tmpfs = tmpfs;
  if (labels.length > 0) service.labels = labels;
  if (capAdd.length > 0) service.cap_add = capAdd;
  if (capDrop.length > 0) service.cap_drop = capDrop;
  if (extraHosts.length > 0) service.extra_hosts = extraHosts;
  if (dns.length > 0) service.dns = dns;
  if (networkMode) service.network_mode = networkMode;
  else if (networks.length > 0) service.networks = networks;

  if (memory || cpus) {
    const limits: Record<string, string> = {};
    if (cpus) limits.cpus = String(cpus);
    if (memory) limits.memory = memory;
    service.deploy = { resources: { limits } };
  }

  if (entrypoint) service.entrypoint = entrypoint;
  if (commandArgs.length === 1) {
    service.command = commandArgs[0];
  } else if (commandArgs.length > 1) {
    service.command = commandArgs;
  }

  return { serviceName, service, namedVolumes, customNetworks, optionCount };
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@=,+%-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function toStringArray(value: unknown): string[] {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  return [];
}

function toKeyValueList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).map(([key, val]) =>
      val === null || val === undefined ? key : `${key}=${String(val)}`,
    );
  }
  return [];
}

function formatPortObject(entry: unknown): string | null {
  if (typeof entry === "string" || typeof entry === "number") return String(entry);
  if (!entry || typeof entry !== "object") return null;
  const obj = entry as Record<string, unknown>;
  const target = obj.target;
  if (target === undefined) return null;
  const published = obj.published;
  const hostIp = typeof obj.host_ip === "string" ? obj.host_ip : "";
  const protocol = typeof obj.protocol === "string" && obj.protocol !== "tcp" ? `/${obj.protocol}` : "";
  if (published !== undefined) {
    const prefix = hostIp ? `${hostIp}:` : "";
    return `${prefix}${published}:${target}${protocol}`;
  }
  return `${target}${protocol}`;
}

function formatVolumeEntry(entry: unknown): { readonly flag: "-v" | "--mount"; readonly value: string } | null {
  if (typeof entry === "string") return { flag: "-v", value: entry };
  if (!entry || typeof entry !== "object") return null;
  const obj = entry as Record<string, unknown>;
  const type = typeof obj.type === "string" ? obj.type : "volume";
  const source = typeof obj.source === "string" ? obj.source : "";
  const target = typeof obj.target === "string" ? obj.target : "";
  if (!target) return null;
  const parts = [`type=${type}`];
  if (source) parts.push(`source=${source}`);
  parts.push(`target=${target}`);
  if (obj.read_only === true) parts.push("readonly");
  return { flag: "--mount", value: parts.join(",") };
}

function convertServiceToDockerRun(
  serviceName: string,
  rawService: unknown,
  issues: ToolValidationIssue[],
): { readonly command: string; readonly optionCount: number } {
  if (!rawService || typeof rawService !== "object" || Array.isArray(rawService)) {
    throw new ToolError(
      "invalid-compose-service",
      `Service "${serviceName}" must be a YAML mapping.`,
      "Check the indentation under `services:` in your docker-compose.yml.",
    );
  }

  const svc = rawService as Record<string, unknown>;
  const flags: string[] = [];

  const containerName =
    typeof svc.container_name === "string" && svc.container_name.trim() ? svc.container_name.trim() : serviceName;
  flags.push(`--name ${shellQuote(containerName)}`);

  if (typeof svc.platform === "string" && svc.platform.trim()) {
    flags.push(`--platform ${shellQuote(svc.platform.trim())}`);
  }
  if (typeof svc.pull_policy === "string" && svc.pull_policy.trim()) {
    flags.push(`--pull ${shellQuote(svc.pull_policy.trim())}`);
  }
  if (typeof svc.hostname === "string" && svc.hostname.trim()) {
    flags.push(`-h ${shellQuote(svc.hostname.trim())}`);
  }
  if (typeof svc.user === "string" || typeof svc.user === "number") {
    flags.push(`-u ${shellQuote(String(svc.user))}`);
  }
  if (typeof svc.working_dir === "string" && svc.working_dir.trim()) {
    flags.push(`-w ${shellQuote(svc.working_dir.trim())}`);
  }
  if (typeof svc.restart === "string" && svc.restart.trim()) {
    flags.push(`--restart ${shellQuote(svc.restart.trim())}`);
  }
  if (svc.privileged === true) flags.push("--privileged");
  if (svc.read_only === true) flags.push("--read-only");
  if (svc.stdin_open === true) flags.push("-i");
  if (svc.tty === true) flags.push("-t");
  if (typeof svc.shm_size === "string" || typeof svc.shm_size === "number") {
    flags.push(`--shm-size ${shellQuote(String(svc.shm_size))}`);
  }

  if (typeof svc.network_mode === "string" && svc.network_mode.trim()) {
    flags.push(`--network ${shellQuote(svc.network_mode.trim())}`);
  } else if (Array.isArray(svc.networks)) {
    for (const net of svc.networks) {
      flags.push(`--network ${shellQuote(String(net))}`);
    }
  } else if (svc.networks && typeof svc.networks === "object") {
    for (const netName of Object.keys(svc.networks as Record<string, unknown>)) {
      flags.push(`--network ${shellQuote(netName)}`);
    }
  }

  if (Array.isArray(svc.ports)) {
    for (const port of svc.ports) {
      const formatted = formatPortObject(port);
      if (formatted) flags.push(`-p ${shellQuote(formatted)}`);
    }
  }

  for (const exp of toStringArray(svc.expose)) {
    flags.push(`--expose ${shellQuote(exp)}`);
  }

  for (const envEntry of toKeyValueList(svc.environment)) {
    flags.push(`-e ${shellQuote(envEntry)}`);
  }

  for (const file of toStringArray(svc.env_file)) {
    flags.push(`--env-file ${shellQuote(file)}`);
  }

  if (Array.isArray(svc.volumes)) {
    for (const vol of svc.volumes) {
      const formatted = formatVolumeEntry(vol);
      if (formatted) flags.push(`${formatted.flag} ${shellQuote(formatted.value)}`);
    }
  }

  for (const tmp of toStringArray(svc.tmpfs)) {
    flags.push(`--tmpfs ${shellQuote(tmp)}`);
  }

  for (const label of toKeyValueList(svc.labels)) {
    flags.push(`-l ${shellQuote(label)}`);
  }

  for (const cap of toStringArray(svc.cap_add)) {
    flags.push(`--cap-add ${shellQuote(cap)}`);
  }

  for (const cap of toStringArray(svc.cap_drop)) {
    flags.push(`--cap-drop ${shellQuote(cap)}`);
  }

  for (const host of toStringArray(svc.extra_hosts)) {
    flags.push(`--add-host ${shellQuote(host)}`);
  }

  for (const server of toStringArray(svc.dns)) {
    flags.push(`--dns ${shellQuote(server)}`);
  }

  // Resources: support both modern deploy.resources.limits and legacy mem_limit/cpus
  const deployLimits =
    svc.deploy &&
    typeof svc.deploy === "object" &&
    (svc.deploy as Record<string, unknown>).resources &&
    typeof (svc.deploy as Record<string, unknown>).resources === "object"
      ? ((svc.deploy as Record<string, Record<string, unknown>>).resources.limits as
          Record<string, unknown> | undefined)
      : undefined;

  const memoryLimit = deployLimits?.memory ?? svc.mem_limit;
  if (typeof memoryLimit === "string" || typeof memoryLimit === "number") {
    flags.push(`--memory ${shellQuote(String(memoryLimit))}`);
  }

  const cpuLimit = deployLimits?.cpus ?? svc.cpus;
  if (typeof cpuLimit === "string" || typeof cpuLimit === "number") {
    flags.push(`--cpus ${shellQuote(String(cpuLimit))}`);
  }

  if (typeof svc.entrypoint === "string" && svc.entrypoint.trim()) {
    flags.push(`--entrypoint ${shellQuote(svc.entrypoint.trim())}`);
  } else if (Array.isArray(svc.entrypoint) && svc.entrypoint.length > 0) {
    flags.push(`--entrypoint ${shellQuote(svc.entrypoint.map(String).join(" "))}`);
    if (svc.entrypoint.length > 1) {
      issues.push({
        target: "input",
        message: `Service "${serviceName}" uses an array entrypoint; \`docker run --entrypoint\` only accepts the executable path — move extra args to the command if needed.`,
      });
    }
  }

  if (svc.depends_on) {
    issues.push({
      target: "input",
      message: `Service "${serviceName}": \`depends_on\` has no \`docker run\` flag — start dependencies first in order.`,
    });
  }
  if (svc.healthcheck) {
    issues.push({
      target: "input",
      message: `Service "${serviceName}": \`healthcheck\` was not translated to \`docker run\`.`,
    });
  }

  let image = typeof svc.image === "string" ? svc.image.trim() : "";
  if (!image) {
    if (svc.build) {
      image = `${serviceName}:latest`;
      issues.push({
        target: "input",
        message: `Service "${serviceName}" uses \`build:\` without \`image:\` — using placeholder "${image}" (build it first with \`docker build -t ${image} .\`).`,
      });
    } else {
      throw new ToolError(
        "missing-service-image",
        `Service "${serviceName}" does not define an \`image:\` or \`build:\` field.`,
        `Add \`image: <name>:<tag>\` under services.${serviceName}.`,
      );
    }
  }

  let commandSuffix = "";
  if (typeof svc.command === "string" && svc.command.trim()) {
    commandSuffix = ` ${svc.command.trim()}`;
  } else if (Array.isArray(svc.command) && svc.command.length > 0) {
    commandSuffix = ` ${svc.command.map((part) => shellQuote(String(part))).join(" ")}`;
  }

  const lines = ["docker run -d \\", ...flags.map((flag) => `  ${flag} \\`), `  ${shellQuote(image)}${commandSuffix}`];

  return { command: lines.join("\n"), optionCount: flags.length };
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const input = stripCommentsAndNormalize(ctx.input.text);
  if (!input) {
    throw new ToolError(
      "input-required",
      "Paste a `docker run` command or a `docker-compose.yml` file.",
      "Pick one of the Postgres or Nginx examples to try both conversion directions.",
    );
  }

  const requestedDirection = (
    ctx.settings.direction === "run-to-compose" || ctx.settings.direction === "compose-to-run"
      ? ctx.settings.direction
      : "auto"
  ) as Direction;
  const resolvedDirection = requestedDirection === "auto" ? detectDirection(input) : requestedDirection;

  const { load, dump } = await import("js-yaml");
  ctx.signal.throwIfAborted();

  const issues: ToolValidationIssue[] = [];

  if (resolvedDirection === "run-to-compose") {
    const blocks = splitDockerRunCommands(input);
    const services: Record<string, ComposeService> = {};
    const allNamedVolumes = new Set<string>();
    const allCustomNetworks = new Set<string>();
    let totalOptions = 0;

    for (const block of blocks) {
      const parsed = parseSingleDockerRun(block, issues);
      let key = parsed.serviceName;
      let suffix = 2;
      while (Object.hasOwn(services, key)) {
        key = `${parsed.serviceName}-${suffix}`;
        suffix += 1;
      }
      services[key] = parsed.service;
      for (const vol of parsed.namedVolumes) allNamedVolumes.add(vol);
      for (const net of parsed.customNetworks) allCustomNetworks.add(net);
      totalOptions += parsed.optionCount;
    }

    const composeDoc: Record<string, unknown> = { services };
    if (allNamedVolumes.size > 0) {
      const topVolumes: Record<string, null> = {};
      for (const vol of allNamedVolumes) topVolumes[vol] = null;
      composeDoc.volumes = topVolumes;
    }
    if (allCustomNetworks.size > 0) {
      const topNetworks: Record<string, { external: boolean }> = {};
      for (const net of allCustomNetworks) topNetworks[net] = { external: true };
      composeDoc.networks = topNetworks;
    }

    const yamlOutput = dump(composeDoc, {
      indent: 2,
      lineWidth: -1,
      noRefs: true,
    }).replace(/: null\n/g, ":\n");

    const serviceCount = Object.keys(services).length;
    return {
      render: "code",
      code: yamlOutput.trimEnd(),
      language: "yaml",
      downloadName: "docker-compose.yml",
      issues: issues.length > 0 ? issues : undefined,
      stats: [
        { label: "Direction", value: "run → compose" },
        { label: "Services", value: String(serviceCount) },
        { label: "Flags Mapped", value: String(totalOptions) },
        { label: "Named Volumes", value: String(allNamedVolumes.size) },
      ],
    };
  }

  // compose-to-run
  let parsedYaml: unknown;
  try {
    parsedYaml = load(input);
  } catch (error) {
    throw new ToolError(
      "yaml-invalid",
      `Invalid docker-compose YAML: ${error instanceof Error ? error.message : "could not parse YAML"}`,
      "Check indentation (spaces only, no tabs) or switch Direction to `docker run → docker-compose.yml`.",
    );
  }

  if (!parsedYaml || typeof parsedYaml !== "object" || Array.isArray(parsedYaml)) {
    throw new ToolError(
      "compose-root-invalid",
      "Expected a YAML object with a `services:` section.",
      "Provide a valid docker-compose.yml file containing `services:`.",
    );
  }

  const root = parsedYaml as Record<string, unknown>;
  const rawServices =
    root.services && typeof root.services === "object" && !Array.isArray(root.services)
      ? (root.services as Record<string, unknown>)
      : null;

  if (!rawServices || Object.keys(rawServices).length === 0) {
    throw new ToolError(
      "missing-services",
      "No `services:` entries were found in the Compose YAML.",
      "Add at least one service under `services:`, e.g. `services:\\n  web:\\n    image: nginx:alpine`.",
    );
  }

  const serviceEntries = Object.entries(rawServices);
  const commands: string[] = [];
  let totalOptions = 0;

  for (const [serviceName, serviceConfig] of serviceEntries) {
    const converted = convertServiceToDockerRun(serviceName, serviceConfig, issues);
    totalOptions += converted.optionCount;
    if (serviceEntries.length > 1) {
      commands.push(`# Service: ${serviceName}\n${converted.command}`);
    } else {
      commands.push(converted.command);
    }
  }

  return {
    render: "code",
    code: commands.join("\n\n"),
    language: "bash",
    downloadName: "docker-run.sh",
    issues: issues.length > 0 ? issues : undefined,
    stats: [
      { label: "Direction", value: "compose → run" },
      { label: "Services", value: String(serviceEntries.length) },
      { label: "Flags Generated", value: String(totalOptions) },
    ],
  };
};

export default run;
