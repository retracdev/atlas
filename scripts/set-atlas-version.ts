// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- a small release step with no Effect runtime.
/**
 * Writes Atlas's version into its manifests and prints it, and gives what the changelog lists under
 * "Next" that version. Versions are `year.month.count`, so the
 * next one after 2026.12.3 is 2026.12.4 in December and 2027.1.1 in January.
 *
 *   node scripts/set-atlas-version.ts [version]
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { releasePackageFiles } from "./lib/tagged-source-version.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const manifests = releasePackageFiles.map((file) => {
  const path = NodePath.join(root, file);
  return { path, text: NodeFS.readFileSync(path, "utf8") };
});
const current: string = JSON.parse(manifests[0]!.text).version;

const parse = (version: string) => {
  const parts = /^(\d{4})\.([1-9]|1[0-2])\.(\d+)$/.exec(version);
  if (parts === null) throw new Error(`"${version}" is not a year.month.count version.`);
  return [Number(parts[1]), Number(parts[2]), Number(parts[3])] as const;
};

const [year, month, count] = parse(current);
const today = new Date();
const thisMonth = [today.getUTCFullYear(), today.getUTCMonth() + 1] as const;
const next =
  process.argv[2]?.trim() ||
  `${thisMonth.join(".")}.${year === thisMonth[0] && month === thisMonth[1] ? count + 1 : 1}`;

const difference = parse(next)
  .map((part, index) => part - [year, month, count][index]!)
  .find((part) => part !== 0);
if (difference === undefined || difference < 0) {
  throw new Error(`${next} is not newer than ${current}.`);
}

for (const { path, text } of manifests) {
  NodeFS.writeFileSync(path, text.replace(`"version": "${current}"`, `"version": "${next}"`));
}
const changelog = NodePath.join(root, "tools/changelog/CHANGELOG.md");
NodeFS.writeFileSync(
  changelog,
  NodeFS.readFileSync(changelog, "utf8").replace(
    /^## Next$/m,
    `## ${next} (${today.toISOString().slice(0, 10)})`,
  ),
);
console.log(next);
