export type RoleBits = {
  readonly read: boolean;
  readonly write: boolean;
  readonly execute: boolean;
};

export type SpecialBits = {
  readonly setuid: boolean;
  readonly setgid: boolean;
  readonly sticky: boolean;
};

export type ChmodBits = {
  readonly special: SpecialBits;
  readonly owner: RoleBits;
  readonly group: RoleBits;
  readonly public: RoleBits;
};

export type ChmodPreset = {
  readonly octal: string;
  readonly label: string;
  readonly summary: string;
};

export const DEFAULT_CHMOD_OCTAL = "755";

export const CHMOD_PRESETS: readonly ChmodPreset[] = [
  { octal: "755", label: "Executable / Dir", summary: "Owner rwx, group & public rx" },
  { octal: "644", label: "Standard File", summary: "Owner rw, group & public read-only" },
  { octal: "600", label: "Private SSH Key", summary: "Owner read/write only" },
  { octal: "700", label: "Private Dir", summary: "Owner full access only" },
  { octal: "775", label: "Shared Team Dir", summary: "Owner & group rwx, public rx" },
  { octal: "400", label: "Read-Only Secret", summary: "Owner read-only, no one else" },
];

function digitToRole(digit: number): RoleBits {
  return {
    read: Boolean(digit & 4),
    write: Boolean(digit & 2),
    execute: Boolean(digit & 1),
  };
}

export function roleToDigit(role: RoleBits): number {
  return (role.read ? 4 : 0) + (role.write ? 2 : 0) + (role.execute ? 1 : 0);
}

export function specialToDigit(special: SpecialBits): number {
  return (special.setuid ? 4 : 0) + (special.setgid ? 2 : 0) + (special.sticky ? 1 : 0);
}

export function parseChmodMode(raw: string): ChmodBits | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Octal form: 3 or 4 octal digits (e.g. 755, 0644, 4755)
  if (/^[0-7]{3,4}$/.test(trimmed)) {
    const padded = trimmed.length === 3 ? `0${trimmed}` : trimmed;
    const specialDigit = Number(padded[0]);
    const ownerDigit = Number(padded[1]);
    const groupDigit = Number(padded[2]);
    const publicDigit = Number(padded[3]);
    return {
      special: {
        setuid: Boolean(specialDigit & 4),
        setgid: Boolean(specialDigit & 2),
        sticky: Boolean(specialDigit & 1),
      },
      owner: digitToRole(ownerDigit),
      group: digitToRole(groupDigit),
      public: digitToRole(publicDigit),
    };
  }

  // Symbolic form: 9 chars (rwxr-xr-x) or 10 chars with file type (-rwxr-xr-x, drwxr-xr-x, lrwxrwxrwx)
  const symbolic = trimmed.length === 10 && /^[-dlcbps]/.test(trimmed) ? trimmed.slice(1) : trimmed;
  if (symbolic.length !== 9) return null;

  const [ur, uw, ux, gr, gw, gx, or_, ow, ox] = symbolic;
  if (!/^[r-]$/.test(ur) || !/^[w-]$/.test(uw) || !/^[xsS-]$/.test(ux)) return null;
  if (!/^[r-]$/.test(gr) || !/^[w-]$/.test(gw) || !/^[xsS-]$/.test(gx)) return null;
  if (!/^[r-]$/.test(or_) || !/^[w-]$/.test(ow) || !/^[xtT-]$/.test(ox)) return null;

  return {
    special: {
      setuid: ux === "s" || ux === "S",
      setgid: gx === "s" || gx === "S",
      sticky: ox === "t" || ox === "T",
    },
    owner: {
      read: ur === "r",
      write: uw === "w",
      execute: ux === "x" || ux === "s",
    },
    group: {
      read: gr === "r",
      write: gw === "w",
      execute: gx === "x" || gx === "s",
    },
    public: {
      read: or_ === "r",
      write: ow === "w",
      execute: ox === "x" || ox === "t",
    },
  };
}

