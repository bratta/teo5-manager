/** Save or restore the edit buffer: npx tsx tools/probe/editbuffer-io.ts save|restore <file> */
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "../../src/midi/link";
import { CMD, kind, requestEditBuffer } from "../../src/protocol/teo5";
import { openNodeLink } from "./node-link";

const [mode, file] = process.argv.slice(2);
if (!file || (mode !== "save" && mode !== "restore")) throw new Error("usage: save|restore <file>");
const link = openNodeLink();
const read = () => request(link, requestEditBuffer(), (m) => kind(m) === CMD.editBufferData, 3000);
try {
  if (mode === "save") {
    const msg = await read();
    if (!msg) throw new Error("no edit buffer reply");
    writeFileSync(file, msg);
    console.log(`saved ${msg.length} bytes`);
  } else {
    const msg = new Uint8Array(readFileSync(file));
    link.send(msg);
    await new Promise((r) => setTimeout(r, 400));
    const back = await read();
    // edit buffer dump replies use the same command byte, so compare bodies
    console.log("restored:", !!back && back.length === msg.length && back.every((b, i) => i < 4 || b === msg[i]));
  }
} finally {
  link.close();
}
