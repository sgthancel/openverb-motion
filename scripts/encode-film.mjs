/**
 * Frames plus narration into a playable file.
 *
 * The narration tracks are placed at their scenes' own start times rather
 * than concatenated, because a scene's length is set by what happens in it
 * and a line should land inside its scene rather than pushing the next one
 * along. `adelay` does the placing and `amix` the summing; `normalize=0`
 * keeps a single speaking voice at the level piper produced instead of
 * ducking it by the number of inputs.
 *
 *   node scripts/encode-film.mjs <pngDir> <voiceDir> <out.mp4> [--fps 24]
 */
import { execFileSync } from "node:child_process"
import { readFileSync, existsSync, mkdirSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

const [pngDir, voiceDir, outFile] = process.argv.slice(2)
if (!pngDir || !voiceDir || !outFile) {
  console.error("usage: encode-film.mjs <pngDir> <voiceDir> <out.mp4> [--fps 24]")
  process.exit(2)
}
const fpsIndex = process.argv.indexOf("--fps")
const fps = fpsIndex > 0 ? Number(process.argv[fpsIndex + 1]) : 24

mkdirSync(dirname(outFile), { recursive: true })

const planPath = join(voiceDir, "plan.json")
const plan = existsSync(planPath) ? JSON.parse(readFileSync(planPath, "utf8")) : []

const args = ["-y", "-framerate", String(fps), "-i", join(pngDir, "f%04d.png")]

if (plan.length) {
  for (const track of plan) args.push("-i", track.wav)

  const delays = plan
    .map((track, i) => {
      const ms = Math.round(track.at * 1000)
      return `[${i + 1}:a]adelay=${ms}|${ms}[a${i}]`
    })
    .join(";")
  /**
   * `apad` after the mix, and this matters.
   *
   * The narration ends before the picture does - the last scene holds on a
   * closing line after the voice has stopped - so the mixed audio is shorter
   * than the video. With `-shortest` and no padding, ffmpeg cut the film to
   * the end of the last spoken word and threw away the final six seconds:
   * the whole ending, where the shoes move. Padding the audio with silence
   * makes the video the shorter stream again, which is what `-shortest`
   * should be trimming to.
   */
  const mix =
    `${plan.map((_, i) => `[a${i}]`).join("")}amix=inputs=${plan.length}:normalize=0[spoken];` +
    "[spoken]apad[mix]"

  args.push(
    "-filter_complex",
    `${delays};${mix}`,
    "-map", "0:v",
    "-map", "[mix]",
    "-c:a", "aac",
    "-b:a", "160k",
    "-shortest"
  )
}

args.push(
  "-c:v", "libx264",
  "-preset", "medium",
  "-crf", "19",
  "-pix_fmt", "yuv420p",
  "-movflags", "+faststart",
  outFile
)

console.log(`  encoding ${plan.length ? `with ${plan.length} narration tracks` : "silent"}…`)
execFileSync("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] })

const size = statSync(outFile).size
console.log(`  ${outFile}  ${(size / 1e6).toFixed(1)} MB`)
