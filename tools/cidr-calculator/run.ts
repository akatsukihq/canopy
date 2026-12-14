import type {
  ToolFact,
  ToolResult,
  ToolResultSection,
  ToolValidationIssue,
  ToolVerdict,
} from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Settings = {
  readonly checkIp: string;
  readonly splitPrefix: number;
};

type IpVersion = 4 | 6;

type ParsedIp = {
  readonly version: IpVersion;
  readonly value: bigint;
};

const IPV4_MAX = 0xffff_ffffn;
const IPV6_MAX = (1n << 128n) - 1n;
const MAX_SPLIT_SUBNETS = 64;

function formatBigIntWithCommas(value: bigint): string {
  const raw = value.toString(10);
  return raw.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatHostCountCompact(value: bigint, hostBits: number): string {
  if (value <= 999_999_999_999n) return formatBigIntWithCommas(value);
  return `2^${hostBits}`;
}

function formatHostCountDetailed(value: bigint, hostBits: number): string {
  const exact = formatBigIntWithCommas(value);
  if (hostBits >= 33) return `2^${hostBits} (${exact})`;
  return exact;
}

function parseIpv4(raw: string): bigint | null {
  const trimmed = raw.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 4) return null;
  let result = 0n;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    result = (result << 8n) | BigInt(octet);
  }
  return result;
}

function formatIpv4(value: bigint): string {
  return [
    Number((value >> 24n) & 0xffn),
    Number((value >> 16n) & 0xffn),
    Number((value >> 8n) & 0xffn),
    Number(value & 0xffn),
  ].join(".");
}

function ipv4ToBinary(value: bigint): string {
  return [
    ((value >> 24n) & 0xffn).toString(2).padStart(8, "0"),
    ((value >> 16n) & 0xffn).toString(2).padStart(8, "0"),
    ((value >> 8n) & 0xffn).toString(2).padStart(8, "0"),
    (value & 0xffn).toString(2).padStart(8, "0"),
  ].join(".");
}

function parseIpv6(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.includes(":")) return null;
  if (trimmed.includes(":::")) return null;

  const doubleColonParts = trimmed.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string, allowEmbeddedIpv4: boolean): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const hextets: number[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (!token) return null;
      if (token.includes(".")) {
        if (!allowEmbeddedIpv4 || index !== tokens.length - 1) return null;
        const ipv4 = parseIpv4(token);
        if (ipv4 === null) return null;
        hextets.push(Number((ipv4 >> 16n) & 0xffffn), Number(ipv4 & 0xffffn));
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
        hextets.push(Number.parseInt(token, 16));
      }
    }
    return hextets;
  };

  let fullHextets: number[];
  if (doubleColonParts.length === 1) {
    const parsed = parseSide(doubleColonParts[0], true);
    if (!parsed || parsed.length !== 8) return null;
    fullHextets = parsed;
  } else {
    const left = parseSide(doubleColonParts[0], false);
    const right = parseSide(doubleColonParts[1], true);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    fullHextets = [...left, ...Array<number>(missing).fill(0), ...right];
  }

  let value = 0n;
  for (const hextet of fullHextets) {
    value = (value << 16n) | BigInt(hextet);
  }
  return value;
}

function ipv6Hextets(value: bigint): number[] {
  const groups: number[] = [];
  for (let index = 7; index >= 0; index -= 1) {
    groups.push(Number((value >> BigInt(index * 16)) & 0xffffn));
  }
  return groups;
}

function formatIpv6Expanded(value: bigint): string {
  return ipv6Hextets(value)
    .map((group) => group.toString(16).padStart(4, "0"))
    .join(":");
}

