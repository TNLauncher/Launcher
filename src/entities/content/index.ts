import type { Version } from "@/shared/api/sources";

export const stripDisabled = (file: string) => file.replace(/\.disabled$/, "");

/** Matches an installed file against the source's version list for its project. */
export function matchInstalledVersion(file: string, versionNumber: string | undefined, versions: Version[]): Version | undefined {
  const plain = stripDisabled(file);
  const hasFile = (version: Version) => version.files.some((f) => f.filename === plain);
  const matchesVersion = (version: Version) => version.number === versionNumber || version.name === versionNumber;
  const byFile = versions.find(hasFile);
  if (!versionNumber || (byFile && matchesVersion(byFile))) return byFile;
  // Some projects reuse a filename across releases. The source's hash match can distinguish them.
  return versions.find((version) => matchesVersion(version) && (!byFile || hasFile(version))) ?? byFile;
}
