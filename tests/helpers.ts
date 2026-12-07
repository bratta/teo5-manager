import { readFileSync } from "node:fs";
import { splitSysex } from "../src/library/syx";

export const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
export const fixtureMessages = (name: string) => splitSysex(fixture(name));
