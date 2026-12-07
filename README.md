# Pawnpal

Pawnpal is an offline chess coach for kids who already know how the pieces move. Play against eight levels of Stockfish, try a move again with a hint from Pip, and review a few key moments after each game.

![Pawnpal’s game screen with a chessboard and a hint from Pip](docs/screenshots/game.png)

## Requirements

- Bun 1.4.4 and Node.js 22.13 or newer
- A recent Chrome, Edge, Firefox or Safari
- Ollama or another OpenAI-compatible server, only if you want optional coach rephrasing

## Quick start

Clone this repository and run these commands from its root.

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

The first run opens your browser. Choose **Add a player**, pick an animal, and choose a color and level. You can also play as a guest. Pip gives hints and explanations without a model.

## Local development

Install Bun 1.4.4 and keep Node.js available for the local server. [Bun installation](https://bun.sh/docs/installation)

```sh
git clone https://github.com/0xroylee/pawnpal.git
cd pawnpal
bun install --frozen-lockfile
bun run dev
```

Open the Vite URL printed in the terminal, usually `http://localhost:5173`. Vite sends API requests to the Pawnpal server on port `4747`. Stop any other instance using that port before starting development.

Run the core checks before submitting changes.

```sh
bun run typecheck
bun run lint
bun run test
```

The contributing guide covers browser tests, package checks, and how to add chess detectors. [CONTRIBUTING.md](CONTRIBUTING.md)

## Coach rephrasing

Start Ollama and install a model, then run `npx pawnpal coach` to list models and see the suggested model. Run `npx pawnpal coach --model <name>` to connect and test it. For another OpenAI-compatible server, add `--url <base-url>`; set `PAWNPAL_COACH_KEY` in the environment if it needs an API key. Run `npx pawnpal coach --off` to return to built-in wording. The built-in coach also takes over when a model is slow or its answer fails validation. [Measured models](docs/llm-models.md)

### Try the locally trained model

On the computer that has the pilot model, start Ollama if it is stopped.

```sh
OLLAMA_HOST=127.0.0.1:11434 ollama serve
```

Connect the pilot model and check the printed model reply:

```sh
npx pawnpal coach --model qwen3:pilot-pawnpal-q4-stock-1126
```

The pilot tag is stored in the Ollama installation where it was exported. Use your own Q4 tag if you followed the export guide. The pilot benchmark used experimental prompt v3. Pawnpal uses its standard prompt and falls back to its built-in replies when needed. [Fine-tuning and export guide](training/py/README.md) · [Pilot measurements](docs/llm-models.md#local-pip-fine-tuning-pilot)

## Train Pip locally

Pip's training tools turn Stockfish-checked games into examples of how to explain a chess position to a child. Build the data pipeline from a source checkout.

```sh
bun install --frozen-lockfile
bun run training:build
```

Start with the offline fixture run to check the pipeline without downloading a model. For a real run, generate self-play games or supply a PGN, grade the positions, and filter candidate replies before splitting the examples by game. [Data pipeline and fixture commands](training/README.md)

Fine-tuning uses MLX on Apple Silicon with Python 3.12. Start with a one-step smoke test, then train the adapter and export local Ollama models. Checkpoints, models, and logs go under the gitignored `training/runs/` directory. [Fine-tuning and export commands](training/py/README.md)

The pilot's trained Q4 passed 99 of 100 held-out cases. The matched untrained model passed 96. The three-point improvement fell short of the 15-point release threshold. [Pilot results](docs/llm-models.md#local-pip-fine-tuning-pilot)

## Tablet play

Start Pawnpal with `npx pawnpal --lan` each time you want Wi-Fi access. Keep it running and connect the tablet or phone to the same Wi-Fi. The terminal prints addresses and QR codes; scan a code or open an address on the device. On an iPad, use Safari's **Share → Add to Home Screen** for a full-screen shortcut.

## Saved data and privacy

Profiles and games live in the `.pawnpal` folder in your user directory. Pawnpal prints the exact data folder at startup. Download a player's PGN from History. Stop Pawnpal before copying the folder for a backup or resetting data. Run `npx pawnpal remove <animal>` to preview a player removal, or `npx pawnpal reset` to preview removing all players, games and settings. Each command prints the confirmation command.

Pawnpal has no account or telemetry. Stockfish runs in the browser. The guest demo on the Pawnpal website saves no games, and its host, Vercel, receives the usual request details such as IP address and browser. If you enable rephrasing, the configured server receives only the chess facts, the built-in wording, and the mode. The prompt describes the player as a child aged about eight. It never receives a player identity, games, or database.

## FAQ

- **The opponent feels too easy or hard.** Pick another named level at game setup. A profile remembers the last choice and can suggest a change after a streak.
- **The coach takes too long.** Run `npx pawnpal coach --model <name>` with a smaller model, or run `npx pawnpal coach --off` to use built-in wording. If Pawnpal has already paused the coach after three failed model calls in a row, restart Pawnpal to use the new model.

## Licenses and credits

Pawnpal uses Stockfish, chess.js and react-chessboard. The project started after reading a parent’s account of building a chess coach. [Stockfish.js](https://github.com/nmrugg/stockfish.js) · [chess.js](https://github.com/jhlywa/chess.js) · [react-chessboard](https://github.com/Clariity/react-chessboard) · [Inspiration](https://www.superlinear.academy/c/share-your-projects/63d613)

Pawnpal’s code is licensed under GPL-3.0. The default horsey pieces by cham and michael1241 use a separate CC BY-NC-SA 4.0 license. For a commercial distribution, switch the default piece set to the included cburnett or Pawnpal set in the board component and remove the horsey assets and copies from the build. [Artwork license](design/assets/pieces/horsey/LICENSE.md) · [Piece sets](design/README.md) · [Third-party notices](THIRD_PARTY_NOTICES)
