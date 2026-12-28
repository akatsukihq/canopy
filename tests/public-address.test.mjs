import { expect, test } from "vitest";

import { isPublicAddress } from "../lib/net/publicAddress.ts";

const BLOCKED = [
  // IPv4 (open-graph-preview and lib/agents lists, unioned)
  "0.0.0.0",
  "0.1.2.3",
  "10.1.2.3",
  "100.64.0.1",
  "100.100.100.200",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "172.31.255.255",
  "192.0.0.1",
  "192.0.2.1",
  "192.88.99.1",
  "192.168.1.1",
  "198.18.0.1",
  "198.19.255.255",
  "198.51.100.1",
  "203.0.113.1",
  "224.0.0.1",
  "239.255.255.255",
  "240.0.0.1",
  "255.255.255.255",
  // IPv6
  "::",
  "::1",
  "::8.8.8.8",
  "::127.0.0.1",
  "::ffff:127.0.0.1",
  "::ffff:10.0.0.1",
  "::ffff:8.8.8.8",
  "64:ff9b::808:808",
  "100::1",
  "2001::1",
  "2001:1::1",
  "2001:db8::1",
  "2002:7f00:1::",
  "3fff::1",
  "fc00::1",
  "fd00:ec2::254",
  "fe80::1",
  "febf::1",
  "fec0::1",
  "ff02::1",
  "4000::1",
  "8000::1",
  // not an IP
  "example.com",
  "",
];
const PUBLIC = [
  "8.8.8.8",
  "1.1.1.1",
  "172.32.0.1",
  "100.128.0.1",
  "2606:4700::1111",
  "2606:4700:4700::1111",
  "2a00:1450::1",
];

test.each(BLOCKED)("blocks %s", (address) => expect(isPublicAddress(address)).toBe(false));
test.each(PUBLIC)("allows %s", (address) => expect(isPublicAddress(address)).toBe(true));
