/**
 * The things the README promises are actually in the tarball.
 *
 * 0.7.1 shipped a README pointing at docs/AUTHORING.md and did not ship
 * docs/AUTHORING.md: `files` listed only dist/ and src/, so the reference
 * existed on GitHub and nowhere else. Anyone who installed the package and
 * followed the link found nothing. A promise in a README is part of what
 * is published, and nothing was checking it.
 *
 * So: pack the package and assert the named files came out. `npm pack
 * --dry-run` asks npm itself rather than re-implementing its ignore rules,
 * which is the only answer that cannot be subtly wrong.
 */
import { execFileSync } from "node:child_process"

/** Paths the README links to, which therefore have to be in the tarball. */
const PROMISED = [
  "docs/AUTHORING.md",
  "README.md",
  "LICENSE",
  "dist/index.js",
  // The CLI, and the two modules it imports. These were left out of the
  // tarball once already, which broke `npx @openverb/motion render` and the
  // example workflow with it. Nothing caught it, so now this does.
  "scripts/export-svg-animation.mjs",
  "scripts/svg-canvas.mjs",
  "scripts/node-image.mjs",
]

/** Internal papers that should stay in the repo. */
const WITHHELD = ["docs/motion-expansion-audit.md"]

// `--json`, because the human listing goes to stderr and reading stdout
// alone silently finds nothing - which made the first version of this check
// report every promised file missing, including ones plainly in the tarball.
const raw = execFileSync("npm", ["pack", "--dry-run", "--json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
  shell: process.platform === "win32",
})
const packed: Array<{ path: string }> = JSON.parse(raw)[0]?.files ?? []
if (!packed.length) {
  console.error("\n  npm pack reported no files at all, so this proves nothing.\n")
  process.exit(1)
}
const listing = packed.map((f) => f.path).join("\n")

const problems: string[] = []
for (const path of PROMISED) {
  if (!listing.includes(path)) problems.push(`  missing from the tarball: ${path}`)
}
for (const path of WITHHELD) {
  if (listing.includes(path)) problems.push(`  should not be published: ${path}`)
}

console.log("\nwhat the tarball carries\n")
if (problems.length) {
  for (const p of problems) console.log(p)
  console.log(`\n${problems.length} problem(s) with the published file list.\n`)
  process.exit(1)
}
console.log(`  ok    all ${PROMISED.length} promised paths present`)
console.log(`  ok    ${WITHHELD.length} internal paper(s) withheld\n`)
