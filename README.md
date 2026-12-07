# TEO-5 Manager

A browser app for the Oberheim TEO-5. It backs up and restores the 256 user programs over USB with Web MIDI, shows a program on a panel-style view, and exports a "how to recreate this patch" PDF booklet. It can also edit a sound live on the synth.

## Run it

You need Node 20 or newer, and Chrome, Edge or Opera. Firefox and Safari don't support Web MIDI with SysEx.

```sh
npm install
npm run dev        # open the printed localhost URL and click Connect
npm test           # protocol, transfer, library and booklet tests; no synth needed
```

On the synth, press **GLOBAL** and set:

- **MIDI SysEx** to On
- **SysEx Cable** to USB
- **MIDI Param Receive** to NRPN (only needed for live editing)

## What it does

- **Synth tab.** Read banks 1–9 and A–G, or back up all 256 programs at once. A full backup is saved as a snapshot in the browser and also downloaded as one `.syx` file. From here you can open, save, download or replace any program.
- **Safe writes.** Every write asks you to confirm first. The app then reads the programs it is about to replace and saves them as an "undo" snapshot. It writes the new data and reads each slot back to verify it.
- **Library tab.** Patches and snapshots are stored in IndexedDB. You can import `.syx` files from SysEx Librarian or from the synth's own Dump Preset and Dump Bank. You can export `.syx` files, or the whole library as JSON.
- **Patch tab.** Shows the front panel, the mod matrix and the PROGRAM-menu settings. You can rename a program (20 characters).
  - **Edit** changes the patch with knobs and buttons. Changes are sent to the synth as NRPN.
  - **Hear on synth** loads the sound into the edit buffer without storing it.
  - A MIDI controller connected to the computer can play the synth (thru).
  - **Sequence** (below the panel) shows the program's step sequence as a piano roll: up to 64 steps, up to 5 notes per step, with ties and rests. With Edit on, you can:
    - click to add a note and drag right to tie it over the following steps;
    - drag a note's right edge to change its length (a chord's notes move together; hold Option to change one note), drag it up or down to change its pitch, or click it to remove it;
    - overlap notes: a long note keeps sounding while you add notes on top, so one voice can drone under a melody. Up to 5 notes can sound at once, held notes included;
    - drag in the velocity lane, and drag the END marker to set the length;
    - transpose, shift, duplicate, clear, and undo or redo (⌘Z / ⇧⌘Z).

    **Step record** works like the synth's REC mode. Play the TEO-5's keys or a controller: keys held together make one chord. Space adds a rest, T a tie, Backspace steps back, Esc stops. You can also click the on-screen keys (Shift-click builds a chord).

    **Play on synth** loads the sound into the edit buffer, then plays the notes from the browser at the program's BPM and clock divide, so edits are heard on the next loop. The sequence is saved, downloaded and written with the rest of the program.
- **Booklet PDF.** A US Letter landscape booklet. Page 1 shows the whole panel. The following pages give numbered steps from the Basic Program, written as panel actions, for example "Turn CUTOFF to about 2 o'clock (750 of 1023)". If the program has a sequence, the last page draws it as a piano roll and lists how to enter it with the sequencer's record button (notes, ties with the write button, rests with the program settings button). It also says when record mode can't enter the sequence exactly, as with drones or partly tied chords.

## Protocol facts (probed on OS 1.0.0)

The vendor MIDI document has several errors. These are the values that work on a real synth; tests pin them down.

| Topic | Doc says | Real TEO-5 |
| --- | --- | --- |
| Manufacturer ID | `0x02` | `0x10` (`F0 10 5A …`) |
| Program size | 4096 → 4690 bytes | 4102 unpacked, 4688 packed |
| Globals dump | 25 nibble pairs | 32 raw bytes |
| Addressing | bank 0–9, program 0–99 | 16 banks × 16 programs, shown as `101` … `G16` |
| Byte layout | (not documented) | parameter N is at byte N. Cutoff (34/35) and filter state (38/39) are 16-bit little-endian. The name is 20 ASCII characters at byte 159. The sequence is at 188–909 (see below). |
| Ranges | 0–127 | 0–255 for FX time and misc, reverb size, predelay, decay and tone, and the LFO rates. Bipolar amounts are stored as 0–254 with centre 127. |

