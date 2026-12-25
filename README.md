# AI Threads

Run Claude Code, Codex and Antigravity side by side in VS Code. Write one message, say which AI does what, and they split the work.

![Three finished cards: Claude and Codex each wrote a file, then Antigravity reviewed both and found they did not fit together](docs/done.png)

This is an early version, tested on macOS only.

## Features

- **One message, several AIs:** name an AI for each part of the job. Parts can run together or wait for each other.
- **Your choice of model:** pick a model and effort level for each AI, from a menu or by typing it.
- **Handoffs:** the next AI gets the finished files and a report from the one before.
- **A lead AI:** it can ask another AI for help, check the result, and give you the final answer.
- **Safe copies:** in a Git project, the AIs work on copies. Your files change only when you press **Add to project**.
- **Allow and Decline:** the AIs ask before running most commands.
- **Turbo:** commands and handoffs run without asking, inside a sandbox.
- **One list for every chat:** your Claude Code, Codex and Antigravity chats together, with search.
- **Comments on models and images:** box part of a 3D model or image and send it to the AIs.

## Requirements

- VS Code 1.110 or newer
- Git 2.38 or newer
- At least one of these command-line tools, installed and signed in:

| AI | Command |
|---|---|
| [Claude Code](https://code.claude.com/docs/en/overview) | `claude` |
| [Codex](https://github.com/openai/codex) | `codex` |
| [Antigravity](https://antigravity.google) | `agy` |

Every part of a job counts towards that AI's usage limits on your own plan.

## Install

AI Threads is not in the VS Code store yet. Build it from source with Node.js 22 or newer:

```bash
git clone https://github.com/S3nc0/ai-threads.git
cd ai-threads
npm ci
npm run package
code --install-extension ai-threads-0.2.0.vsix
```

If the `code` command is missing, open the Extensions view in VS Code, choose **Install from VSIX...** from its `...` menu, and pick the file.

## Use

1. Open your project folder and click the **AI Threads** icon (speech bubbles) in the left bar.
2. Click the pencil to start a thread.
3. Describe the job and name an AI for each part. The plan appears as you type.
4. Press Enter to send. Use Shift+Enter for a new line.
5. Check the result, then press **Add to project** or **Discard**. Nothing is committed for you.

![The message box, showing which AI gets each part, with its model and effort, and when it starts](docs/new.png)

### Say who does what

| You write | What happens |
|---|---|
| `make a menu with Claude and write the tests with Codex` | Both start right away |
| `make a menu with Claude, then test it in Antigravity` | Antigravity waits for Claude |
| `make a menu with Claude and review it in Codex` | Codex waits, because "review it" needs the menu |
| `make a menu` | The AI chosen under **Lead** does it all |

A thread can have up to eight parts. To follow up, choose an AI next to **To**, or name one in your message.

Click a card for its steps and full answer, or press **Side by side** to compare the answers in columns. Click a file to see what changed.

![The same three answers in columns](docs/side.png)

If two AIs change the same lines, AI Threads shows you the files and offers to have the lead AI combine them.

### Choose the model and effort

Each part of the plan has a menu for the model and one for the effort. AI Threads remembers your last choice for each AI. **Default** means the model set in that AI's own app, and your choices here never change that.

You can also type them after the AI's name. What you type counts for that job only:

| You write | What runs |
|---|---|
| `make a menu with Claude Opus high` | Claude Opus, high effort |
| `make a menu with Opus high` | The same |
| `review it in Codex low` | Codex with the model from its menu, low effort |
| `check it in Antigravity Helium` | Gemini Helium, with the effort from its menu |

The plan shows what it understood before you send. In a follow-up, you can switch an AI to another model and it keeps the conversation. The lists come from the AIs' own tools, so they match your plan and version. Higher effort is usually slower and uses more of your plan.

### Let the lead ask for help

Give the whole job to one AI and ask for a second opinion without naming anyone, such as `make a menu and get another AI to check your work`. The lead can ask another AI for help up to twice in a thread. Each helper reports back, and the lead checks the work and gives the final answer.

### Allow or decline

AI Threads asks you before most commands, and before finished work is passed on. Simple commands that only read files can run without asking. So can edits inside an AI's own copy.

![Codex waiting for an answer, with the command it wants to run and the Allow and Decline buttons](docs/allow.png)

### Turbo

Press **Turbo** to let the AIs run commands and pass work on without asking. Each AI's own sandbox keeps its commands inside the thread's folder. Deleting, publishing or going online still needs your OK.

Some risky commands are recognized only by the words in them, so treat Turbo as a convenience and not as a guarantee. Rules you set in an AI's own settings still apply. Turbo is macOS only for now.

### Old chats

The list shows chats from all three apps, newest first. Click one to open it in the app that made it, which needs that app's VS Code extension. **This folder** hides chats from other projects.

"Working" on an old chat is a guess based on recent activity.

### Comment on a 3D model or image

Draw a box, write a comment and choose **AI Threads**. The comment and a picture of the box go into the message box, and nothing is sent until you press Send. A message can have up to four comments.

![A donut model in Blend Viewer with green icing, next to the thread where Claude added it and Codex checked it](docs/comment.png)

For `.blend` files, this needs [Blend Viewer](https://github.com/S3nc0/blend-viewer) 0.1.2 or newer. For images, it needs Image Comment 0.1.1, which has not been released yet.

## Settings and commands

AI Threads finds the command-line tools by itself. If it misses one, set its full path:

| Setting | Tool |
|---|---|
| `aiThreads.claudePath` | `claude` |
| `aiThreads.codexPath` | `codex` |
| `aiThreads.antigravityPath` | `agy` |

**AI Threads: New Thread** and **AI Threads: Refresh** are in the Command Palette.

## Limits

- **Without Git there are no copies.** The AIs change your folder directly, one at a time.
- **Files that Git ignores are not copied**, such as `node_modules` and `.env`, so an AI may not be able to run every test.
- **Updates can break it.** The chat lists and some of the connections are not official features of the three apps.
- Windows and Linux have not been tested.

## Troubleshooting

- **"Not found" next to an AI:** install its command-line tool, or set its path in Settings.
- **An AI closes early:** run its command in a terminal and check that you are signed in.
- **The changes could not be added:** you edited the same lines while the AIs were working. Nothing was changed. Commit or undo your edits there and try again.
- **AI Threads is missing or turned off:** trust the folder. The extension is off in folders you have not trusted, because the AIs can change files.
- **VS Code closed during a job:** open the thread and send a message to continue.

## Privacy

AI Threads sends nothing anywhere itself. It reads the chat lists on your computer and starts the AI tools you name, which contact their own services. Threads and copies are kept in VS Code's storage folder on your computer. Deleting a thread removes its copies too, but the chats stay in the AIs' own apps.

## Development

```text
src/       The extension: starts the AIs, passes work between them, manages the copies
webview/   The thread list and the thread screen
test/      Tests, and a stand-in AI so most of them use no plan
docs/      Pictures for this page
```

`npm test` runs the quick checks.

The full tests need macOS with VS Code in Applications. Run `npm run package` first. They open a real VS Code window with a throwaway profile:

```bash
node test/vscode.mjs ui
```

`node test/vscode.mjs live` and `node test/sandbox.mjs` use the real AIs, so they count towards your plans. `test/blend.mjs` and `test/image.mjs` also need Blend Viewer and Image Comment in folders next to this one.

## License

[MIT](LICENSE)

This is an independent project. It is not made or endorsed by Anthropic, OpenAI, Google or T3 Code.