/** RFC 5952 canonical compressed IPv6 representation. */
function formatIpv6Compressed(value: bigint): string {
  const groups = ipv6Hextets(value);
  let bestStart = -1;
  let bestLength = 0;
  let currentStart = -1;
  let currentLength = 0;

  for (let index = 0; index < groups.length; index += 1) {
    if (groups[index] === 0) {
      if (currentStart === -1) {
        currentStart = index;
        currentLength = 1;
      } else {
        currentLength += 1;
      }
      if (currentLength > bestLength) {
        bestStart = currentStart;
        bestLength = currentLength;
      }
    } else {
      currentStart = -1;
      currentLength = 0;
    }
  }

  if (bestLength < 2) {
    return groups.map((group) => group.toString(16)).join(":");
  }

  const before = groups
    .slice(0, bestStart)
    .map((group) => group.toString(16))
    .join(":");
  const after = groups
    .slice(bestStart + bestLength)
    .map((group) => group.toString(16))
    .join(":");

  return `${before}::${after}`;
}

function ipv6ToBinary(value: bigint): string {
  const groups = ipv6Hextets(value).map((group) => group.toString(2).padStart(16, "0"));
  return `${groups.slice(0, 4).join(":")}\n             ${groups.slice(4).join(":")}`;
}

function parseIpAddress(raw: string): ParsedIp | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes(":")) {
    const v6 = parseIpv6(trimmed);
    return v6 === null ? null : { version: 6, value: v6 };
  }
  const v4 = parseIpv4(trimmed);
  return v4 === null ? null : { version: 4, value: v4 };
}

function prefixMask(version: IpVersion, prefix: number): bigint {
  const bits = version === 4 ? 32 : 128;
  if (prefix === 0) return 0n;
  return ((1n << BigInt(prefix)) - 1n) << BigInt(bits - prefix);
}

function isInCidr(ip: bigint, network: bigint, version: IpVersion, prefix: number): boolean {
  const mask = prefixMask(version, prefix);
  return (ip & mask) === (network & mask);
}

function classifyIpv4(network: bigint, prefix: number): { readonly ipClass: string; readonly scope: string } {
  const firstOctet = Number((network >> 24n) & 0xffn);
  const ipClass =
    firstOctet < 128
      ? "Class A"
      : firstOctet < 192
        ? "Class B"
        : firstOctet < 224
          ? "Class C"
          : firstOctet < 240
            ? "Class D (Multicast)"
            : "Class E (Reserved)";

  const ranges: readonly { readonly cidr: string; readonly scope: string }[] = [
    { cidr: "10.0.0.0/8", scope: "Private (RFC 1918)" },
    { cidr: "172.16.0.0/12", scope: "Private (RFC 1918)" },
    { cidr: "192.168.0.0/16", scope: "Private (RFC 1918)" },
    { cidr: "100.64.0.0/10", scope: "CGNAT / Shared (RFC 6598)" },
    { cidr: "127.0.0.0/8", scope: "Loopback (RFC 1122)" },
    { cidr: "169.254.0.0/16", scope: "Link-Local (RFC 3927)" },
    { cidr: "0.0.0.0/8", scope: "Current Network (RFC 1122)" },
    { cidr: "192.0.0.0/24", scope: "IETF Protocol (RFC 6890)" },
    { cidr: "192.0.2.0/24", scope: "Documentation TEST-NET-1 (RFC 5737)" },
    { cidr: "198.51.100.0/24", scope: "Documentation TEST-NET-2 (RFC 5737)" },
    { cidr: "203.0.113.0/24", scope: "Documentation TEST-NET-3 (RFC 5737)" },
    { cidr: "198.18.0.0/15", scope: "Benchmarking (RFC 2544)" },
    { cidr: "224.0.0.0/4", scope: "Multicast (RFC 5771)" },
    { cidr: "255.255.255.255/32", scope: "Limited Broadcast (RFC 919)" },
    { cidr: "240.0.0.0/4", scope: "Reserved (RFC 1112)" },
  ];

  for (const range of ranges) {
    const [addr, bitsStr] = range.cidr.split("/");
    const rangeNet = parseIpv4(addr)!;
    const rangePrefix = Number(bitsStr);
    if (prefix >= rangePrefix && isInCidr(network, rangeNet, 4, rangePrefix)) {
      return { ipClass, scope: range.scope };
    }
  }

  return { ipClass, scope: prefix === 0 ? "Global / Default Route" : "Public (Globally Routable)" };
}