### Sequence bytes

Decoded from all 256 programs of a real synth (`src/sequence.ts`). Bit masks have 8 bytes per voice, and step s is bit `s & 7` of byte `s >> 3`.

| Bytes | What |
| --- | --- |
| 188 | always 0 |
| 189 | length in steps, 1–64 |
| 190–229 | "empty" mask per voice (5 × 8 bytes): bit set means no note for that voice on that step |
| 230–269 | "tie" mask per voice: bit set means that step's note holds into the next step |
| 270–589 | note numbers, 64 per voice (voice v, step s at `270 + 64v + s`) |
| 590–909 | velocities, laid out like the notes |

A rest is a step where nothing sounds. Ties are per voice: a voice holds into the next step while its tie bit is set and it has no note of its own on that step, and the other voices keep playing. The synth's REC mode sets the tie bit on all five voices, so a recorded chord holds together. The editor ties only the voices of the notes you lengthen, and puts new notes in voices that aren't sounding. Unused voice slots hold note 60 and velocity 100. The editor rewrites only the steps you change, so everything else stays byte for byte as the synth wrote it.

These rules were checked by ear on the synth with `npx tsx tools/probe/seq.ts`. The probe loads a test sequence and records the audio while you press PLAY.
- A note sounds for its whole step, then releases.
- Steps follow the program's BPM and clock divide (250 ms a step at 60 BPM, 1/16).
- An E+G chord with only voice 0 tied keeps E and drops G.
- A tie into a step where that voice has a note plays the new note.
- A tie bit on a rest, or on the last step, does nothing.
- A voice tied over 8 steps keeps sounding while another voice plays a melody (`seq.ts 8 drone`), as in the factory program "Abduction".

The synth's own sequencer can't be started remotely on OS 1.0.0: NRPN 4188 ("Seq Play/Stop"), CC 90 and MIDI Start did nothing. The editor's Play button therefore plays the notes from the browser.

A program write is stored and reads back in about 150 ms. Reading all 256 programs takes about 20 seconds.

## Layout

| Path | What |
| --- | --- |
| `src/protocol/` | Packing (`pack.ts`), SysEx frames and NRPN (`teo5.ts`), parameter table and value lists (`params.ts`) |
| `src/patch.ts` | Read and write parameters and the name in program bytes; unknown bytes are left alone |
| `src/sequence.ts` | Step sequence: decode, edits (notes, ties, length, transpose …) and step timing |
| `src/transfer.ts` | Read and write slots with retries, verify-by-readback, `safeWrite` and the edit buffer |
| `src/midi/` | Transport-agnostic `SysexLink` and the Web MIDI implementation |
| `src/library/` | IndexedDB library, `.syx` import and export |
| `src/ui/`, `src/main.ts` | Views, panel, mod matrix and settings, dialogs, sequence editor and player (`ui/sequencer.ts`) |
| `src/booklet/` | Basic Program baseline, step generator, jsPDF renderer |
| `tools/probe/` | Node scripts used to reverse-engineer the protocol against the real synth (`npm run probe -- identify\|codec\|sweep\|layout\|nrpn …`). `writetest` writes to a slot and is only for use with a scratch slot. `seq.ts` tests sequencer playback, and `editbuffer-io.ts` saves or restores the edit buffer. |
| `tools/video/` | Promo video pipeline, run in this order:<br>1. `prepare.ts` saves the current sound and G16.<br>2. `pages.ts` renders the booklet pages the video shows.<br>3. `record.ts` drives the app in headless Chrome against the real synth and writes G16. `REHEARSE=1` stops before the write.<br>4. `restore.ts` puts the sound and G16 back.<br>5. `assemble.mjs` cuts `teo5-manager-promo.mp4`.<br><br>`music.ts` records the music bed. `seq-plan.ts` holds the notes the sequencer scene draws. Audio is captured with `capture.swift`. |
| `tests/` | Fixtures are real dumps from the synth; `fake-teo5.ts` simulates the synth for the transfer tests |

## Not covered

- Factory programs can't be requested over SysEx.
- The PDF uses Helvetica, because standard PDF fonts need no embedding.
