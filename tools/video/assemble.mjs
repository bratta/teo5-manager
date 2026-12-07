// Cuts the recorded frames and audio into the promo: node tools/video/assemble.mjs [out.mp4]
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const OUT = new URL("./out/", import.meta.url).pathname;
const dest = process.argv[2] ?? new URL("../../teo5-manager-promo.mp4", import.meta.url).pathname;
const t = JSON.parse(execFileSync("cat", [`${OUT}timeline.json`], { encoding: "utf8" }));
const m = t.marks;
const XF = 0.5; // crossfade over the skipped part of the backup

// sync: where the blip starts in live.wav, found by silence detection
const err = execFileSync("sh", ["-c", `ffmpeg -hide_banner -t 4 -i "${OUT}live.wav" -af silencedetect=n=-45dB:d=0.05 -f null - 2>&1`], { encoding: "utf8" });
const blip = Number(/silence_end: ([\d.]+)/.exec(err)[1]);
const wavAt = (epoch) => epoch - t.syncAt + blip;

function concat(name, t0, t1) {
  const fr = t.frames;
  let i = fr.findLastIndex((f) => f.t <= t0);
  if (i < 0) i = 0;
  const lines = [];
  let last;
  for (; i < fr.length && fr[i].t < t1; i++) {
    const start = Math.max(fr[i].t, t0);
    const end = Math.min(fr[i + 1]?.t ?? t1, t1);
    lines.push(`file 'frames/${fr[i].file}'`, `duration ${(end - start).toFixed(4)}`);
    last = fr[i].file;
  }
  lines.push(`file 'frames/${last}'`);
  writeFileSync(`${OUT}${name}.txt`, lines.join("\n") + "\n");
}
const lenA = m["cut-out"] - m.start;
const lenB = m.stop - m["cut-in"];
concat("segA", m.start, m["cut-out"]);
concat("segB", m["cut-in"], m.stop);
const total = lenA + lenB - XF;
const tau = (epoch) => (epoch < m["cut-out"] ? epoch - m.start : lenA - XF + (epoch - m["cut-in"]));

// live synth audio: the "hear it" and live-edit scenes, and the sequencer scene
const live = [["live-start", "live-end"], ["seq-live-start", "seq-live-end"]]
  .filter(([a, b]) => m[a] && m[b])
  .map(([a, b]) => ({ from: m[a] - 0.2, len: m[b] + 0.8 - (m[a] - 0.2) }));
// music: intro from the top; outro arranged so the last chord lands on the end card
const bar = (4 * 60) / 95;
const lastChord = 1 + 8 * bar; // seconds into music.wav
const outroStart = tau(m.booklet) - 1.0;
const musicOffset = lastChord - (tau(m.end) - outroStart);
const outroLen = total - outroStart;
const introLen = tau(m.backup) + 3;

const filter = [
  `[0:v]fps=30,format=yuv420p[a]`,
  `[1:v]fps=30,format=yuv420p[b]`,
  `[a][b]xfade=transition=fade:duration=${XF}:offset=${(lenA - XF).toFixed(3)},fade=t=in:d=0.6,fade=t=out:st=${(total - 1).toFixed(3)}:d=1[v]`,
  `[2:a]asplit=${live.length}${live.map((_, i) => `[w${i}]`).join("")}`,
  ...live.map(({ from, len }, i) => {
    const delay = Math.round(tau(from) * 1000);
    return `[w${i}]atrim=${wavAt(from).toFixed(3)}:${(wavAt(from) + len).toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.85,afade=t=in:d=0.15,afade=t=out:st=${(len - 0.6).toFixed(3)}:d=0.6,adelay=${delay}|${delay}[live${i}]`;
  }),
  `[3:a]asplit=2[m1][m2]`,
  `[m1]atrim=0:${introLen.toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.5,afade=t=in:d=1.2,afade=t=out:st=${(introLen - 4).toFixed(3)}:d=4[intro]`,
  `[m2]atrim=${musicOffset.toFixed(3)}:${(musicOffset + outroLen).toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.5,afade=t=in:d=2,afade=t=out:st=${(outroLen - 2.5).toFixed(3)}:d=2.5,adelay=${Math.round(outroStart * 1000)}|${Math.round(outroStart * 1000)}[outro]`,
  `[intro]${live.map((_, i) => `[live${i}]`).join("")}[outro]amix=inputs=${live.length + 2}:normalize=0:duration=longest,atrim=0:${total.toFixed(3)},alimiter=limit=0.89[aout]`,
].join(";");

execFileSync("ffmpeg", [
  "-hide_banner", "-v", "error", "-y",
  "-f", "concat", "-safe", "0", "-i", `${OUT}segA.txt`,
  "-f", "concat", "-safe", "0", "-i", `${OUT}segB.txt`,
  "-i", `${OUT}live.wav`, "-i", `${OUT}music.wav`,
  "-filter_complex", filter, "-map", "[v]", "-map", "[aout]",
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30",
  "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-t", total.toFixed(3), dest,
], { stdio: "inherit" });
console.log(`${dest}  ${total.toFixed(1)} s  (blip at ${blip}s; live at ${live.map((w) => `${tau(w.from).toFixed(1)}–${tau(w.from + w.len).toFixed(1)}`).join(", ")} s; outro from ${outroStart.toFixed(1)} s)`);