function classifyIpv6(network: bigint, prefix: number): { readonly ipClass: string; readonly scope: string } {
  const ranges: readonly { readonly cidr: string; readonly scope: string; readonly kind: string }[] = [
    { cidr: "::/128", scope: "Unspecified (RFC 4291)", kind: "Special" },
    { cidr: "::1/128", scope: "Loopback (RFC 4291)", kind: "Loopback" },
    { cidr: "::ffff:0:0/96", scope: "IPv4-Mapped (RFC 4291)", kind: "Transition" },
    { cidr: "64:ff9b::/96", scope: "IPv4/IPv6 NAT64 (RFC 6052)", kind: "Transition" },
    { cidr: "100::/64", scope: "Discard-Only (RFC 6666)", kind: "Special" },
    { cidr: "2001:db8::/32", scope: "Documentation (RFC 3849)", kind: "Documentation" },
    { cidr: "2001::/32", scope: "Teredo Tunneling (RFC 4380)", kind: "Transition" },
    { cidr: "2002::/16", scope: "6to4 (RFC 3056)", kind: "Transition" },
    { cidr: "fc00::/7", scope: "Unique Local / Private (RFC 4193)", kind: "Private (ULA)" },
    { cidr: "fe80::/10", scope: "Link-Local (RFC 4291)", kind: "Link-Local" },
    { cidr: "ff00::/8", scope: "Multicast (RFC 4291)", kind: "Multicast" },
    { cidr: "2000::/3", scope: "Public / Global Unicast (RFC 4291)", kind: "Global Unicast" },
  ];

  for (const range of ranges) {
    const [addr, bitsStr] = range.cidr.split("/");
    const rangeNet = parseIpv6(addr)!;
    const rangePrefix = Number(bitsStr);
    if (prefix >= rangePrefix && isInCidr(network, rangeNet, 6, rangePrefix)) {
      return { ipClass: range.kind, scope: range.scope };
    }
  }

  return {
    ipClass: prefix === 0 ? "Default Route" : "Reserved",
    scope: prefix === 0 ? "Global / Default Route" : "Reserved / Unassigned",
  };
}

function parseCidrInput(raw: string): {
  readonly version: IpVersion;
  readonly ip: bigint;
  readonly prefix: number;
  readonly explicitPrefix: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ToolError(
      "input-required",
      "Enter a CIDR block or IP address.",
      "Try an IPv4 CIDR like 192.168.1.0/24 or an IPv6 CIDR like 2001:db8::/32.",
    );
  }

  const slashParts = trimmed.split("/");
  if (slashParts.length > 2) {
    throw new ToolError(
      "invalid-cidr",
      "CIDR notation may contain at most one '/' separator.",
      "Use <address>/<prefix>, for example 10.0.0.0/16 or 2001:db8::/32.",
    );
  }

  const parsedIp = parseIpAddress(slashParts[0]);
  if (!parsedIp) {
    throw new ToolError(
      "invalid-ip",
      `"${slashParts[0]}" is not a valid IPv4 or IPv6 address.`,
      "Check the octets (0–255 for IPv4) or hexadecimal groups (for IPv6).",
    );
  }

  const maxPrefix = parsedIp.version === 4 ? 32 : 128;
  if (slashParts.length === 1) {
    return { version: parsedIp.version, ip: parsedIp.value, prefix: maxPrefix, explicitPrefix: false };
  }

  const prefixRaw = slashParts[1].trim();
  if (!/^(0|[1-9]\d{0,2})$/.test(prefixRaw)) {
    throw new ToolError(
      "invalid-prefix",
      `Prefix length "/${prefixRaw}" is not a valid integer.`,
      `Enter a whole number from 0 to ${maxPrefix} for IPv${parsedIp.version}.`,
    );
  }

  const prefix = Number(prefixRaw);
  if (prefix < 0 || prefix > maxPrefix) {
    throw new ToolError(
      "prefix-out-of-range",
      `IPv${parsedIp.version} prefix length must be between 0 and ${maxPrefix} (got /${prefix}).`,
      `Use a prefix from /0 to /${maxPrefix}.`,
    );
  }

  return { version: parsedIp.version, ip: parsedIp.value, prefix, explicitPrefix: true };
}