export function formatOctal(bits: ChmodBits, forceFourDigits = false): string {
  const s = specialToDigit(bits.special);
  const u = roleToDigit(bits.owner);
  const g = roleToDigit(bits.group);
  const o = roleToDigit(bits.public);
  return s > 0 || forceFourDigits ? `${s}${u}${g}${o}` : `${u}${g}${o}`;
}

export function formatSymbolic(bits: ChmodBits, withLeadingDash = false): string {
  const ownerExec = bits.special.setuid ? (bits.owner.execute ? "s" : "S") : bits.owner.execute ? "x" : "-";
  const groupExec = bits.special.setgid ? (bits.group.execute ? "s" : "S") : bits.group.execute ? "x" : "-";
  const publicExec = bits.special.sticky ? (bits.public.execute ? "t" : "T") : bits.public.execute ? "x" : "-";

  const nine = [
    bits.owner.read ? "r" : "-",
    bits.owner.write ? "w" : "-",
    ownerExec,
    bits.group.read ? "r" : "-",
    bits.group.write ? "w" : "-",
    groupExec,
    bits.public.read ? "r" : "-",
    bits.public.write ? "w" : "-",
    publicExec,
  ].join("");

  return withLeadingDash ? `-${nine}` : nine;
}

export function formatSymbolicClause(bits: ChmodBits): string {
  const toLetters = (role: RoleBits, specialFlag?: "s" | "t") => {
    const letters = [role.read ? "r" : "", role.write ? "w" : "", role.execute ? "x" : "", specialFlag ?? ""].join("");
    return letters;
  };
  const parts = [
    `u=${toLetters(bits.owner, bits.special.setuid ? "s" : undefined)}`,
    `g=${toLetters(bits.group, bits.special.setgid ? "s" : undefined)}`,
    `o=${toLetters(bits.public, bits.special.sticky ? "t" : undefined)}`,
  ];
  return parts.join(",");
}

export function describeRole(role: RoleBits): string {
  const actions: string[] = [];
  if (role.read) actions.push("read");
  if (role.write) actions.push("write");
  if (role.execute) actions.push("execute / traverse");
  if (actions.length === 0) return "No access (cannot read, modify, or execute).";
  if (actions.length === 3) return "Full access — can read, write, and execute (or open directory).";
  return `Can ${actions.join(" and ")}.`;
}

export function describeSpecialBits(special: SpecialBits): string[] {
  const notes: string[] = [];
  if (special.setuid) {
    notes.push("Setuid (4): Executable runs with the file owner's privileges.");
  }
  if (special.setgid) {
    notes.push("Setgid (2): Runs with the file's group, or new files in a directory inherit its group.");
  }
  if (special.sticky) {
    notes.push("Sticky bit (1): Inside a directory, only the file owner or root can delete or rename entries.");
  }
  return notes;
}

export function getSecurityNotice(bits: ChmodBits): {
  readonly level: "ok" | "warn";
  readonly label: string;
  readonly detail: string;
} {
  if (bits.public.write && bits.special.setuid) {
    return {
      level: "warn",
      label: "High-risk permission combination",
      detail: "World-writable with Setuid enabled lets any user modify a privileged executable. Avoid in production.",
    };
  }
  if (bits.public.write && !bits.special.sticky) {
    return {
      level: "warn",
      label: "World-writable permission",
      detail:
        "Public/others have write access without the sticky bit. Prefer 755/644 or add the sticky bit (1777) for shared temp directories.",
    };
  }
  if (bits.special.setuid || bits.special.setgid) {
    return {
      level: "ok",
      label: "Special permission bits active",
      detail: `Mode ${formatOctal(bits)} (${formatSymbolic(bits, true)}) includes elevated special bits — verify ownership before applying.`,
    };
  }
  return {
    level: "ok",
    label: "Valid Unix permission mode",
    detail: `Octal ${formatOctal(bits)} (${formatOctal(bits, true)}) maps to symbolic ${formatSymbolic(bits, true)}.`,
  };
}
