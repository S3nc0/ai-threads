# AI Threads

All your Claude Code, Codex and Antigravity chats in one list, and one message box that puts them to work side by side.

**Early version. Tested on macOS only.**

## What it does

- **One list for every chat.** Chats from all three apps, newest first, with search. Click one to open it in the app that made it.
- **One message, several AIs.** Type `make a menu with Claude and write the tests with Codex, then review it in Antigravity`. Each AI gets a small card with its result; click it for the details, or press **Side by side** for columns. "And" starts them together; "then" or "review it" makes one wait.
- **Handoffs.** The next AI gets the finished files and a report from the one before. An AI can also ask another AI for help.
- **A lead that finishes the job.** When the lead AI asks another AI for help, the helper reports back. The lead checks the work and gives you the final answer.
- **Comments from Blend Viewer and Image Comment.** Draw a box on a 3D model or an image, write a comment and choose **AI Threads**. The comment and its picture go to the lead AI, or to the AIs you name in it.
- **Allow and Decline.** You see each command before it runs, and each handoff before it starts.
- **Turbo.** Commands and handoffs run without asking, inside a sandbox.
- **Your project stays as it is.** In a Git project, each AI works in its own copy. Look at the changes, then press **Add to project**. Nothing is committed.

## What you need

- VS Code 1.110 or newer and Git 2.38 or newer
- The command-line tools you want to use, signed in: `claude`, `codex`, `agy`
- To open old chats: the Claude Code, Codex or Antigravity extension

## Good to know

- **It uses your own plans.** Every part of a job counts towards that AI's usage limits.
- **Turbo limits.** Commands run in each AI's own sandbox. Deleting, publishing, going online or leaving the folder still asks you. Some of these are recognised by words in the command, so treat Turbo as a convenience and not as a guarantee. Rules you already set in an AI's own settings still apply. macOS only for now.
- **Without Git** there are no copies. The AIs work in your folder, one at a time.
- **Ignored files are not copied**, such as `node_modules` and `.env`, so an AI may not be able to run every test.
- **"Working" on old chats is a guess** from recent activity.
- The chat lists and some of the connections are not official features of those apps. An update to one of them can break this extension until it is fixed.

## Privacy

AI Threads sends nothing anywhere itself. It reads the chat lists on your computer and starts the AI tools you name, which contact their own services. Threads are kept in VS Code's storage folder on your computer.

## License

MIT. Not affiliated with Anthropic, OpenAI, Google or T3 Code.
