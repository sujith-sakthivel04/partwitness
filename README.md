# PartWitness

## Run it locally

From the repo root, in PowerShell:

```powershell
.\start.ps1
```

It checks node, npm and java, starts the Firebase emulators (Firestore and Auth), seeds the demo workspace, starts the web app and opens the landing page. The three pages are `/`, `/capture.html` and `/review.html` on `http://localhost:5173`. Ctrl+C stops the web app, the emulators and their Java process, then checks the ports are free and prints "All stopped". Logs go to `logs/`.

If script execution is restricted, use `cd web; npm run dev:all` (and `npm run dev:stop`); both call the scripts with `-ExecutionPolicy Bypass`. Extra switches go after `--`, for example `npm run dev:all -- -Reset`.

| Switch | Effect |
|---|---|
| `-Real` | No emulators and no seed: only the web app, against the real project in `web/.env.local`. **This writes to the real project.** |
| `-NoSeed` | Start the emulators without seeding. |
| `-Reset` | Stop a previous run, start fresh emulators and seed from scratch. Emulator data is in memory, so every start is empty until seeded. |
| `-KillStale` | Before starting, stop leftover Java and firebase emulator processes (it prints what it stops). |
| `-NoBrowser` | Do not open the browser. |

**A port is busy.** The script names the process (name and PID) and stops without starting anything; it never kills a process it did not start. If the holder is a leftover emulator, run `.\start.ps1 -KillStale`. If the terminal was closed during an earlier run, run `.\stop.ps1`: it stops only what `start.ps1` recorded in `.pw-run.json`. The ports used are 8080 (Firestore), 9099 (Auth), 4400 and 4500 (emulator hub and logging), and 5173 (web app).