function buildSplitSection(
  version: IpVersion,
  network: bigint,
  prefix: number,
  splitPrefix: number,
): ToolResultSection {
  const maxBits = version === 4 ? 32 : 128;
  const totalChildren = 1n << BigInt(splitPrefix - prefix);
  const childSize = 1n << BigInt(maxBits - splitPrefix);
  const countToRender = totalChildren > BigInt(MAX_SPLIT_SUBNETS) ? MAX_SPLIT_SUBNETS : Number(totalChildren);
  const rows: string[][] = [];

  for (let index = 0; index < countToRender; index += 1) {
    const childNet = network + BigInt(index) * childSize;
    const childEnd = childNet + childSize - 1n;

    if (version === 4) {
      const first = splitPrefix >= 31 ? childNet : childNet + 1n;
      const last = splitPrefix >= 31 ? childEnd : childEnd - 1n;
      const usable = splitPrefix === 32 ? 1n : splitPrefix === 31 ? 2n : childSize - 2n;
      rows.push([
        String(index + 1),
        `${formatIpv4(childNet)}/${splitPrefix}`,
        formatIpv4(first),
        formatIpv4(last),
        formatIpv4(childEnd),
        formatBigIntWithCommas(usable),
      ]);
    } else {
      rows.push([
        String(index + 1),
        `${formatIpv6Compressed(childNet)}/${splitPrefix}`,
        formatIpv6Compressed(childNet),
        formatIpv6Compressed(childEnd),
        formatHostCountCompact(childSize, maxBits - splitPrefix),
      ]);
    }
  }

  const titleCount =
    totalChildren > BigInt(MAX_SPLIT_SUBNETS)
      ? `first ${MAX_SPLIT_SUBNETS} of ${formatHostCountCompact(totalChildren, splitPrefix - prefix)}`
      : formatBigIntWithCommas(totalChildren);

  return {
    title: `Split into /${splitPrefix} subnets (${titleCount})`,
    body: {
      render: "table",
      columns:
        version === 4
          ? ["#", "Subnet CIDR", "First Host", "Last Host", "Broadcast", "Usable Hosts"]
          : ["#", "Subnet CIDR", "First Address", "Last Address", "Total Addresses"],
      rows,
      truncated: totalChildren > BigInt(MAX_SPLIT_SUBNETS),
      downloadName: `subnets-${splitPrefix}.csv`,
    },
  };
}

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  const { version, ip, prefix, explicitPrefix } = parseCidrInput(ctx.input.text);
  const maxBits = version === 4 ? 32 : 128;
  const hostBits = maxBits - prefix;
  const mask = prefixMask(version, prefix);
  const wildcard = (version === 4 ? IPV4_MAX : IPV6_MAX) ^ mask;
  const network = ip & mask;
  const broadcastOrLast = network | wildcard;
  const totalAddresses = 1n << BigInt(hostBits);

  const issues: ToolValidationIssue[] = [];
  if (!explicitPrefix) {
    issues.push({
      target: "input",
      message: `No prefix length was provided — calculated as a single-host /${maxBits} block.`,
    });
  } else if (ip !== network) {
    const formattedNetwork = version === 4 ? formatIpv4(network) : formatIpv6Compressed(network);
    issues.push({
      target: "input",
      message: `Input address has host bits set; canonical network CIDR is ${formattedNetwork}/${prefix}.`,
    });
  }

  const classification = version === 4 ? classifyIpv4(network, prefix) : classifyIpv6(network, prefix);

  let entries: ToolFact[];
  let stats: ToolFact[];
  let binaryText: string;
  let canonicalCidr: string;
  let jsonSummary: Record<string, unknown>;

  if (version === 4) {
    const firstUsable = prefix >= 31 ? network : network + 1n;
    const lastUsable = prefix >= 31 ? broadcastOrLast : broadcastOrLast - 1n;
    const usableHosts = prefix === 32 ? 1n : prefix === 31 ? 2n : totalAddresses - 2n;
    const netStr = formatIpv4(network);
    const bcastStr = formatIpv4(broadcastOrLast);
    const maskStr = formatIpv4(mask);
    const wildcardStr = formatIpv4(wildcard);
    const firstStr = formatIpv4(firstUsable);
    const lastStr = formatIpv4(lastUsable);
    canonicalCidr = `${netStr}/${prefix}`;

    entries = [
      { label: "Canonical CIDR", value: canonicalCidr },
      { label: "Network Address", value: netStr },
      { label: "Broadcast Address", value: bcastStr },
      { label: "Subnet Mask", value: maskStr },
      { label: "Wildcard Mask", value: wildcardStr },
      { label: "First Usable Host", value: firstStr },
      { label: "Last Usable Host", value: lastStr },
      { label: "Usable Hosts", value: formatBigIntWithCommas(usableHosts) },
      { label: "Total Addresses", value: formatBigIntWithCommas(totalAddresses) },
      { label: "IP Class", value: classification.ipClass },
      { label: "Scope / Type", value: classification.scope },
      { label: "Integer Range", value: `${network.toString(10)} – ${broadcastOrLast.toString(10)}` },
    ];

    stats = [
      { label: "Version", value: "IPv4" },
      { label: "Prefix", value: `/${prefix}` },
      { label: "Usable Hosts", value: formatBigIntWithCommas(usableHosts) },
      { label: "Scope", value: classification.scope.split(" (")[0] },
    ];

    binaryText = [
      `Input IP    : ${ipv4ToBinary(ip)}`,
      `Network     : ${ipv4ToBinary(network)}`,
      `Subnet Mask : ${ipv4ToBinary(mask)}  (${prefix} network bits / ${hostBits} host bits)`,
      `Wildcard    : ${ipv4ToBinary(wildcard)}`,
      `Broadcast   : ${ipv4ToBinary(broadcastOrLast)}`,
    ].join("\n");

    jsonSummary = {
      version: 4,
      input: ctx.input.text.trim(),
      cidr: canonicalCidr,
      network: netStr,
      broadcast: bcastStr,
      subnetMask: maskStr,
      wildcardMask: wildcardStr,
      firstUsableHost: firstStr,
      lastUsableHost: lastStr,
      usableHosts: usableHosts.toString(10),
      totalAddresses: totalAddresses.toString(10),
      ipClass: classification.ipClass,
      scope: classification.scope,
      binary: {
        ip: ipv4ToBinary(ip),
        network: ipv4ToBinary(network),
        subnetMask: ipv4ToBinary(mask),
        wildcardMask: ipv4ToBinary(wildcard),
      },
    };
  } else {
    const netCompressed = formatIpv6Compressed(network);
    const netExpanded = formatIpv6Expanded(network);
    const lastCompressed = formatIpv6Compressed(broadcastOrLast);
    const lastExpanded = formatIpv6Expanded(broadcastOrLast);
    const maskCompressed = formatIpv6Compressed(mask);
    const wildcardCompressed = formatIpv6Compressed(wildcard);
    canonicalCidr = `${netCompressed}/${prefix}`;

    entries = [
      { label: "Canonical CIDR", value: canonicalCidr },
      { label: "Network Address", value: netCompressed },
      { label: "Expanded Network", value: netExpanded },
      { label: "Subnet Mask", value: maskCompressed },
      { label: "Wildcard Mask", value: wildcardCompressed },
      { label: "First Host Address", value: netCompressed },
      { label: "Last Host Address", value: lastCompressed },
      { label: "Expanded Last Address", value: lastExpanded },
      { label: "Total / Usable Addresses", value: formatHostCountDetailed(totalAddresses, hostBits) },
      { label: "Address Type", value: classification.ipClass },
      { label: "Scope / RFC", value: classification.scope },
    ];

    stats = [
      { label: "Version", value: "IPv6" },
      { label: "Prefix", value: `/${prefix}` },
      { label: "Addresses", value: formatHostCountCompact(totalAddresses, hostBits) },
      { label: "Scope", value: classification.scope.split(" (")[0] },
    ];

    binaryText = [
      `Network    : ${ipv6ToBinary(network)}`,
      `Mask (/${String(prefix).padStart(3, " ")}) : ${ipv6ToBinary(mask)}`,
      `Wildcard   : ${ipv6ToBinary(wildcard)}`,
    ].join("\n");

    jsonSummary = {
      version: 6,
      input: ctx.input.text.trim(),
      cidr: canonicalCidr,
      network: netCompressed,
      networkExpanded: netExpanded,
      subnetMask: maskCompressed,
      wildcardMask: wildcardCompressed,
      firstAddress: netCompressed,
      lastAddress: lastCompressed,
      lastAddressExpanded: lastExpanded,
      totalAddresses: totalAddresses.toString(10),
      addressType: classification.ipClass,
      scope: classification.scope,
    };
  }

  // Optional IP membership check
  let verdict: ToolVerdict | undefined;
  const checkIpRaw = ctx.settings.checkIp.trim();
  if (checkIpRaw) {
    const target = parseIpAddress(checkIpRaw);
    if (!target) {
      verdict = {
        level: "error",
        label: "Invalid Check IP",
        detail: `"${checkIpRaw}" is not a valid IPv4 or IPv6 address.`,
      };
    } else if (target.version !== version) {
      verdict = {
        level: "warn",
        label: "Address family mismatch",
        detail: `${checkIpRaw} is IPv${target.version}, so it cannot belong to IPv${version} block ${canonicalCidr}.`,
      };
    } else {
      const inside = (target.value & mask) === network;
      const normalizedTarget = target.version === 4 ? formatIpv4(target.value) : formatIpv6Compressed(target.value);
      if (inside) {
        const offset = target.value - network;
        const role =
          version === 4 && prefix <= 30 && target.value === network
            ? " (network address)"
            : version === 4 && prefix <= 30 && target.value === broadcastOrLast
              ? " (broadcast address)"
              : "";
        verdict = {
          level: "ok",
          label: "IP is inside CIDR block",
          detail: `${normalizedTarget} belongs to ${canonicalCidr} — offset +${formatBigIntWithCommas(offset)}${role}.`,
        };
      } else {
        verdict = {
          level: "warn",
          label: "IP is outside CIDR block",
          detail: `${normalizedTarget} is NOT inside ${canonicalCidr}.`,
        };
      }
      jsonSummary.ipMembershipCheck = {
        ip: normalizedTarget,
        inside,
      };
    }
  }

  const sections: ToolResultSection[] = [
    {
      title: "Binary representation",
      body: {
        render: "code",
        code: binaryText,
        language: "text",
      },
    },
  ];

  // Optional subnet splitting
  const splitPrefix = Math.round(Number(ctx.settings.splitPrefix) || 0);
  if (splitPrefix > 0) {
    if (splitPrefix <= prefix) {
      issues.push({
        target: "settings",
        targetId: "splitPrefix",
        message: `Split prefix (/${splitPrefix}) must be larger than the CIDR prefix (/${prefix}).`,
      });
    } else if (splitPrefix > maxBits) {
      issues.push({
        target: "settings",
        targetId: "splitPrefix",
        message: `Split prefix (/${splitPrefix}) exceeds the maximum IPv${version} prefix (/${maxBits}).`,
      });
    } else {
      sections.push(buildSplitSection(version, network, prefix, splitPrefix));
    }
  }

  return {
    render: "key-value",
    entries,
    stats,
    verdict,
    issues: issues.length > 0 ? issues : undefined,
    sections,
    artifacts: [
      {
        storage: "inline",
        content: JSON.stringify(jsonSummary, null, 2),
        mimeType: "application/json;charset=utf-8",
        name: "cidr-report.json",
      },
    ],
  };
};

export default run;
