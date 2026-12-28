import { BlockList, isIP } from "node:net";

// Union of every range the open-graph-preview and lib/agents guards used to block.
const BLOCKED = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], // "this network", unspecified
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT (incl. 100.100.100.200 cloud metadata)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (incl. 169.254.169.254 cloud metadata)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation TEST-NET-1
  ["192.88.99.0", 24], // deprecated 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation TEST-NET-2
  ["203.0.113.0", 24], // documentation TEST-NET-3
  ["224.0.0.0", 3], // multicast 224/4, reserved 240/4 and broadcast 255.255.255.255
] as const)
  BLOCKED.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["2001::", 23], // IETF protocol assignments incl. Teredo 2001::/32
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4
  ["3fff::", 20], // documentation
] as const)
  BLOCKED.addSubnet(address, prefix, "ipv6");

// Only global unicast (2000::/3) is eligible for IPv6. That alone rejects ::/96 (unspecified,
// loopback, IPv4-compatible), ::ffff:0:0/96 (IPv4-mapped), 64:ff9b::/96 (NAT64), 100::/64 (discard),
// fc00::/7 (unique-local), fe80::/10 (link-local), fec0::/10 (site-local) and ff00::/8 (multicast).
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");

/** True only for a literal IP address that is publicly routable. Hostnames and junk return false. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !BLOCKED.check(address, "ipv4");
  return family === 6 && GLOBAL_V6.check(address, "ipv6") && !BLOCKED.check(address, "ipv6");
}
