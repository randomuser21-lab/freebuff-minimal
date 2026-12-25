# Freebuff

English | [简体中文](./README.zh-CN.md)

**The largest free AI coding agent, used by over a million developers.** Free unlimited usage of powerful coding models funded by ads — no subscription, credit card, or API key required.

[Freebuff](https://freebuff.com) brings specialized coding agents and frontier-level models (including DeepSeek V4.1 Flash, performing at Claude Opus 5 level on benchmarks) to your terminal. This repository is a minimal fork: a Linux-only CLI, with no desktop app, web client or telemetry. Built by the team behind [Codebuff](https://codebuff.com) and backed by Y Combinator.

## Quick start

The fork ships a single Linux binary (x64 or arm64). Run Freebuff in any project from your terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/randomuser21-lab/freebuff-minimal/main/install.sh | sh
cd ~/my-project
freebuff
```

This installs the `randomuser21-lab/freebuff-minimal` fork. It does not
auto-update; re-run the same `curl` command to update the fork build.

Then describe what you want. Freebuff finds the relevant files, makes changes, and runs the checks that matter for your project. See the full [Freebuff documentation](https://freebuff.com/docs) ([docs mirror](https://docs.freebuff.page/)) for CLI, skills, and MCP server guides.

## How Freebuff compares

| Capability | Freebuff | Subscription IDE / CLI agents (Cursor, Claude Code, GitHub Copilot) | BYOK open-source CLI agents (Cline, OpenCode, Aider) | Hosted app builders (Bolt.new, Lovable, Replit) |
| --- | --- | --- | --- | --- |
| **Included coding models** | Free unlimited usage funded by ads — no credit card or API key | Monthly per-seat subscription or usage metering | Bring your own API key or local model | Monthly subscription or message caps |
| **Surfaces** | Terminal CLI (Linux) | IDE or terminal only | IDE extension or terminal only | Browser only |
| **Parallel agents & isolation** | Native git worktrees | Varies by tool | Manual setup | Cloud workspace |
| **Existing tools & accounts** | MCP servers | Provider-locked | Multi-provider via your API keys | Platform-locked |

## Models

Freebuff includes a curated catalog of leading coding models for free unlimited use in the regular picker:

| Model | Access | Best for |
| --- | --- | --- |
| **DeepSeek V4.1 Flash Fast** | Free unlimited | DeepSeek V4.1 Flash at full speed, 1M context; performs at Claude Opus 5 level on benchmarks |
| **DeepSeek V4.1 Flash** | Free unlimited | The same DeepSeek model at a steady speed, 1M context |
| **DeepSeek V4.1 Flash Efficient** | Free unlimited | The same DeepSeek model in efficient mode |
| **Solar Pro 4** | Free unlimited | Upstage's larger, stronger model; 500K context, text only |
| **Solar Mini 4.5** | Free unlimited | Upstage's fast, compact model; 500K context, text only |
| **Beam 1.0**, **Glyph Cluster**, and **Nemotron 3.5 Lightning** | Free unlimited | Free experimental models; 256K context |

**Gemini 3.1 Flash Lite** powers specialist tasks such as file finding and research behind the scenes rather than appearing in the main picker. Models may serve from a quantized (`Q8_0`) build.


## How Freebuff works

Freebuff uses 9 specialized subagents instead of sending every task through one model and one prompt. Depending on the task, agents gather context, plan, edit or research, run tools, and review the result.

- **Codebase context** — File-finding agents map the relevant parts of a project before editing.
- **Implementation and review** — Agents divide work, make changes, run commands, and review their own diffs with per-turn undo.
- **Research and web use** — Agents investigate documentation and read pages.
- **Parallel local work** — Agents can be isolated in separate git worktrees.

## Free unlimited access

Freebuff is completely free and unlimited in every country, funded by ads inside the app: no subscription, credit card, or API key is required.

Freebuff shows any model-specific data-use notice in the picker before you start.

<!-- BEGIN GENERATED FREEBUFF DATA USE -->

**Is my data used to train AI?** Some models and features collect limited data for advertising, AI training, and sharing or selling with third parties.

**How is my data used and stored?** Freebuff uses your messages, agent traces, and files to run the service and respond to your requests. We may analyze this data, and how you use the app, to personalize ads and train ad models. We do not give separately uploaded files, project files, or connected repositories to advertising providers. Restricted partners may evaluate repositories you connect to Freebuff Cloud, but cannot otherwise use, broadly share, or train on them. See the Privacy Policy for details.

**Does Freebuff read files outside my project?** No, with a few exceptions, such as files an agent reads in the conversation, files you share, and settings like your agent instructions and skills. See the Privacy Policy for details.

See the [Privacy Policy](https://freebuff.com/privacy-policy) for complete details.

<!-- END GENERATED FREEBUFF DATA USE -->

## Contributing

Freebuff is a TypeScript monorepo built with Bun. Contributions to the products, agents, tools, documentation, and underlying runtime are welcome.

Local development requires Bun; see the
[Contributing Guide](./CONTRIBUTING.md) for environment setup and the checks to run before opening a pull request.

```bash
git clone https://github.com/randomuser21-lab/freebuff-minimal.git
cd freebuff-minimal
bun install
bun dev
```

See the [Contributing Guide](./CONTRIBUTING.md) and [testing guide](./docs/testing.md) for environment setup and the checks to run before opening a pull request.

## Agent framework

Freebuff runs on the open multi-agent framework in this repository. The framework handles orchestration, tools, and the SDK. To build custom agents or embed them in another application, see the [agents and tools guide](./docs/agents-and-tools.md) and [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk).

## Links

- [Website](https://freebuff.com)
- [Documentation](https://freebuff.com/docs) ([docs.freebuff.page](https://docs.freebuff.page/))
- [Trust & safety](https://freebuff.com/trust)
- [GitHub Fork](https://github.com/randomuser21-lab/freebuff-minimal)
- [Discord](https://discord.gg/yXG3w7wxfs)
